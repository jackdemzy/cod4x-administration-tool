import fs from 'node:fs/promises';
import { readRegular as readPlainFile } from './safe-file.mjs';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { renameWithRetry } from './atomic-rename.mjs';

// Block 21 (4.18.27): which files of a local instance belong to which restore-point part, and how
// they are put back. Never captured: the vault, b3/b3.xml and b3/plugin_auth.ini (B3 writes both from
// the vault on every start), logs, players, zone, mods, usermaps, the BaseGame.

export const PARTS_BY_ACTION = Object.freeze({
  'config.change': ['record', 'config'],
  'plugin.change': ['record', 'plugins'],
  'b3.plugin.change': ['record', 'b3files'],
  'b3.migration': ['record', 'b3files'],
  'core.change': ['record', 'core'],
  // Block 25: IW4MAdmin install/update/rollback. The database is not in the point; ref part iw4mdb names
  // the backup copy an update took before the change, and is empty on a fresh install (rollback moves the
  // bootstrapped database aside, see lib/iw4m-install.mjs).
  'iw4m.change': ['record', 'iw4mfiles', 'iw4mdb'],
  // No iw4mfiles in generic points: IW4MAdmin's program files only make sense with the database they
  // migrated, so they move only through iw4m.change points (with the iw4mdb backup) and rollbackIw4m.
  'restore.safety': ['record', 'config', 'plugins', 'b3files', 'b3sqlite', 'core'],
  manual: ['record', 'config', 'plugins', 'b3files', 'b3sqlite', 'core'],
});
// A rollback after an automatic change puts back only the record fields that change touches, so a
// parallel change of another field (e.g. B3 plugins next to CoD4x plugins) is never undone with it.
export const RECORD_FIELDS_BY_ACTION = Object.freeze({
  'config.change': [], 'plugin.change': ['plugins'], 'b3.plugin.change': ['b3Plugins'], 'b3.migration': [], 'core.change': ['serverCore'], 'iw4m.change': ['iw4mInstalledTag'],
});
// Files a rollback leaves alone: a B3 plugin change does not write the B3 database settings.
// Parts a generic (manual) restore never puts back; IW4MAdmin has its own rollback (lib/iw4m-install.mjs).
export const IW4M_PARTS = Object.freeze(['iw4mfiles', 'iw4mdb']);
export const ROLLBACK_KEEP_BY_ACTION = Object.freeze({ 'b3.plugin.change': ['b3/database.json'] });
const MAX_DIRECTORY_FILES = 512;
const fail = (code, extra) => { throw Object.assign(new Error(code), { code, ...extra }); };
const invalid = () => fail('RESTORE_POINT_INVALID');
const samePath = (a, b) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
const sha256Of = bytes => crypto.createHash('sha256').update(bytes).digest('hex');

// Directories a part may write into (relative to the home, "/" separated), and whether files there
// that the point does not hold are moved aside on restore.
const SINGLE = { config: ['main/server.cfg'], b3sqlite: ['b3/b3.db'], b3files: ['b3/database.json'] };
const DIRECTORIES = { plugins: ['plugins'], b3files: ['b3/plugins', 'b3/extplugins'] };
const PLUGIN_FILE = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,120}\.(dll|so)$/i;
// Block 25: iw4mfiles = every regular file under iw4madmin/app except the database, IW4MAdmin's logs and
// the settings file (CONTROL writes it from the vault on every start; it holds the RCON password).
export const IW4M_APP = 'iw4madmin/app';
export const IW4M_MAX_FILES = 2048;
const IW4M_SEGMENT = /^[A-Za-z0-9_+@()\[\]{}~,=-][A-Za-z0-9_+@()\[\]{}~,=. -]{0,254}$/;
const IW4M_EXCLUDED = new Set(['Database', 'Log']);
const IW4M_SETTINGS_FILE = 'Configuration/IW4MAdminSettings.json';
function iw4mFileAllowed(name) {
  if (typeof name !== 'string' || !name.startsWith(`${IW4M_APP}/`) || name.length > 1024) return false;
  const relative = name.slice(IW4M_APP.length + 1);
  const segments = relative.split('/');
  if (IW4M_EXCLUDED.has(segments[0]) || relative === IW4M_SETTINGS_FILE) return false;
  return segments.every(segment => IW4M_SEGMENT.test(segment) && segment !== '.' && segment !== '..' && !segment.endsWith(' ') && !segment.endsWith('.'));
}
// All captured IW4MAdmin files (names relative to the home). Links are refused, dot entries (.removed,
// temp files) and names outside IW4M_SEGMENT skipped, more than IW4M_MAX_FILES files is RESTORE_POINT_TOO_LARGE.
async function listIw4mFiles(home) {
  const root = path.join(home, ...IW4M_APP.split('/'));
  const names = [];
  // Configuration/ holds the release's defaults and runtime files of IW4MAdmin and its plugins (tokens too):
  // only the files the installed release ships are program files (own review #129).
  const released = new Set((await readIw4mManifest(home))?.files || []);
  const visit = async relative => {
    const directory = relative ? path.join(root, ...relative.split('/')) : root;
    try { await realDirectory(directory); } catch (error) { if (error.code === 'ENOENT' && !relative) return; throw error; }
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue;
      const child = relative ? `${relative}/${entry.name}` : entry.name;
      if (!relative && IW4M_EXCLUDED.has(entry.name)) continue;
      if (entry.isSymbolicLink()) invalid();
      if (entry.isDirectory()) await visit(child);
      else if (entry.isFile()) {
        const name = `${IW4M_APP}/${child}`;
        // A name outside the rule (an admin's own file, e.g. "My-Plugin!.js") is left alone like a dot entry,
        // instead of blocking every later capture.
        if (!iw4mFileAllowed(name)) continue;
        if (child.startsWith('Configuration/') && !released.has(child)) continue;
        names.push(name);
        if (names.length > IW4M_MAX_FILES) fail('RESTORE_POINT_TOO_LARGE');
      } else invalid();
    }
  };
  await visit('');
  return names.sort();
}
const B3_FILE = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,120}$/;

function fileAllowed(part, name) {
  if (part === 'iw4mfiles') return iw4mFileAllowed(name);
  if (SINGLE[part]?.includes(name)) return true;
  const slash = name.lastIndexOf('/');
  const directory = name.slice(0, slash), file = name.slice(slash + 1);
  if (!DIRECTORIES[part]?.includes(directory)) return false;
  return part === 'plugins' ? PLUGIN_FILE.test(file) : B3_FILE.test(file) && !file.startsWith('.');
}

// The directory exists, is no link and is where it claims to be.
async function realDirectory(directory) {
  const stats = await fs.lstat(directory);
  if (!stats.isDirectory() || stats.isSymbolicLink() || !samePath(await fs.realpath(directory), path.resolve(directory))) invalid();
  return directory;
}
async function readRegular(file) {
  try { return await readPlainFile(file, { singleLink: true }); } catch (error) {
    if (error.code === 'ENOENT') return null;
    if (error.code === 'UNSAFE_FILE' || error.code === 'ELOOP') invalid();
    throw error;
  }
}
async function listDirectory(home, relative, part) {
  const directory = path.join(home, ...relative.split('/'));
  try { await realDirectory(directory); } catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  const names = [];
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    if (names.length > MAX_DIRECTORY_FILES) fail('RESTORE_POINT_TOO_LARGE');
    const name = `${relative}/${entry.name}`;
    if (entry.isFile() && fileAllowed(part, name)) names.push(name);
  }
  return names.sort();
}

// maxBytes: the store's limit, checked before reading (Codex #129) so a huge file is refused, not buffered.
export async function collectInstanceParts(instance, parts, { maxBytes = 268435456 } = {}) {
  const entries = [], data = {}, refs = {};
  let total = 0;
  const home = instance.homePath;
  for (const part of parts) {
    if (part === 'record') data.record = structuredClone(instance);
    else if (part === 'core') {
      const bytes = await fs.readFile(instance.serverCore.executablePath).catch(() => null);
      refs.core = { executablePath: instance.serverCore.executablePath, version: instance.serverCore.version, sha256: bytes ? sha256Of(bytes) : null };
    } else {
      if (part === 'iw4mdb') continue; // a ref part, filled by the caller (lib/iw4m-install.mjs)
      const names = part === 'iw4mfiles' ? await listIw4mFiles(home) : [...(SINGLE[part] || []), ...(await Promise.all((DIRECTORIES[part] || []).map(directory => listDirectory(home, directory, part)))).flat()];
      if (part !== 'iw4mfiles' && !SINGLE[part] && !DIRECTORIES[part]) invalid();
      // The release manifest decides which files the next update removes, so it moves with the files.
      if (part === 'iw4mfiles') refs.iw4mfiles = { manifest: await readIw4mManifest(home) };
      for (const name of names) {
        const size = (await fs.lstat(path.join(home, ...name.split('/'))).catch(() => null))?.size || 0;
        if ((total += size) > maxBytes) fail('RESTORE_POINT_TOO_LARGE');
        const bytes = await readRegular(path.join(home, ...name.split('/')));
        if (bytes) entries.push({ part, name, bytes });
      }
    }
  }
  return { entries, data, refs, parts: [...parts] };
}

// True when restoring these parts of the point puts code back (Block 20 rule: code needs server.code).
// current: today's record. Every point with "record" holds the whole record, so a core or plugin
// approval in it that differs from today counts as code too (security review 4.18.27).
const CODE_RECORD_FIELDS = ['serverCore', 'plugins', 'iw4mInstalledTag'];
export function pointBringsCode(manifest, parts, current = null) {
  const chosen = parts.filter(part => manifest.parts.includes(part));
  if (chosen.some(part => ['plugins', 'core', 'files', 'iw4mfiles', 'iw4mdb'].includes(part))) return true;
  if (chosen.includes('record')) {
    const record = manifest.data?.record;
    if (!record || !current) return true;
    if (CODE_RECORD_FIELDS.some(field => JSON.stringify(record[field] ?? null) !== JSON.stringify(current[field] ?? null))) return true;
  }
  return chosen.includes('b3files') && manifest.files.some(entry => entry.part === 'b3files' && entry.name.startsWith('b3/extplugins/'));
}

async function moveAside(home, relative, stamp) {
  const file = path.join(home, ...relative.split('/'));
  const archive = path.join(path.dirname(file), '.removed');
  await fs.mkdir(archive, { mode: 0o700 }).catch(error => { if (error.code !== 'EEXIST') throw error; });
  await realDirectory(archive);
  await fs.rename(file, path.join(archive, `${path.basename(file)}.${stamp}`));
}
// IW4MAdmin files the point does not hold go to iw4madmin/.removed/<stamp>/..., outside app/, so IW4MAdmin
// never loads a moved-aside plugin.
async function moveAsideIw4m(home, relative, stamp) {
  const file = path.join(home, ...relative.split('/'));
  const archiveRoot = path.join(home, 'iw4madmin', '.removed');
  const target = path.join(archiveRoot, stamp, ...relative.slice(IW4M_APP.length + 1).split('/'));
  // One level at a time, each checked before anything is created below it (Codex #129: a linked .removed or
  // .removed/<stamp>/... must not get directories outside the instance).
  let current = archiveRoot;
  for (const segment of ['', ...path.relative(archiveRoot, path.dirname(target)).split(path.sep)]) {
    current = path.join(current, segment);
    await fs.mkdir(current, { mode: 0o700 }).catch(error => { if (error.code !== 'EEXIST') throw error; });
    await realDirectory(current);
  }
  await fs.rename(file, target);
}

// iw4madmin/release-manifest.json = { tag, files } of the installed release (lib/iw4m-install.mjs).
const IW4M_MANIFEST = 'iw4madmin/release-manifest.json';
// A release file name (relative to app/) the manifest may hold; installIw4m refuses an archive with any other.
export const iw4mReleaseNameAllowed = name => typeof name === 'string'
  && (iw4mFileAllowed(`${IW4M_APP}/${name}`) || name.startsWith('Database/') || name.startsWith('Log/') || name === IW4M_SETTINGS_FILE);
export function validIw4mManifest(value) {
  if (value === null) return null;
  if (!value || typeof value !== 'object' || typeof value.tag !== 'string' || value.tag.length > 64 || !Array.isArray(value.files) || value.files.length > IW4M_MAX_FILES
    || !value.files.every(iw4mReleaseNameAllowed)) invalid();
  return { tag: value.tag, files: [...value.files] };
}
async function readIw4mManifest(home) {
  const bytes = await readRegular(path.join(home, ...IW4M_MANIFEST.split('/')));
  if (!bytes) return null;
  // A present but damaged manifest fails the capture (Codex #129): a point holding null would delete it on rollback.
  let value;
  try { value = JSON.parse(bytes.toString('utf8')); } catch { invalid(); }
  return validIw4mManifest(value);
}
async function writeIw4mManifest(home, value) {
  const file = path.join(home, ...IW4M_MANIFEST.split('/'));
  const manifest = validIw4mManifest(value ?? null);
  if (!manifest) { await fs.rm(file, { force: true }); return; }
  await writeAtomic(file, Buffer.from(JSON.stringify(manifest, null, 2)));
}

// refs.iw4mdb = { dir: 'iw4madmin/db-backups/<name>', files: [{ name, bytes, sha256 }] } (lib/iw4m-install.mjs).
export const IW4M_DB_BACKUP_DIR = 'iw4madmin/db-backups';
const IW4M_DB_FILE = /^Database\.db(?:-wal|-shm|-journal)?$/;
function iw4mDbBackupDir(home, ref) {
  const dir = ref?.dir;
  if (typeof dir !== 'string' || !dir.startsWith(`${IW4M_DB_BACKUP_DIR}/`) || !/^[0-9A-Za-z][0-9A-Za-z._-]{0,127}$/.test(dir.slice(IW4M_DB_BACKUP_DIR.length + 1))) invalid();
  if (!Array.isArray(ref.files) || !ref.files.length || ref.files.length > 4 || ref.files.some(entry => !IW4M_DB_FILE.test(entry?.name || '') || !/^[0-9a-f]{64}$/.test(entry?.sha256 || ''))) invalid();
  return path.join(home, ...dir.split('/'));
}
// Database files are hashed and copied in chunks (Codex #129): a large database never sits in memory whole.
export async function sha256File(file) {
  const hash = crypto.createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}
export async function checkIw4mDbBackup(home, ref) {
  const directory = iw4mDbBackupDir(home, ref);
  // No link on the way to the backup either (own review #129): a linked db-backups would feed a foreign database.
  await realDirectory(directory).catch(error => { if (error.code === 'ENOENT') fail('IW4M_DB_BACKUP_MISSING'); throw error; });
  for (const entry of ref.files) {
    const file = path.join(directory, entry.name);
    const stats = await fs.lstat(file).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
    if (!stats?.isFile() || stats.nlink !== 1 || await sha256File(file) !== entry.sha256) fail('IW4M_DB_BACKUP_MISSING');
  }
}
// ref null: the point was taken before any database existed (fresh install), so today's database moves aside.
async function restoreIw4mDb(home, ref, stamp) {
  const target = path.join(home, ...IW4M_APP.split('/'), 'Database');
  await fs.mkdir(target, { recursive: true, mode: 0o700 });
  await realDirectory(target);
  const wanted = new Set(ref ? ref.files.map(entry => entry.name) : []);
  // SQLite side files of today's database must not be replayed onto the restored file.
  for (const entry of await fs.readdir(target, { withFileTypes: true })) {
    // Linked or other non-file entries go aside too (Codex #129): SQLite would write through a linked -shm.
    if (IW4M_DB_FILE.test(entry.name) && (!wanted.has(entry.name) || !entry.isFile())) await moveAsideIw4m(home, `${IW4M_APP}/Database/${entry.name}`, stamp);
  }
  if (!ref) return;
  const source = iw4mDbBackupDir(home, ref);
  for (const entry of ref.files) {
    const file = path.join(target, entry.name);
    const temporary = path.join(target, `.restore-${crypto.randomUUID()}`);
    try {
      await fs.copyFile(path.join(source, entry.name), temporary, fs.constants.COPYFILE_EXCL);
      await fs.chmod(temporary, 0o600);
      await renameWithRetry(temporary, file, { rename: (from, to) => fs.rename(from, to) });
    } catch (error) { await fs.unlink(temporary).catch(() => {}); throw error; }
  }
}

async function writeAtomic(file, bytes) {
  const temporary = path.join(path.dirname(file), `.restore-${crypto.randomUUID()}`);
  await fs.writeFile(temporary, bytes, { flag: 'wx', mode: 0o600 });
  try { await renameWithRetry(temporary, file, { rename: (from, to) => fs.rename(from, to) }); }
  catch (error) { await fs.unlink(temporary).catch(() => {}); throw error; }
}

// Puts the chosen parts of a verified point back. Every name is checked against the part's allowed
// files before the first write; files the point does not hold are moved to .removed, never deleted.
// keep: names left as they are (neither written nor moved aside), e.g. b3/database.json on the rollback
// of a B3 plugin change, which the B3 database settings change under their own lock.
export async function restoreInstanceParts(instance, point, parts, { store, now = () => new Date(), recordFields = null, keep = [] }) {
  const { manifest } = point;
  if (manifest.data.record && manifest.data.record.id !== instance.id) invalid();
  const chosen = parts.filter(part => manifest.parts.includes(part));
  const files = manifest.files.filter(entry => chosen.includes(entry.part) && !keep.includes(entry.name));
  for (const entry of files) if (!fileAllowed(entry.part, entry.name)) invalid();
  const home = instance.homePath;
  await realDirectory(home);
  // Checked before the first write: the record (model, paths, port) and, when the core part would switch
  // to another core, that this core still has the hash it had when the point was taken.
  const withRecord = chosen.includes('record') || chosen.includes('core');
  if (withRecord) {
    try {
      const record = manifest.data.record;
      if (!record) invalid();
      if (!recordFields || recordFields.length) await store.checkRecord(instance.id, record, recordFields);
      const core = manifest.refs.core;
      if (chosen.includes('core') && core?.sha256 && !samePath(record.serverCore?.executablePath || '', instance.serverCore.executablePath)) {
        const bytes = await fs.readFile(core.executablePath).catch(() => null);
        if (!bytes || sha256Of(bytes) !== core.sha256) fail('RESTORE_POINT_CORE_CHANGED');
      }
    } catch (error) { throw Object.assign(error, { beforeWrite: true }); }
  }
  // Block 25: no link on the way from the home to iw4madmin/app (Codex #129), checked before the first mkdir.
  if (chosen.some(part => IW4M_PARTS.includes(part))) {
    let current = home;
    for (const segment of [...IW4M_APP.split('/'), ...(chosen.includes('iw4mdb') ? ['Database'] : [])]) { // app/Database too (own review #129)
      current = path.join(current, segment);
      const stats = await fs.lstat(current).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
      if (stats?.isSymbolicLink() || (stats && !stats.isDirectory())) throw Object.assign(new Error('RESTORE_POINT_INVALID'), { code: 'RESTORE_POINT_INVALID', beforeWrite: true });
    }
  }
  // Block 25: the IW4MAdmin database backup a point names must be complete before the first write.
  const iw4mdb = chosen.includes('iw4mdb') ? manifest.refs.iw4mdb || null : null;
  if (iw4mdb) {
    try { await checkIw4mDbBackup(home, iw4mdb); } catch (error) { throw Object.assign(error, { beforeWrite: true }); }
  }
  const stamp = now().toISOString().replace(/[:.]/g, '-');
  const restored = [], skipped = parts.filter(part => !manifest.parts.includes(part));
  for (const part of chosen) {
    if (part === 'record' || part === 'core' || part === 'b3mysql' || part === 'iw4mdb') continue;
    const wanted = new Set(files.filter(entry => entry.part === part).map(entry => entry.name));
    const present = (part === 'iw4mfiles' ? await listIw4mFiles(home) : [...(SINGLE[part] || []).filter(Boolean), ...(await Promise.all((DIRECTORIES[part] || []).map(directory => listDirectory(home, directory, part)))).flat()]).filter(name => !keep.includes(name));
    for (const name of present) {
      if (wanted.has(name)) continue;
      if (await readRegular(path.join(home, ...name.split('/'))) !== null) {
        if (part === 'iw4mfiles') await moveAsideIw4m(home, name, stamp); else await moveAside(home, name, stamp);
      }
    }
    for (const name of wanted) {
      const file = path.join(home, ...name.split('/'));
      const relative = path.relative(home, file);
      if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) invalid();
      await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
      await realDirectory(path.dirname(file));
      const current = await readRegular(file);
      const bytes = point.file(part, name);
      if (!current || !current.equals(bytes)) await writeAtomic(file, bytes);
    }
    restored.push(part);
  }
  if (chosen.includes('iw4mfiles') && manifest.refs.iw4mfiles) await writeIw4mManifest(home, manifest.refs.iw4mfiles.manifest);
  if (chosen.includes('iw4mdb')) { await restoreIw4mDb(home, iw4mdb, stamp); restored.push('iw4mdb'); }
  // The record last: it names the plugin files and the core that are now in place.
  if (withRecord) {
    const record = manifest.data.record;
    if (!recordFields || recordFields.length) await store.replaceRecord(instance.id, record, recordFields);
    if (chosen.includes('record')) restored.push('record');
    if (chosen.includes('core')) restored.push('core');
  }
  return { restored, skipped };
}
