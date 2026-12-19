// "New server" wizard backend: builds a complete server folder (core + CoD4 game files + mods) and registers it.
// The CoD4 game files are only COPIED from the user's own installation (never downloaded, never moved).
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { browseRoots } from './fs-browse.mjs';
import { importCoreSupport, inspectCoreSupport } from './core-support-files.mjs';

export class NewServerError extends Error {
  constructor(code, message, status = 400) { super(message); this.code = code; this.status = status; }
}

// Same shape as a server ID (lowercased), so registration cannot fail after the copy.
const NAME = /^[A-Za-z][A-Za-z0-9-]{0,47}$/;
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
// Both chosen folders must lie inside the same allow-listed roots the folder browser offers.
const below = root => (root.endsWith(path.sep) ? root : root + path.sep);
const insideRoots = (target, roots) => roots.some(root => target === root || target.startsWith(below(root)));
const networkPath = value => /^[\\/]{2}/.test(String(value || ''));
const FOLDERS = ['main', 'zone', 'mods', 'plugins', 'usermaps', 'players', 'logs'];

export function defaultCod4Paths(platform = process.platform, home = os.homedir()) {
  return platform === 'win32'
    ? ['C:\\Program Files (x86)\\Steam\\steamapps\\common\\Call of Duty 4', 'C:\\Program Files\\Steam\\steamapps\\common\\Call of Duty 4', 'C:\\Program Files (x86)\\Activision\\Call of Duty 4 - Modern Warfare', 'C:\\Games\\Call of Duty 4']
    : [path.join(home, '.steam/steam/steamapps/common/Call of Duty 4'), path.join(home, '.local/share/Steam/steamapps/common/Call of Duty 4'), '/opt/cod4', '/srv/cod4'];
}

// shortcut: no Windows registry lookup yet; default folders and the base games of existing instances cover the usual cases.
export async function detectCod4Installations({ platform, inspect, instanceBasePaths = [], candidates = defaultCod4Paths(platform) }) {
  const found = [], seen = new Set();
  for (const [source, list] of [['default', candidates], ['instance', instanceBasePaths]]) {
    for (const candidate of list) {
      if (!candidate || seen.has(candidate)) continue;
      seen.add(candidate);
      try { if ((await inspect(candidate)).valid) found.push({ path: candidate, source }); } catch { /* not usable */ }
    }
  }
  return found;
}

async function walk(root, rel = '') {
  const files = [];
  for (const entry of await fs.readdir(path.join(root, rel), { withFileTypes: true })) {
    const next = path.join(rel, entry.name);
    if (entry.isDirectory()) files.push(...await walk(root, next));
    else if (entry.isFile()) files.push({ rel: next, bytes: (await fs.stat(path.join(root, next))).size });
  }
  return files;
}

// main/*.iwd and zone/* are required; mods and usermaps follow the choice. Links and special files are skipped.
export async function copyPlan(source, { copyMods = true, copyUsermaps = true } = {}) {
  const plan = [];
  const add = async (dir, filter = () => true) => {
    try { plan.push(...(await walk(source, dir)).filter(file => filter(file.rel))); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  };
  await add('main', rel => rel.toLowerCase().endsWith('.iwd'));
  await add('zone');
  if (copyMods) await add('mods');
  if (copyUsermaps) await add('usermaps');
  return plan;
}

// CoD4x master-server rule: bot names must start with [BOT]. Bot Warfare uses botnames.txt verbatim.
async function prefixBotNames(folder, log) {
  const root = path.resolve(folder), file = path.resolve(root, 'mods', 'mp_bots', 'scriptdata', 'botnames.txt');
  if (!file.startsWith(below(root))) return;
  let text;
  try { text = await fs.readFile(file, 'utf8'); } catch { return; }
  const out = text.split(/\r?\n/).map(line => (line.trim() && !line.startsWith('[BOT]') ? `[BOT]${line.trim()}` : line)).join('\r\n');
  if (out !== text) { await fs.writeFile(file, out); log('Bot names prefixed with [BOT] (CoD4x master-server rule)'); }
}

export async function createServerFromScratch(input, deps) {
  const { parentFolder, name, port, platform, cod4xVersion, coreSource = '', packageSource = '', modSources = [], botWarfare = false, botPrefix = true, baseGameSource, copyMods = true, copyUsermaps = true } = input;
  const { inspect, freeBytes, installCore, createInstance, managedRoot = null, instanceExists = async () => false, preflightCore = async () => {}, checkCoreBuild = async () => {}, adoptCore = async () => {}, downloadSupportPackage = null, installBotWarfare = async () => { throw new NewServerError('NEWSERVER_BOTWARFARE', 'Bot Warfare download is not available'); }, coreExecutable = 'cod4x18_dedrun.exe', log = () => {}, onProgress = () => {} } = deps;
  if (!NAME.test(String(name || '')) || RESERVED.test(name)) throw new NewServerError('NEWSERVER_NAME', 'Name: start with a letter, then letters, digits and - only (max 48 characters)');
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new NewServerError('NEWSERVER_PORT', 'UDP port must be a whole number between 1024 and 65535');
  if (await instanceExists(name.toLowerCase())) throw new NewServerError('NEWSERVER_EXISTS', `A server with the ID ${name.toLowerCase()} already exists`, 409);
  if (networkPath(parentFolder) || networkPath(baseGameSource)) throw new NewServerError('NEWSERVER_NETWORK_PATH', 'Network (UNC) and device paths are not supported');
  if (!path.isAbsolute(String(parentFolder || ''))) throw new NewServerError('NEWSERVER_PARENT', 'Choose a parent folder');
  const roots = deps.roots || await browseRoots();
  let parent;
  try { parent = await fs.realpath(path.resolve(parentFolder)); } catch { throw new NewServerError('NEWSERVER_PARENT', 'Parent folder not found', 404); }
  if (!insideRoots(parent, roots)) throw new NewServerError('NEWSERVER_PARENT', 'This parent folder is outside the allowed locations', 403);
  if (managedRoot) { const rel = path.relative(path.resolve(managedRoot), parent); if (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))) throw new NewServerError('NEWSERVER_PARENT', 'Choose a folder outside the managed instance folder'); }
  if (!(await fs.stat(parent).catch(() => null))?.isDirectory()) throw new NewServerError('NEWSERVER_PARENT', 'Parent folder not found', 404);
  const inspection = await inspect(baseGameSource);
  if (!inspection.valid) throw new NewServerError('NEWSERVER_BASEGAME', `CoD4 installation invalid: ${(inspection.reasons || []).map(item => item.message).join('; ')}`);
  let source;
  try { source = await fs.realpath(inspection.baseGamePath); } catch { throw new NewServerError('NEWSERVER_BASEGAME', 'CoD4 installation not found', 404); }
  if (!insideRoots(source, roots)) throw new NewServerError('NEWSERVER_BASEGAME', 'This CoD4 installation is outside the allowed locations', 403);
  let coreDir = '';
  if (coreSource) {
    if (networkPath(coreSource)) throw new NewServerError('NEWSERVER_NETWORK_PATH', 'Network (UNC) and device paths are not supported');
    try { coreDir = await fs.realpath(path.resolve(String(coreSource))); } catch { throw new NewServerError('NEWSERVER_CORE_SOURCE', 'Core folder not found', 404); }
    const coreRoot = roots.find(root => coreDir.startsWith(below(root)));
    if (!coreRoot || !coreDir.startsWith(below(coreRoot))) throw new NewServerError('NEWSERVER_CORE_SOURCE', 'This core folder is outside the allowed locations', 403);
    if (!(await fs.stat(path.join(coreDir, coreExecutable)).catch(() => null))?.isFile()) throw new NewServerError('NEWSERVER_CORE_SOURCE', `${coreExecutable} not found in the chosen core folder`);
    // The file's own build must match the chosen version; checked before anything is copied.
    await checkCoreBuild({ executablePath: path.join(coreDir, coreExecutable), cod4xVersion });
  } else await preflightCore({ cod4xVersion, platform });
  // Optional package files (folder or .zip) and mod folders: only from inside the allowed roots, copied never moved.
  const resolveInside = async (value, code) => {
    if (networkPath(value)) throw new NewServerError(code, 'Network (UNC) and device paths are not supported');
    let real;
    try { real = await fs.realpath(path.resolve(String(value))); } catch { throw new NewServerError(code, `${value} not found`, 404); }
    if (!insideRoots(real, roots)) throw new NewServerError(code, 'This folder is outside the allowed locations', 403);
    return real;
  };
  const packagePath = packageSource ? await resolveInside(packageSource, 'NEWSERVER_PACKAGE_SOURCE') : '';
  const modPaths = [];
  for (const item of Array.isArray(modSources) ? modSources.slice(0, 20) : []) {
    const real = await resolveInside(item, 'NEWSERVER_MOD_SOURCE');
    const modRoot = roots.find(root => real.startsWith(below(root)));
    if (!modRoot || !real.startsWith(below(modRoot))) throw new NewServerError('NEWSERVER_MOD_SOURCE', 'This folder is outside the allowed locations', 403);
    if (!(await fs.stat(real)).isDirectory() || !/^[A-Za-z0-9._-]{1,64}$/.test(path.basename(real))) throw new NewServerError('NEWSERVER_MOD_SOURCE', 'A mod source must be a folder with a plain name');
    modPaths.push(real);
  }
  const plan = await copyPlan(source, { copyMods, copyUsermaps });
  const coreBytes = coreDir ? (await walk(coreDir)).reduce((sum, file) => sum + file.bytes, 0) : 0;
  const needed = plan.reduce((sum, file) => sum + file.bytes, 0) + coreBytes;
  const free = await freeBytes(parent);
  if (free < needed * 1.1) throw new NewServerError('NEWSERVER_DISK', `Not enough free disk space: ${needed} bytes needed, ${free} free`, 507);

  const folder = path.resolve(parent, name);
  // Inline barrier right before the file system calls (CodeQL js/path-injection).
  if (!folder.startsWith(below(parent))) throw new NewServerError('NEWSERVER_PARENT', 'This folder is outside the allowed locations', 403);
  try { await fs.mkdir(folder); } catch (error) { throw new NewServerError(error.code === 'EEXIST' ? 'NEWSERVER_EXISTS' : 'NEWSERVER_MKDIR', error.code === 'EEXIST' ? `${folder} already exists; nothing was changed` : error.message, error.code === 'EEXIST' ? 409 : 500); }
  try {
    log(`Created ${folder}`);
    for (const dir of FOLDERS) await fs.mkdir(path.join(folder, dir));
    let done = 0;
    for (const file of plan) {
      const target = path.join(folder, file.rel);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.copyFile(path.join(source, file.rel), target, fs.constants.COPYFILE_EXCL);
      done += file.bytes;
      onProgress({ copiedBytes: done, totalBytes: needed, file: file.rel });
    }
    log(`Copied ${plan.length} game files (${needed} bytes) from ${source}`);
    if (coreDir) {
      // Existing core folder: copy everything, never overwrite the game files already copied.
      await fs.cp(coreDir, folder, { recursive: true, force: false, errorOnExist: false });
      log(`Core copied from ${coreDir}`);
    }
    const supportPlatform = platform === 'windows' ? 'windows' : 'linux';
    if (!packagePath && downloadSupportPackage && (await inspectCoreSupport(folder, supportPlatform).catch(() => ({ missing: ['x'] }))).missing.length) {
      // Package files missing in the chosen core folder: fetch the official 21.2 package (SHA-256 pinned by the caller).
      const dl = await downloadSupportPackage({ platform: supportPlatform }).catch(e => { throw e instanceof NewServerError ? e : new NewServerError('NEWSERVER_PACKAGE_DOWNLOAD', `Package download failed: ${e?.message || e}`, 502); });
      try { const imported = await importCoreSupport({ source: dl.file, coreDir: folder, platform: supportPlatform }); log(`Official package files downloaded: ${imported.imported.length}`); }
      finally { await dl.cleanup?.(); }
    }
    if (packagePath) { const imported = await importCoreSupport({ source: packagePath, coreDir: folder, platform: platform === 'windows' ? 'windows' : 'linux' }); log(`Package files imported: ${imported.imported.length}`); }
    for (const mod of modPaths) { await fs.cp(mod, path.join(folder, 'mods', path.basename(mod)), { recursive: true, force: false, errorOnExist: false }); log(`Mod copied: ${path.basename(mod)}`); }
    if (botWarfare && await fs.stat(path.join(folder, 'mods', 'mp_bots')).then(() => true, () => false)) log('Bot Warfare already present (mods/mp_bots); download skipped');
    else if (botWarfare) await installBotWarfare({ folder }).catch(e => { throw e instanceof NewServerError ? e : new NewServerError('NEWSERVER_BOTWARFARE', `Bot Warfare download failed: ${e?.message || e}`, 502); });
    if (botPrefix) await prefixBotNames(folder, log);
    const { executablePath } = coreDir ? { executablePath: path.join(folder, coreExecutable) } : await installCore({ folder, platform, cod4xVersion });
    // The same proof "Adopt" writes; without it the verified-core gate refuses to start the server.
    await adoptCore({ executablePath, cod4xVersion, platform });
    log(`Core ${cod4xVersion} installed: ${executablePath}`);
    const instance = await createInstance({ id: name.toLowerCase(), name, port, platform, serverCore: { executablePath, version: cod4xVersion }, basePath: folder, fsGame: botWarfare ? 'mods/mp_bots' : '' });
    log(`Instance ${instance?.id || name} registered`);
    const support = await inspectCoreSupport(folder, platform === 'windows' ? 'windows' : 'linux').catch(() => ({ missing: [] }));
    return { instanceId: instance?.id || name.toLowerCase(), folder, copiedFiles: plan.length, copiedBytes: needed, missingSupportFiles: support.missing };
  } catch (error) {
    await fs.rm(folder, { recursive: true, force: true }).catch(() => {});
    log(`Rolled back ${folder}: ${error.message}`);
    throw error;
  }
}
