import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { groupWriteIsPrivate } from './posix-private-group.mjs';
import { renameWithRetry } from './atomic-rename.mjs';

// Block 25: .NET detection and the dependency rows of the IW4MAdmin panel. Pure evaluation
// (evaluateIw4mDependencies) plus thin I/O (probeDotnet, Iw4mEnvironment).
const fail = code => { throw Object.assign(new Error(code), { code }); };

// `dotnet --list-runtimes` lines: "Microsoft.AspNetCore.App 10.0.16 [C:\Program Files\dotnet\shared\...]".
export function parseDotnetRuntimes(stdout) {
  const runtimes = [];
  for (const line of String(stdout || '').split(/\r?\n/)) {
    const match = /^\s*(Microsoft\.[A-Za-z.]+)\s+(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?\s+\[/.exec(line);
    if (!match) continue;
    const version = `${match[2]}.${match[3]}.${match[4]}${match[5] || ''}`;
    runtimes.push({ name: match[1], version, major: Number(match[2]), prerelease: Boolean(match[5]) });
  }
  return runtimes;
}

export async function probeDotnet(dotnetPath = 'dotnet', { execFileAsync = promisify(execFile), timeoutMs = 15_000 } = {}) {
  let stdout;
  try { ({ stdout } = await execFileAsync(dotnetPath, ['--list-runtimes'], { shell: false, windowsHide: true, timeout: timeoutMs, maxBuffer: 256 * 1024, env: { ...process.env, DOTNET_CLI_TELEMETRY_OPTOUT: '1' } })); }
  catch { fail('IW4M_DOTNET_MISSING'); }
  return parseDotnetRuntimes(stdout);
}

const hasStable = (runtimes, name, major) => runtimes.some(runtime => runtime.name === name && runtime.major === major && !runtime.prerelease);

// Fails closed: a probe that was not run or gave no answer (undefined) counts as a blocker, so `ready`
// is only true when every check positively passed.
export function evaluateIw4mDependencies({ runtimes = [], dotnetError = null, release, gameLog, gameLogSync, port, portFree, portUsedBy = null, b3Enabled } = {}) {
  const major = release?.dotnetMajor ?? 10;
  const rows = [];
  const row = (id, code) => rows.push(code ? { id, ok: false, code } : { id, ok: true });
  const noDotnet = Boolean(dotnetError) || !runtimes.length;
  row('dotnet', noDotnet ? 'IW4M_DOTNET_MISSING' : (hasStable(runtimes, 'Microsoft.NETCore.App', major) ? null : 'IW4M_DOTNET_INCOMPATIBLE'));
  row('aspnetcore', noDotnet ? 'IW4M_DOTNET_MISSING' : (hasStable(runtimes, 'Microsoft.AspNetCore.App', major) ? null : 'IW4M_DOTNET_INCOMPATIBLE'));
  // g_logsync must be set explicitly (1 to 3); CONTROL's generated config omits it, and an absent value
  // does not prove that the game log is flushed for IW4MAdmin.
  row('game-log', typeof gameLog === 'string' && gameLog.trim() && /^[1-3]$/.test(String(gameLogSync ?? '').trim()) ? null : 'IW4M_GAME_LOG_NOT_CONFIGURED');
  const validPort = Number.isInteger(port) && port >= 1024 && port <= 65535;
  row('port', !validPort ? 'IW4M_SETTINGS_INVALID' : (portFree !== true || portUsedBy ? 'IW4M_PORT_IN_USE' : null));
  row('b3', b3Enabled === false ? null : 'IW4M_B3_CONFLICT');
  return { ready: rows.every(entry => entry.ok), rows };
}

export function validDotnetPath(value) {
  if (typeof value !== 'string' || !path.isAbsolute(value) || /[\x00-\x1f\x7f]/.test(value) || value.length > 512) fail('IW4M_SETTINGS_INVALID');
  if (!/^dotnet(?:\.exe)?$/i.test(path.basename(value))) fail('IW4M_SETTINGS_INVALID');
  return path.resolve(value);
}

// Same rule as assertB3PathsPrivate (security audit 4.18.26, A3-5): the runtime CONTROL starts with
// RCON and account secrets must not be writable by other users (owner this user or root, no group/world write).
export async function assertDotnetPathPrivate(dotnetPath, { platform = process.platform, getuid = () => process.getuid(), privateGroup = gid => groupWriteIsPrivate(gid, { uid: getuid() }) } = {}) {
  if (platform === 'win32') return;
  const owners = [getuid(), 0];
  const real = await fs.realpath(dotnetPath).catch(() => null);
  const targets = [path.dirname(dotnetPath), ...(real ? [real, path.dirname(real)] : [])];
  for (const target of targets) {
    const stats = await fs.stat(target).catch(() => null);
    if (stats && (stats.mode & 0o002 || (stats.mode & 0o020 && !privateGroup(stats.gid)) || !owners.includes(stats.uid))) fail('B3_PATH_WRITABLE_BY_OTHERS');
  }
}

// Host-wide override of the dotnet executable (iw4m-environment.json, mode 0600).
export class Iw4mEnvironment {
  constructor(file, { execFileAsync, platform, getuid, privateGroup } = {}) {
    this.file = path.resolve(file);
    this.execFileAsync = execFileAsync;
    this.privacy = Object.fromEntries(Object.entries({ platform, getuid, privateGroup }).filter(([, value]) => value !== undefined));
  }
  async read() {
    try {
      const data = JSON.parse(await fs.readFile(this.file, 'utf8'));
      if (data?.version !== 1) return { dotnetPath: null, updatedAt: null };
      return { dotnetPath: typeof data.dotnetPath === 'string' ? data.dotnetPath : null, updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : null };
    } catch (error) { if (error.code === 'ENOENT' || error instanceof SyntaxError) return { dotnetPath: null, updatedAt: null }; throw error; }
  }
  async save(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => key !== 'dotnetPath')) fail('IW4M_SETTINGS_INVALID');
    const dotnetPath = input.dotnetPath == null || input.dotnetPath === '' ? null : validDotnetPath(input.dotnetPath);
    if (dotnetPath) await assertDotnetPathPrivate(dotnetPath, this.privacy);
    const record = { version: 1, dotnetPath, updatedAt: new Date().toISOString() };
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    const temporary = `${this.file}.tmp-${crypto.randomUUID()}`;
    await fs.writeFile(temporary, JSON.stringify(record, null, 2), { flag: 'wx', mode: 0o600 });
    await renameWithRetry(temporary, this.file);
    return { dotnetPath: record.dotnetPath, updatedAt: record.updatedAt };
  }
  async check() {
    const environment = await this.read();
    try {
      if (environment.dotnetPath) await assertDotnetPathPrivate(environment.dotnetPath, this.privacy);
      const runtimes = await probeDotnet(environment.dotnetPath || 'dotnet', this.execFileAsync ? { execFileAsync: this.execFileAsync } : {});
      return { environment, runtimes, dotnetError: null };
    } catch (error) { return { environment, runtimes: [], dotnetError: error.code || 'IW4M_DOTNET_MISSING' }; }
  }
}
