import fs from 'node:fs/promises';
import { openRegular } from './safe-file.mjs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn as nodeSpawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { redactRuntimeOutput } from './runtime-secret-redaction.mjs';
import { monotonicMs } from './monotonic-clock.mjs';
import { renameWithRetry } from './atomic-rename.mjs';
import { linuxProcessIdentity, windowsProcessIdentity, identityMatches } from './process-identity.mjs';
import { IW4M_CONSTANTS } from './iw4m-release.mjs';
import { iw4mInside } from './iw4m-config.mjs';

// Block 25: IW4MAdmin as a separate process per instance, modelled on B3Runtime. Spawned detached (survives
// a backend restart), shell:false, stdin empty (IW4MAdmin's two setup prompts then fall through, see
// docs/IW4MADMIN-SPIKE.md). RUNNING only once the webfront answers the health probe.
const OUTPUT_LIMIT = 32 * 1024;
const HISTORY_LIMIT = 50;
const REDACTED = '[redacted]';
// IW4MAdmin gives up on the game server with this NetworkException and exits (spike, server stopped).
const SERVER_UNREACHABLE = /Reached maximum retry attempts to send RCon data to server/;
const fail = (code, extra) => { throw Object.assign(new Error(code), { code, ...extra }); };
const bounded = text => text.length > OUTPUT_LIMIT ? text.slice(-OUTPUT_LIMIT) : text;
// Raw output is cut at a line start (Codex #129): a secret split by the cut would no longer match its redaction.
const boundedLines = text => {
  if (text.length <= OUTPUT_LIMIT) return text;
  // \r too (progress output); with no line break at all the cut fragment is dropped, never served half redacted.
  const tail = text.slice(-OUTPUT_LIMIT), newline = tail.search(/[\r\n]/);
  return newline === -1 ? '' : tail.slice(newline + 1);
};
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const SECRET_KEYS = 'SslCertificatePassword|ConnectionString|Password';
const JSON_SECRET = new RegExp(`("(?:${SECRET_KEYS})"\\s*:\\s*)"(?:[^"\\\\\\n]|\\\\.)*"`, 'gi');
const PLAIN_SECRET = new RegExp(`(^|[^A-Za-z0-9_"])(${SECRET_KEYS})(\\s*[=:]\\s*)[^\\n]*`, 'gim');

// Every stored or served IW4MAdmin output goes through this. secrets: literal values (RCON password, the
// vault login password) replaced wherever they appear, however short.
export function redactIw4mOutput(text, { secrets = [] } = {}) {
  let result = redactRuntimeOutput(String(text ?? ''));
  result = result.replace(JSON_SECRET, `$1"${REDACTED}"`).replace(PLAIN_SECRET, `$1$2$3${REDACTED}`);
  const literals = [...new Set(secrets.filter(value => typeof value === 'string' && value.length > 0))].sort((a, b) => b.length - a.length);
  for (const value of literals) result = result.replace(new RegExp(escapeRegExp(value), 'g'), REDACTED);
  return result;
}

export function iw4mLaunchArguments() { return ['Lib/IW4MAdmin.dll', IW4M_CONSTANTS.noConfirmFlag]; }

// Only what .NET needs: no secret of CONTROL's own environment reaches IW4MAdmin.
export function launchEnvironment(env) {
  const result = { PATH: env.PATH || env.Path || '', HOME: env.HOME || '', LANG: 'C.UTF-8', DOTNET_CLI_TELEMETRY_OPTOUT: '1', DOTNET_NOLOGO: '1' };
  for (const key of ['SYSTEMROOT', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP', 'PROGRAMDATA', 'DOTNET_ROOT']) if (env[key]) result[key] = env[key];
  return result;
}

export class Iw4mRuntime {
  #child = null;
  #expectedStop = false;
  #busy = false;
  #waiters = new Set();
  #raw = '';
  #partial = { stdout: '', stderr: '' };
  #dropLine = { stdout: false, stderr: false };
  #stateUnknown = false;
  #secrets = null;
  constructor({ instanceId, platform, stateFile, paths, spawn = nodeSpawn, inspect = null, kill = (pid, signal) => process.kill(pid, signal),
    execFileAsync = promisify(execFile), health = async () => false, onEvent = () => {}, getuid = () => (typeof process.getuid === 'function' ? process.getuid() : null),
    geteuid = () => (typeof process.geteuid === 'function' ? process.geteuid() : null),
    env = process.env, startTimeoutMs = 60_000, stopTimeoutMs = 15_000, pollMs = 500, probeTimeoutMs = 5_000 }) {
    Object.assign(this, { instanceId, platform, stateFile, paths, spawn, kill, execFileAsync, probe: health, onEvent, getuid, geteuid, env, startTimeoutMs, stopTimeoutMs, pollMs, probeTimeoutMs });
    this.inspect = inspect || (pid => platform === 'linux' ? linuxProcessIdentity(pid) : windowsProcessIdentity(pid, { execFileAsync }));
    this.state = { version: 1, instanceId, status: 'STOPPED', pid: null, runId: null, startedAt: null, stoppedAt: null, exitCode: null, signal: null, expected: null, lastError: null, output: '', history: [] };
  }
  // Runtime files live under <home>/logs and the log view under <home>/iw4madmin/app/Log: no linked component
  // on the way (Codex #129), so nothing is read, written or removed outside the instance home.
  async #inHome(file) {
    const home = path.dirname(this.paths.root);
    return iw4mInside(home, path.relative(home, file).split(path.sep).join('/'));
  }
  // secrets: the service's literals, so a runtime built after a backend restart redacts the on-disk log too.
  async load({ secrets } = {}) {
    if (secrets) this.setSecrets(secrets);
    this.#stateUnknown = false; // re-read: a repaired or removed file is known again
    await this.#inHome(this.stateFile);
    try {
      const raw = JSON.parse(await fs.readFile(this.stateFile, 'utf8'));
      // A present snapshot we do not accept may hide a live run just like a corrupt one.
      if (!(raw?.version === 1 && raw.instanceId === this.instanceId)) this.#stateUnknown = true;
      else this.state = { ...this.state, ...raw, output: typeof raw.output === 'string' ? raw.output : '', history: Array.isArray(raw.history) ? raw.history.slice(0, HISTORY_LIMIT) : [] };
    } catch (error) {
      if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
      // A present but unreadable state file may hide a live run: no start until the state is known (own review #129).
      if (error instanceof SyntaxError) this.#stateUnknown = true;
    }
    await this.reconcile();
  }
  async persist() {
    await this.#inHome(this.stateFile);
    await fs.mkdir(path.dirname(this.stateFile), { recursive: true });
    const temporary = `${this.stateFile}.tmp-${crypto.randomUUID()}`;
    await fs.writeFile(temporary, JSON.stringify(this.state, null, 2), { flag: 'wx', mode: 0o600 });
    try { await renameWithRetry(temporary, this.stateFile, { rename: (from, to) => fs.rename(from, to) }); }
    catch (error) { await fs.unlink(temporary).catch(() => {}); throw error; }
  }
  // Secrets known to the service (RCON password, vault login password); kept in memory only.
  // Additive: a rotated password stays redacted in the output of earlier runs (memory only, gone with the backend).
  setSecrets(secrets = []) { this.#secrets = [...new Set([...(this.#secrets || []), ...secrets.filter(value => typeof value === 'string' && value)])]; }
  #redact(text) { return redactIw4mOutput(text, { secrets: this.#secrets || [] }); }
  #event(event, details = {}) {
    const entry = { timestamp: new Date().toISOString(), event, instanceId: this.instanceId, runId: this.state.runId, pid: this.state.pid, ...details };
    this.state.history.unshift(entry);
    this.state.history.length = Math.min(this.state.history.length, HISTORY_LIMIT);
    this.onEvent(entry);
  }
  // Per stream, a line is held until it ends (own review #129): a secret split across chunks, or by a chunk of
  // the other stream, is whole before it is redacted. #raw holds complete lines only. A partial line longer
  // than the limit is dropped up to its end.
  #append(stream, chunk) {
    let text = chunk.toString('utf8');
    if (this.#dropLine[stream]) { const end = text.search(/[\r\n]/); if (end === -1) return; text = text.slice(end + 1); this.#dropLine[stream] = false; }
    text = this.#partial[stream] + text;
    const end = Math.max(text.lastIndexOf('\n'), text.lastIndexOf('\r'));
    this.#partial[stream] = text.slice(end + 1);
    if (this.#partial[stream].length > OUTPUT_LIMIT) { this.#partial[stream] = ''; this.#dropLine[stream] = true; }
    if (end >= 0) {
      this.#raw = boundedLines(this.#raw + text.slice(0, end + 1));
      if (this.#raw) this.state.output = bounded(this.#redact(this.#raw));
    }
    this.state.lastOutputAt = new Date().toISOString();
  }
  #settle() { for (const resolve of this.#waiters) resolve(); this.#waiters.clear(); }
  async #exclusive(action) {
    if (this.#busy) fail('IW4M_RUNTIME_BUSY');
    this.#busy = true;
    try { return await action(); } finally { this.#busy = false; await this.persist().catch(() => {}); }
  }
  release() { this.#child = null; }
  // An unreadable state file may hide a live process: callers treat it as busy.
  get stateUnknown() { return this.#stateUnknown; }
  get running() { return ['STARTING', 'RUNNING', 'STOPPING'].includes(this.state.status) && Boolean(this.state.pid); }

  // Raw output of the current run for classification only; never stored or served.
  async #rawTail() { return this.#raw + this.#partial.stdout + this.#partial.stderr; }
  async #startFailure(child) {
    const unreachable = SERVER_UNREACHABLE.test(await this.#rawTail());
    const code = unreachable ? 'IW4M_SERVER_UNREACHABLE' : 'IW4M_START_FAILED';
    let status = 'FAILED';
    if (child && this.#child === child) {
      // Our own handle; its exit event is the proof. Not seen in time: still counted as running, so no second start.
      this.#expectedStop = true;
      const exited = child.exitCode !== null && child.exitCode !== undefined || Boolean(child.signalCode)
        || await Promise.race([new Promise(resolve => { child.once('exit', () => resolve(true)); try { child.kill('SIGKILL'); } catch { /* gone */ } }), delay(3000).then(() => false)]);
      if (!exited) status = 'STOPPING';
    }
    Object.assign(this.state, { status, lastError: code });
    // The code alone: output stays behind the logs view (redacted there).
    fail(code, { exitCode: this.state.exitCode });
  }

  async start(options) { return this.#exclusive(() => this.#startUnlocked(options)); }
  async #startUnlocked({ dotnetPath, secrets } = {}) {
    {
      // Effective UID too (Codex #129): started through sudo, the real UID is the caller's but the child would be root.
      if (this.platform === 'linux' && (this.getuid() === 0 || this.geteuid() === 0)) fail('IW4M_ROOT_BLOCKED');
      await this.reconcile();
      if (this.#stateUnknown) fail('IW4M_INSPECTION_FAILED');
      if (this.running) fail('IW4M_RUNNING');
      if (typeof dotnetPath !== 'string' || !dotnetPath) fail('IW4M_DOTNET_MISSING');
      const argv = iw4mLaunchArguments();
      const runId = crypto.randomUUID();
      this.#raw = ''; this.#partial = { stdout: '', stderr: '' }; this.#dropLine = { stdout: false, stderr: false };
      // Only an admitted start replaces the secrets, together with the raw output they redact (Codex #129).
      if (secrets) this.setSecrets(secrets);
      Object.assign(this.state, { status: 'STARTING', runId, pid: null, exitCode: null, signal: null, lastError: null, startedAt: new Date().toISOString(), stoppedAt: null, output: '', lastOutputAt: null, expected: null });
      // Pipes on every platform (Codex #129): raw output stays in memory, only the redacted copy is stored.
      // After a backend restart the pipe is gone; .NET drops console writes on EPIPE and keeps running.
      // Raw files of older versions are removed.
      // The launched program too (Codex #129): a linked app/ or Lib/ would run a DLL from outside the home.
      for (const file of [this.paths.stdout, this.paths.stderr, path.join(this.paths.app, 'Lib', 'IW4MAdmin.dll')]) await this.#inHome(file);
      await Promise.all([this.paths.stdout, this.paths.stderr].map(file => fs.rm(file, { force: true }).catch(() => {})));
      const stdio = ['ignore', 'pipe', 'pipe'];
      let child;
      try {
        child = await new Promise((resolve, reject) => {
          const value = this.spawn(dotnetPath, argv, { cwd: this.paths.app, detached: true, windowsHide: true, shell: false, stdio, env: launchEnvironment(this.env) });
          value.once('spawn', () => resolve(value));
          value.once('error', reject);
        });
      } catch (error) {
        Object.assign(this.state, { status: 'FAILED', lastError: 'IW4M_START_FAILED' });
        this.#event('iw4m.start.failed', { code: 'IW4M_START_FAILED', cause: error.code || null });
        fail('IW4M_START_FAILED');
      }
      this.#child = child; this.#expectedStop = false;
      this.state.pid = child.pid;
      this.state.expected = { argv: [dotnetPath, ...argv], startTime: null }; // this run's, before the first persist
      child.stdout?.on('data', chunk => this.#append('stdout', chunk));
      child.stderr?.on('data', chunk => this.#append('stderr', chunk));
      child.once('exit', (code, signal) => this.#exited(child, code, signal));
      child.unref?.();
      try { await this.persist(); } // on disk at once (listeners set): a backend restart during the health gate must find this run
      catch (error) {
        // Not on disk, so not watched: our own child is stopped and the start fails (own review #129).
        this.#expectedStop = true;
        try { child.kill('SIGKILL'); } catch { /* gone */ }
        Object.assign(this.state, { status: 'FAILED', lastError: 'IW4M_START_FAILED' });
        fail('IW4M_START_FAILED', { cause: error.code || null });
      }
      let identity = null;
      for (let attempt = 0; attempt < 20 && !identity?.alive && this.state.status === 'STARTING'; attempt++) { identity = await this.inspect(child.pid); if (!identity?.alive) await delay(this.pollMs); }
      this.state.expected = { argv: [dotnetPath, ...argv], startTime: identity?.startTime || null };
      await this.persist();
      if (this.state.status !== 'STARTING') await this.#startFailure(null);
      // Without a captured start time a reused PID would match later checks (Codex #129): fail closed, via our own handle.
      if (!identity?.alive || !identity.startTime) await this.#startFailure(child);
      this.#event('iw4m.starting', {});
      // Health gate: the webfront answers only after IW4MAdmin reached the game server.
      let healthy = false;
      for (const until = monotonicMs() + this.startTimeoutMs; monotonicMs() < until;) {
        if (this.state.status !== 'STARTING') break;
        // A probe that never answers must not outlive the deadline (Codex #129): it counts as not healthy.
        let timer;
        const answer = await Promise.race([this.probe().catch(() => false), new Promise(resolve => { timer = setTimeout(resolve, Math.max(0, until - monotonicMs()), false); })]);
        clearTimeout(timer);
        if (answer === true) { healthy = true; break; }
        let waiter;
        await Promise.race([new Promise(resolve => { waiter = resolve; this.#waiters.add(resolve); }), delay(this.pollMs)]);
        this.#waiters.delete(waiter);
      }
      if (this.state.status !== 'STARTING') await this.#startFailure(null);
      if (!healthy) {
        // Not provably gone (inspection failed): the run stays counted as running, so no second start.
        const gone = await this.#forceStop(child.pid);
        Object.assign(this.state, gone ? { status: 'FAILED', lastError: 'IW4M_START_TIMEOUT' } : { status: 'STOPPING', lastError: 'IW4M_START_TIMEOUT' });
        this.#event('iw4m.start.failed', { code: 'IW4M_START_TIMEOUT' });
        fail('IW4M_START_TIMEOUT');
      }
      const afterHealth = await this.inspect(child.pid);
      if (!identityMatches(afterHealth, this.state.expected, this.platform, this.getuid())) {
        // No signal: the PID may belong to another process now. Not provably gone: still counted as running.
        this.#expectedStop = true;
        Object.assign(this.state, { status: afterHealth?.alive === null ? 'STOPPING' : 'FAILED', lastError: 'IW4M_IDENTITY_MISMATCH' });
        fail('IW4M_IDENTITY_MISMATCH');
      }
      this.state.status = 'RUNNING';
      this.#event('iw4m.started', {});
      return this.snapshot();
    }
  }
  #exited(child, code, signal) {
    if (child !== this.#child) return;
    this.#child = null;
    // The process is gone, so its last line is complete: stored too.
    for (const stream of ['stdout', 'stderr']) if (this.#partial[stream]) this.#append(stream, '\n');
    const expected = this.#expectedStop || this.state.status === 'STOPPING';
    Object.assign(this.state, { exitCode: code, signal, stoppedAt: new Date().toISOString(), status: expected ? 'STOPPED' : this.state.status === 'STARTING' ? 'FAILED' : 'CRASHED', lastError: expected ? null : 'IW4M_PROCESS_EXITED' });
    this.#event(expected ? 'iw4m.stopped' : this.state.status === 'FAILED' ? 'iw4m.start.failed' : 'iw4m.crashed', { exitCode: code, signal, expected });
    this.state.pid = null;
    this.persist().catch(() => {});
    this.#settle();
  }
  async reconcile() {
    if (!this.running || this.#child) return this.snapshot();
    const identity = await this.inspect(this.state.pid);
    if (identity?.alive === null) { this.state.lastError = 'IW4M_INSPECTION_FAILED'; return this.snapshot(); }
    if (identityMatches(identity, this.state.expected || {}, this.platform, this.getuid())) return this.snapshot();
    Object.assign(this.state, { status: 'LOST', exitCode: null, stoppedAt: new Date().toISOString(), lastError: 'IW4M_PROCESS_LOST' });
    this.#event('iw4m.lost', {});
    this.state.pid = null;
    await this.persist().catch(() => {});
    return this.snapshot();
  }
  async stop(reason = 'manual') { return this.#exclusive(() => this.#stopUnlocked(reason)); }
  async #gone(pid, timeout) {
    for (const until = monotonicMs() + timeout; monotonicMs() < until;) {
      const identity = await this.inspect(pid);
      // alive null: /proc or CIM could not answer; unknown is never "gone" (Codex #129).
      if (identity?.alive !== null && (identity?.alive === false || !identityMatches(identity, this.state.expected, this.platform, this.getuid()))) return true;
      await delay(this.pollMs);
    }
    return false;
  }
  // Windows: IW4MAdmin ignores a polite taskkill (spike), so the tree is killed at once.
  async #forced(pid) {
    if (this.platform === 'linux') { try { this.kill(pid, 'SIGKILL'); } catch (error) { if (error.code !== 'ESRCH') throw error; } }
    else await this.execFileAsync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { windowsHide: true }).catch(() => {});
  }
  async #forceStop(pid) {
    this.#expectedStop = true;
    if (identityMatches(await this.inspect(pid), this.state.expected, this.platform, this.getuid())) await this.#forced(pid);
    const gone = await this.#gone(pid, 3000);
    if (gone && this.#child) await Promise.race([new Promise(resolve => this.#waiters.add(resolve)), delay(1000)]);
    return gone;
  }
  async #stopUnlocked(reason) {
    await this.reconcile();
    if (!this.running) { if (['RUNNING', 'STARTING'].includes(this.state.status)) this.state.status = 'STOPPED'; return this.snapshot(); }
    const pid = this.state.pid;
    const before = await this.inspect(pid);
    if (before?.alive === null) fail('IW4M_STOP_FAILED');
    if (!identityMatches(before, this.state.expected || {}, this.platform, this.getuid())) fail('IW4M_IDENTITY_MISMATCH');
    const previous = this.state.status; // put back when the stop fails (a STOPPING run never became RUNNING)
    this.#expectedStop = true;
    this.state.status = 'STOPPING';
    this.#event('iw4m.stopping', { reason });
    let stopped = false;
    if (this.platform === 'linux') {
      try { this.kill(pid, 'SIGTERM'); } catch (error) { if (error.code !== 'ESRCH') throw error; }
      stopped = await this.#gone(pid, this.stopTimeoutMs);
    }
    if (!stopped) {
      if (identityMatches(await this.inspect(pid), this.state.expected, this.platform, this.getuid())) await this.#forced(pid);
      stopped = await this.#gone(pid, 3000);
    }
    if (!stopped) { this.state.status = previous; this.#expectedStop = previous === 'STOPPING'; fail('IW4M_STOP_FAILED'); }
    if (this.#child) await Promise.race([new Promise(resolve => this.#waiters.add(resolve)), delay(1000)]);
    Object.assign(this.state, { status: 'STOPPED', pid: null, stoppedAt: this.state.stoppedAt || new Date().toISOString() });
    if (!this.state.history.some(entry => entry.event === 'iw4m.stopped' && entry.runId === this.state.runId)) this.#event('iw4m.stopped', { expected: true });
    return this.snapshot();
  }
  // One exclusive section (own review #129): no other start can slip in between the stop and the start.
  async restart(options) {
    return this.#exclusive(async () => {
      await this.reconcile();
      if (this.running) await this.#stopUnlocked('restart');
      return this.#startUnlocked(options);
    });
  }
  async outputTail() { return bounded(this.#redact(this.#raw || this.state.output)); }
  // Logs view: captured process output plus the tail of IW4MAdmin's newest own log file, both redacted.
  async logs() {
    let newest = null;
    // A linked home/iw4madmin/app/Log would list files outside the app tree (Codex #129): refused.
    await this.#inHome(this.paths.logDir);
    try {
      for (const entry of await fs.readdir(this.paths.logDir, { withFileTypes: true })) {
        if (!entry.isFile() || !entry.name.endsWith('.log')) continue;
        const stats = await fs.stat(path.join(this.paths.logDir, entry.name));
        if (!newest || stats.mtimeMs > newest.mtimeMs) newest = { name: entry.name, mtimeMs: stats.mtimeMs };
      }
    } catch { /* no log folder yet */ }
    // IW4MAdmin's own log is raw: without the secret literals it is not served (Codex #129).
    if (!this.#secrets?.length) newest = null; // none known (also an empty list) = not served
    const log = newest ? await readTail(path.join(this.paths.logDir, newest.name), 64 * 1024) : '';
    return { iw4mLog: this.#redact(log), logFile: newest?.name || null, output: await this.outputTail() };
  }
  async health() {
    await this.reconcile();
    const identity = this.running ? await this.inspect(this.state.pid) : null;
    const alive = this.running && identityMatches(identity, this.state.expected || {}, this.platform, this.getuid());
    // Bounded like the start gate (Codex #129): a stalled probe answers "not ready" instead of hanging the status.
    let timer;
    // A run found again as STARTING after a backend restart has no start gate left: its first ready probe makes it RUNNING.
    const adopted = this.state.status === 'STARTING' && !this.#child;
    const ready = alive && (this.state.status === 'RUNNING' || adopted)
      ? await Promise.race([this.probe().catch(() => false), new Promise(resolve => { timer = setTimeout(resolve, this.probeTimeoutMs, false); })]) === true
      : false;
    clearTimeout(timer);
    if (adopted && ready) { this.state.status = 'RUNNING'; this.#event('iw4m.started', { adopted: true }); await this.persist().catch(() => {}); }
    const status = !this.running ? 'DOWN' : !alive ? 'UNKNOWN' : this.state.status === 'STARTING' ? 'STARTING' : ready ? 'HEALTHY' : 'DEGRADED';
    return { status, alive, ready, uptimeSec: alive && this.state.startedAt ? Math.round((Date.now() - Date.parse(this.state.startedAt)) / 1000) : null };
  }
  snapshot() {
    const { expected, output, ...rest } = this.state;
    return structuredClone({ ...rest, running: this.running });
  }
}

async function readTail(file, limit = OUTPUT_LIMIT) {
  let handle;
  try {
    // singleLink: a hard link could serve a file from outside (Codex #129)
    const held = await openRegular(file, { singleLink: true });
    handle = held.handle;
    const stats = held.stats;
    const start = Math.max(0, stats.size - limit), buffer = Buffer.alloc(Math.min(limit, stats.size));
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, start);
    let text = buffer.subarray(0, bytesRead).toString('utf8');
    if (start > 0) { const newline = text.indexOf('\n'); text = newline === -1 ? '' : text.slice(newline + 1); }
    return text;
  } catch { return ''; } finally { await handle?.close(); }
}
