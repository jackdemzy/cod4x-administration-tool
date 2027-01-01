import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { renameWithRetry } from './atomic-rename.mjs';
import { IW4M_CONSTANTS } from './iw4m-release.mjs';
import { IW4M_DEFAULT_SETTINGS, IW4M_DEFAULT_SERVER } from './iw4m-default-settings.mjs';
import { normalizeIw4mSettings } from './iw4m-settings.mjs';

// Block 25: IW4MAdmin's settings file. CONTROL merges its owned keys into the document IW4MAdmin keeps
// (IW4MAdmin adds `Id`, defaults and reorders while running) and never replaces the whole file.
const fail = (code, message = code) => { throw Object.assign(new Error(message), { code }); };
const REDACTED = '<redacted>';

export function iw4mPaths(instance) {
  if (!instance?.homePath || !path.isAbsolute(instance.homePath)) fail('IW4M_SETTINGS_INVALID');
  const root = path.join(instance.homePath, 'iw4madmin');
  const app = path.join(root, 'app');
  const logs = path.join(instance.homePath, 'logs');
  return {
    root, app,
    settings: path.join(app, 'Configuration', 'IW4MAdminSettings.json'),
    database: path.join(app, 'Database'),
    logDir: path.join(app, 'Log'),
    dbBackups: path.join(root, 'db-backups'),
    manifest: path.join(root, 'release-manifest.json'),
    stdout: path.join(logs, 'iw4m-stdout.log'),
    stderr: path.join(logs, 'iw4m-stderr.log'),
    state: path.join(logs, 'iw4m-runtime-state.json')
  };
}

const plainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

// existing: the parsed current file (or null for a fresh install). Returns a new object; inputs are not changed.
export function renderIw4mSettings({ existing = null, netPort, rconPassword, gameLogFile, settings } = {}) {
  if (existing !== null && !plainObject(existing)) fail('IW4M_SETTINGS_INVALID', 'The existing IW4MAdmin settings file is not a JSON object.');
  if (typeof rconPassword !== 'string' || !rconPassword) fail('RCON_PASSWORD_MISSING');
  if (!Number.isInteger(netPort) || netPort < 1 || netPort > 65535) fail('IW4M_SETTINGS_INVALID');
  if (typeof gameLogFile !== 'string' || !path.isAbsolute(gameLogFile)) fail('IW4M_GAME_LOG_NOT_CONFIGURED');
  const { port, whitelist } = normalizeIw4mSettings(settings);
  const document = structuredClone(existing ?? IW4M_DEFAULT_SETTINGS);
  const webfront = plainObject(document.Webfront) ? document.Webfront : structuredClone(IW4M_DEFAULT_SETTINGS.Webfront);
  document.Webfront = { ...webfront, Enabled: true, BindUrl: `http://0.0.0.0:${port}`, EnableConnectionWhitelist: whitelist.length > 0, ConnectionWhitelist: [...whitelist] };
  document.DatabaseProvider = 'sqlite';
  // Exactly one server: this instance. Keys IW4MAdmin added to its entry (rules, messages) are kept.
  const servers = Array.isArray(document.Servers) ? document.Servers.filter(plainObject) : [];
  const previous = servers.find(entry => entry.Port === netPort) ?? servers[0] ?? null;
  document.Servers = [{
    ...structuredClone(IW4M_DEFAULT_SERVER), ...(previous ?? {}),
    IPAddress: '127.0.0.1', Port: netPort, Password: rconPassword, ManualLogPath: gameLogFile,
    RConParserVersion: IW4M_CONSTANTS.rconParser, EventParserVersion: IW4M_CONSTANTS.eventParser
  }];
  return document;
}

// Copy for logs and the config view: secrets and the installation id replaced.
export function redactIw4mSettings(document) {
  const copy = structuredClone(document);
  if (!plainObject(copy)) return copy;
  if (Array.isArray(copy.Servers)) for (const entry of copy.Servers) if (plainObject(entry) && entry.Password != null) entry.Password = REDACTED;
  if (plainObject(copy.Webfront) && copy.Webfront.SslCertificatePassword != null) copy.Webfront.SslCertificatePassword = REDACTED;
  if (copy.ConnectionString != null) copy.ConnectionString = REDACTED;
  if (copy.Id != null) copy.Id = REDACTED;
  return copy;
}

// home: as for writeIw4mSettings; no link between it and the file (a linked file would feed foreign keys in).
export async function readIw4mSettings(file, { home } = {}) {
  await settingsPathChecked(file, home);
  let text;
  try { text = await fs.readFile(file, 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  try { return JSON.parse(text.replace(/^\uFEFF/, '')); }
  catch { fail('IW4M_SETTINGS_INVALID', 'The IW4MAdmin settings file is not valid JSON.'); }
}

// The target stays inside root and no existing component from root down is a link (Codex #129: a linked
// Lib/ must never send a copy or a delete outside the app tree).
export async function iw4mInside(root, name) {
  const target = path.resolve(root, ...name.split('/'));
  const relative = path.relative(root, target);
  if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) fail('INSTALL_ARCHIVE_INVALID');
  let current = root;
  for (const segment of ['', ...relative.split(path.sep)]) {
    current = segment ? path.join(current, segment) : current;
    const stats = await fs.lstat(current).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
    if (!stats) break;
    if (stats.isSymbolicLink()) fail('INSTALL_ARCHIVE_INVALID');
  }
  return target;
}

async function settingsPathChecked(file, home) {
  if (typeof home !== 'string' || !path.isAbsolute(home)) fail('IW4M_SETTINGS_INVALID');
  await iw4mInside(home, path.relative(home, file).split(path.sep).join('/'));
}
async function replaceFile(file, text) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  // Dot name: a temp file left by a crash (RCON password inside) is skipped by every restore-point capture.
  const temporary = path.join(path.dirname(file), `.${path.basename(file)}.tmp-${crypto.randomUUID()}`);
  try {
    await fs.writeFile(temporary, text, { flag: 'wx', mode: 0o600 });
    await renameWithRetry(temporary, file);
  } catch (error) { await fs.rm(temporary, { force: true }).catch(() => {}); throw error; }
  await fs.chmod(file, 0o600).catch(() => {});
}

// Atomic write with mode 0600; returns the previous text (null when there was no file) for restoreIw4mSettings.
// home: the instance home; no link may sit between it and the file (the document holds the RCON password).
export async function writeIw4mSettings(file, document, { home } = {}) {
  await settingsPathChecked(file, home);
  let previous = null;
  try { previous = await fs.readFile(file, 'utf8'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  await replaceFile(file, `${JSON.stringify(document, null, 2)}\n`);
  return { previous };
}

// Puts the previous text back; null removes the file (there was none before).
export async function restoreIw4mSettings(file, previous, { home } = {}) {
  await settingsPathChecked(file, home);
  if (previous === null) { await fs.rm(file, { force: true }); return; }
  await replaceFile(file, previous);
}
