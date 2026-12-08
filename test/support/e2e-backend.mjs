import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

// Block 22 (E2E): the real backend (installer-server.mjs) as a child process with an isolated
// data root, driven only through its public HTTP API. restart() keeps the data root, so state
// that must survive a backend restart is checked against the real persistence.
const SERVER = fileURLToPath(new URL('../../installer-server.mjs', import.meta.url));

const freeTcpPort = async () => {
  const reservation = net.createServer();
  await new Promise((resolve, reject) => { reservation.once('error', reject); reservation.listen(0, '127.0.0.1', resolve); });
  const { port } = reservation.address();
  await new Promise(resolve => reservation.close(resolve));
  return port;
};

// Block 24 phase D: copy a saved data root (test/fixtures/upgrade/<stand>/root) into `root`.
// Text files carry @@ROOT@@ for the absolute root of the release that wrote them; JSON files get
// the path JSON-escaped (Windows backslashes). Returns the relative paths of all copied files.
export const ROOT_PLACEHOLDER = '@@ROOT@@';
// Fixed roots (/tmp/cod4x-upgrade-<stand>) carry this marker. An existing folder there is only
// replaced when it is empty or carries the marker, so a path collision never deletes other data.
export const FIXED_ROOT_MARKER = '.cod4x-upgrade-root';
export async function claimFixedRoot(root) {
  const entries = await fs.readdir(root).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
  if (entries?.length && !entries.includes(FIXED_ROOT_MARKER)) throw new Error(`${root} exists and is not an upgrade fixture root; refusing to delete it`);
  if (entries) await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  // Not recursive: a folder that reappears in between fails instead of being used.
  await fs.mkdir(root, { mode: 0o700 });
  await fs.writeFile(path.join(root, FIXED_ROOT_MARKER), 'Created by the COD4X CONTROL upgrade tests; safe to delete.\n', { mode: 0o600 });
  return fs.realpath(root);
}

// SHA-256 of every file below `root`, keyed by its relative path with '/' separators.
export async function hashTree(root, relative = '') {
  const out = new Map();
  for (const entry of await fs.readdir(path.join(root, relative), { withFileTypes: true })) {
    const rel = path.posix.join(relative, entry.name);
    if (entry.isDirectory()) for (const [key, value] of await hashTree(root, rel)) out.set(key, value);
    else if (entry.isFile()) out.set(rel, crypto.createHash('sha256').update(await fs.readFile(path.join(root, rel))).digest('hex'));
  }
  return out;
}
// rewrite: { from, to } also replaces an absolute data root saved by a real installation (Phase J upgrade check).
export async function materializeSeed(from, root, relative = '', rewrite = null) {
  const files = [];
  for (const entry of await fs.readdir(path.join(from, relative), { withFileTypes: true })) {
    const rel = path.join(relative, entry.name);
    // Git keeps no owner-only modes; CONTROL writes its state 0700/0600 and the vault insists on it.
    if (entry.isDirectory()) { await fs.mkdir(path.join(root, rel), { recursive: true, mode: 0o700 }); await fs.chmod(path.join(root, rel), 0o700); files.push(...await materializeSeed(from, root, rel, rewrite)); continue; }
    const bytes = await fs.readFile(path.join(from, rel));
    const text = bytes.toString('utf8');
    const isText = !bytes.includes(0) && Buffer.from(text, 'utf8').equals(bytes);
    const replacement = /\.(json|ndjson)$/.test(entry.name) ? JSON.stringify(root).slice(1, -1) : root;
    await fs.mkdir(path.dirname(path.join(root, rel)), { recursive: true });
    const json = /\.(json|ndjson)$/.test(entry.name);
    const moved = isText && rewrite ? text.split(json ? JSON.stringify(rewrite.from).slice(1, -1) : rewrite.from).join(json ? JSON.stringify(rewrite.to).slice(1, -1) : rewrite.to) : text;
    await fs.writeFile(path.join(root, rel), isText ? moved.split(ROOT_PLACEHOLDER).join(replacement) : bytes);
    await fs.chmod(path.join(root, rel), entry.name === 'cod4x18_dedrun' ? 0o755 : 0o600);
    files.push(rel);
  }
  return files;
}

// server: { command, args, env } runs another backend build, e.g. the one packaged in a release
// (Block 23 installer gate: the packaged binary with --cod4x-backend-only, issue #67).
// seeded: { from, root?, credentials, vaultPassphrase } starts on a copy of a saved data root
// instead of a new one, at `root` when given (it must not exist yet or is replaced): no admin init
// and no vault initialize; it logs in (and unlocks a vault, if given).
export async function e2eBackend(t, { prefix = 'cod4x-e2e-', extraEnv = {}, server = null, seeded = null } = {}) {
  let root;
  if (seeded?.root) {
    // A fixed root (the upgrade stands need the path their vault entries are bound to): one run
    // per stand at a time.
    root = await claimFixedRoot(seeded.root);
  } else {
    root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), prefix)));
  }
  let seededFiles = null, seededHashes = null;
  if (seeded) {
    // seeded.into: a real data folder (Phase J upgrade check) is the data root itself, so it goes below root/data.
    try { seededFiles = (await materializeSeed(seeded.from, seeded.into ? path.join(root, seeded.into) : root, '', seeded.rewriteFrom ? { from: seeded.rewriteFrom, to: seeded.into ? path.join(root, seeded.into) : root } : null)).map(file => seeded.into ? path.join(seeded.into, file) : file); seededHashes = await hashTree(root); }
    catch (error) { await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); throw error; }
  }
  const port = await freeTcpPort();
  const url = `http://127.0.0.1:${port}`;
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^COD4X_/i.test(key)));
  Object.assign(env, { PORT: String(port), HOST: '127.0.0.1', COD4X_DATA_ROOT: path.join(root, 'data'), COD4X_INSTALL_ROOT: path.join(root, 'installations'), COD4X_RUNTIME_ROOT: root, COD4X_DESKTOP_CLIENT_TOKEN: crypto.randomBytes(32).toString('hex'), ...extraEnv, ...(server?.env || {}) });
  // seeded with credentials: null starts without logging in (real data whose password the check does not know).
  const credentials = seeded ? seeded.credentials : { username: 'e2eAdmin', password: `${crypto.randomBytes(16).toString('hex')}Aa9!` };
  const vaultPassphrase = seeded ? seeded.vaultPassphrase : `E2E vault ${crypto.randomBytes(12).toString('hex')}!`;
  const state = { child: null, closed: null, diagnostics: '', token: null, corePids: new Set() };

  async function start() {
    state.diagnostics = '';
    state.child = spawn(server?.command || process.execPath, server?.args || [SERVER], { cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    for (const stream of [state.child.stdout, state.child.stderr]) stream.on('data', chunk => { state.diagnostics = (state.diagnostics + chunk.toString()).slice(-8000); });
    state.child.once('error', () => {});
    state.closed = new Promise(resolve => state.child.once('close', resolve));
    // A packaged Electron binary needs longer to start than node: up to 30 s.
    for (let attempt = 0; attempt < (server ? 300 : 100) && state.child.exitCode === null; attempt++) {
      try { if ((await fetch(`${url}/api/auth/status`, { signal: AbortSignal.timeout(500) })).ok) return; } catch {}
      await delay(100);
    }
    assert.fail(`E2E backend did not become ready: ${state.diagnostics}`);
  }
  async function stop() {
    if (!state.child || state.child.exitCode !== null) return;
    state.child.kill('SIGTERM');
    const timer = setTimeout(() => state.child.kill('SIGKILL'), 5000);
    await state.closed;
    clearTimeout(timer);
  }

  async function request(route, body, method = body ? 'POST' : 'GET', { timeoutMs = 10000 } = {}) {
    const response = await fetch(`${url}${route}`, { method, headers: { 'Content-Type': 'application/json', ...(state.token ? { Authorization: `Bearer ${state.token}` } : {}), ...(route === '/api/auth/init' && env.COD4X_DESKTOP_CLIENT_TOKEN ? { 'X-COD4X-Desktop': env.COD4X_DESKTOP_CLIENT_TOKEN } : {}) /* low finding 2: the desktop window creates the first admin */ }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(timeoutMs) });
    const json = await response.json().catch(() => null);
    // Cores run detached and outlive the backend; remember every PID as a last-resort cleanup.
    if (Number.isInteger(json?.runtime?.pid) && json.runtime.pid > 0) state.corePids.add(json.runtime.pid);
    return { status: response.status, json };
  }
  // The gate of Block 22: after every step CONTROL itself still answers.
  async function assertAlive(step) {
    assert.equal(state.child.exitCode, null, `CONTROL exited after "${step}": ${state.diagnostics}`);
    const response = await fetch(`${url}/api/auth/status`, { signal: AbortSignal.timeout(3000) }).catch(error => ({ ok: false, status: error.message }));
    assert.ok(response.ok, `CONTROL did not answer after "${step}" (${response.status}): ${state.diagnostics}`);
  }
  async function login() {
    if (!credentials) return;
    const response = await request('/api/auth/login', credentials);
    assert.equal(response.status, 200, `login failed: ${JSON.stringify(response.json)}`);
    state.token = response.json.token;
  }
  async function unlockVault() {
    if (!vaultPassphrase) return;
    const response = await request('/api/credentials/vault/unlock', { passphrase: vaultPassphrase });
    assert.equal(response.status, 200, `vault unlock failed: ${JSON.stringify(response.json)}`);
  }
  async function restart() {
    await stop();
    state.token = null;
    await start();
    await login();
    await unlockVault();
  }

  t.after(async () => {
    // Stop every instance through the API first, so no core outlives the test.
    if (state.child?.exitCode === null && state.token) {
      const listed = await request('/api/instances').catch(() => null);
      for (const instance of listed?.json?.instances || []) await request(`/api/instances/${encodeURIComponent(instance.id)}/stop`, {}).catch(() => {});
    }
    await stop();
    for (const pid of state.corePids) {
      // Process group first (core + UDP responder), then the PID itself; gone is fine.
      try { process.kill(-pid, 'SIGKILL'); } catch {}
      try { process.kill(pid, 'SIGKILL'); } catch {}
    }
    await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  await start();
  const handle = { root, url, request, assertAlive, restart, stop, diagnostics: () => state.diagnostics, pid: () => state.child.pid };
  if (seeded) {
    await login();
    await unlockVault();
    return { ...handle, seededFiles, seededHashes, login, unlockVault };
  }
  const initialized = await request('/api/auth/init', credentials);
  assert.equal(initialized.status, 201, `admin init failed: ${JSON.stringify(initialized.json)}`);
  state.token = initialized.json.token;
  const vault = await request('/api/credentials/vault/initialize', { passphrase: vaultPassphrase });
  assert.equal(vault.status, 201, `vault init failed: ${JSON.stringify(vault.json)}`);
  if (vault.json.vault?.locked !== false) await unlockVault();
  return handle;
}

// Structural base game fixture (main/*.iwd, zone/*.ff), like the runtime HTTP test.
export async function baseGameFixture(root) {
  const baseGame = path.join(root, 'game');
  await fs.mkdir(path.join(baseGame, 'main'), { recursive: true });
  await fs.mkdir(path.join(baseGame, 'zone', 'english'), { recursive: true });
  await fs.writeFile(path.join(baseGame, 'main', 'iw_00.iwd'), 'structural test fixture');
  await fs.writeFile(path.join(baseGame, 'zone', 'english', 'common_mp.ff'), 'structural test fixture');
  await fs.writeFile(path.join(baseGame, 'zone', 'localized.ff'), 'structural test fixture');
  return baseGame;
}

export async function consecutiveUdpPorts(count) {
  const dgram = await import('node:dgram');
  for (let attempt = 0; attempt < 50; attempt++) {
    const first = 30000 + crypto.randomInt(20000);
    const sockets = [];
    try {
      for (let index = 0; index < count; index++) {
        const socket = dgram.createSocket('udp4');
        await new Promise((resolve, reject) => { socket.once('error', reject); socket.bind(first + index, '127.0.0.1', resolve); });
        sockets.push(socket);
      }
      return Array.from({ length: count }, (_, index) => first + index);
    } catch {} finally { for (const socket of sockets) socket.close(); }
  }
  throw new Error('no free consecutive UDP ports');
}

const OOB = Buffer.from([0xff, 0xff, 0xff, 0xff]);
// One connectionless packet to 127.0.0.1:<port>, the answer without its OOB prefix.
export async function udpAsk(port, text, timeoutMs = 1000) {
  const dgram = await import('node:dgram');
  const socket = dgram.createSocket('udp4');
  try {
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Object.assign(new Error('timeout'), { code: 'TIMEOUT' })), timeoutMs);
      socket.once('message', message => { clearTimeout(timer); resolve(message.subarray(4).toString('latin1')); });
      socket.send(Buffer.concat([OOB, Buffer.from(text, 'latin1')]), port, '127.0.0.1');
    });
  } finally { socket.close(); }
}
export const until = async (predicate, ms = 5000) => { for (const end = performance.now() + ms; performance.now() < end; await delay(100)) if (await predicate().catch(() => false)) return true; return false; };
export const answers = async (port, ms = 5000) => until(async () => /infoResponse/.test(await udpAsk(port, 'getinfo e2e', 300)), ms);
// Silence must hold: three probes in a row without an answer (about 600 ms), not a single lost packet.
export const silent = async (port, ms = 5000) => until(async () => {
  for (let probe = 0; probe < 3; probe++) { try { await udpAsk(port, 'getinfo e2e', 200); return false; } catch {} }
  return true;
}, ms);
export const ok = (response, what) => assert.ok(response.status >= 200 && response.status < 300, `${what}: HTTP ${response.status} ${JSON.stringify(response.json)}`);

// Create an instance over HTTP with its own hostname and RCON password (Create Server + Config).
export async function createInstance({ request }, { id, port, core, baseGame, hostname, rcon }) {
  const created = await request('/api/instances', { id, name: id, platform: 'linux', serverCore: { executablePath: core, version: '21.2' }, basePath: baseGame, port });
  assert.equal(created.status, 201, `create ${id}: ${JSON.stringify(created.json)}`);
  const current = await request(`/api/instances/${id}/config`);
  ok(current, `read config ${id}`);
  const entries = current.json.configuration.entries.filter(entry => entry.name !== 'sv_hostname').concat([{ command: 'set', name: 'sv_hostname', value: hostname }]);
  ok(await request(`/api/instances/${id}/config`, { entries, expectedSha256: current.json.configuration.sha256 }, 'PUT'), `apply config ${id}`);
  if (rcon) {
    const credentials = await request(`/api/instances/${id}/credentials`);
    ok(await request(`/api/instances/${id}/credentials/rcon`, { expectedSha256: credentials.json.credentials.sha256, value: rcon }), `set rcon ${id}`);
  }
  return created.json.instance;
}

// Install step: the operator adopts the core (no download), which records its SHA-256 manifest
// so the Verified-Core gate accepts exactly this file.
export async function adoptCore({ request, root }, { core, baseGame }) {
  ok(await request('/api/runtime/adopt', { path: path.join(root, 'legacy-home'), executablePath: core, baseGamePath: baseGame, cod4x: '21.2', platform: 'linux' }), 'adopt core');
}
