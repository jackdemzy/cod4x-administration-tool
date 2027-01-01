import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn as nodeSpawn } from 'node:child_process';
import { downloadPinned } from './release-download.mjs';
import { stageArchive } from './archive-install.mjs';
import { renameWithRetry } from './atomic-rename.mjs';
import { iw4mPaths, renderIw4mSettings, iw4mInside as inside } from './iw4m-config.mjs';
import { launchEnvironment } from './iw4m-runtime.mjs';
import { IW4M_CONSTANTS, IW4M_DB_BOOTSTRAP_RELEASE } from './iw4m-release.mjs';
import { restoreInstanceParts, checkIw4mDbBackup, sha256File, IW4M_DB_BACKUP_DIR, iw4mReleaseNameAllowed, IW4M_MAX_FILES, validIw4mManifest } from './instance-restore-points.mjs';

// Block 25: pinned install, update and rollback of IW4MAdmin for one local instance. Every change runs
// through the instance restore points (action iw4m.change, parts record + iw4mfiles). The database is
// never in a point: an update first copies it to iw4madmin/db-backups/ and the point names that copy
// (ref part iw4mdb), so a rollback puts the database of that moment back.
const fail = (code, extra) => { throw Object.assign(new Error(code), { code, ...extra }); };
const DB_FILE = /^Database\.db(?:-wal|-journal)?$/;
// Kept from an existing install on update: IW4MAdmin's own state.
const PROTECTED = name => name === 'Configuration/IW4MAdminSettings.json' || name.startsWith('Database/') || name === 'Database' || name.startsWith('Log/') || name === 'Log';

async function exists(file) { try { await fs.lstat(file); return true; } catch (error) { if (error.code === 'ENOENT') return false; throw error; } }
// Missing = first install (empty list). Present but unreadable fails (Codex #129): an empty list would keep
// every file the new release dropped.
async function readManifest(file) {
  let text;
  try { text = await fs.readFile(file, 'utf8'); } catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  let data = null;
  try { data = JSON.parse(text); } catch { /* checked below */ }
  // Only canonical relative paths (Codex #129): './Database/Database.db' would slip past PROTECTED and delete the database.
  const canonical = name => typeof name === 'string' && name === path.posix.normalize(name) && !name.endsWith('/') && !name.includes('\\') && !path.posix.isAbsolute(name) && name !== '.' && name !== '..' && !name.startsWith('../');
  if (!Array.isArray(data?.files) || !data.files.every(canonical)) fail('IW4M_MANIFEST_INVALID');
  // The capture's own rule too (tag, names, count), so a manifest it would refuse is named here, not as RESTORE_POINT_FAILED.
  try { validIw4mManifest(data); } catch { fail('IW4M_MANIFEST_INVALID'); }
  return data.files;
}
async function writeJson(file, value) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.tmp-${crypto.randomUUID()}`;
  await fs.writeFile(temporary, JSON.stringify(value, null, 2), { flag: 'wx', mode: 0o600 });
  try { await renameWithRetry(temporary, file); } catch (error) { await fs.rm(temporary, { force: true }).catch(() => {}); throw error; }
}

// The SQLite entries of app/Database (null without the folder). A linked database file (-shm included, SQLite
// writes through it) or a hard-linked one would send writes outside the app (Codex #129): refused.
async function checkedDbEntries(instance) {
  const directory = await inside(instance.homePath, 'iw4madmin/app/Database'); // a linked Database/ is refused
  let entries;
  try { entries = (await fs.readdir(directory, { withFileTypes: true })).filter(entry => /^Database\.db(?:-wal|-shm|-journal)?$/i.test(entry.name)); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  // Other casing (Windows finds database.db as Database.db) would drop out of the backup (Codex #129): refused.
  if (entries.some(entry => !/^Database\.db(?:-wal|-shm|-journal)?$/.test(entry.name))) fail('INSTALL_ARCHIVE_INVALID');
  if (entries.some(entry => !entry.isFile())) fail('INSTALL_ARCHIVE_INVALID');
  for (const entry of entries) if ((await fs.lstat(path.join(directory, entry.name))).nlink !== 1) fail('INSTALL_ARCHIVE_INVALID');
  return entries;
}

// Copies the SQLite files of app/Database into iw4madmin/db-backups/<stamp>-<tag>/. IW4MAdmin is stopped,
// so Database.db plus its -wal file is a consistent copy (SQLite replays the WAL on the next open).
export async function backupIw4mDatabase(instance, { tag, now = () => new Date(), statfs = fs.statfs } = {}) {
  const paths = iw4mPaths(instance);
  const entries = await checkedDbEntries(instance);
  if (!entries) return null;
  const names = entries.filter(entry => DB_FILE.test(entry.name)).map(entry => entry.name).sort();
  if (!names.includes('Database.db')) return null;
  let bytes = 0;
  for (const name of names) bytes += (await fs.stat(path.join(paths.database, name))).size;
  await inside(instance.homePath, 'iw4madmin/db-backups');
  await fs.mkdir(paths.dbBackups, { recursive: true, mode: 0o700 });
  const space = await statfs(paths.dbBackups).catch(() => null);
  if (space && Number(space.bavail) * Number(space.bsize) < 2 * bytes) fail('IW4M_BACKUP_SPACE');
  // Random suffix: two backups in the same millisecond must not collide (own review #129).
  const label = `${now().toISOString().replace(/[:.]/g, '-')}-${String(tag || 'none').replace(/[^0-9A-Za-z.-]/g, '_').slice(0, 64)}-${crypto.randomBytes(3).toString('hex')}`;
  const directory = path.join(paths.dbBackups, label);
  await fs.mkdir(directory, { mode: 0o700 });
  try {
    const files = [];
    for (const name of names) {
      // Copied and hashed in chunks (Codex #129): a large database never sits in memory whole.
      const target = path.join(directory, name);
      await fs.copyFile(path.join(paths.database, name), target, fs.constants.COPYFILE_EXCL);
      await fs.chmod(target, 0o600);
      files.push({ name, bytes: (await fs.stat(target)).size, sha256: await sha256File(target) });
    }
    return { dir: `${IW4M_DB_BACKUP_DIR}/${label}`, bytes, files };
  } catch (error) { await fs.rm(directory, { recursive: true, force: true }); throw error; }
}

// Deletes backup folders no remaining point of local:<id> names (also run at service start).
export async function sweepIw4mDbBackups({ instance, store }) {
  const paths = iw4mPaths(instance);
  await inside(instance.homePath, 'iw4madmin/db-backups'); // a linked backup root would send the deletes elsewhere
  let folders;
  try { folders = await fs.readdir(paths.dbBackups); } catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  const subject = `local:${instance.id}`;
  const used = new Set();
  for (const point of await store.list(subject)) {
    if (!point.valid) return []; // unreadable now, so it may name any backup (Codex #129): delete nothing
    if (!point.parts.includes('iw4mdb')) continue;
    // An unreadable point may name any backup (a transient read error): then this sweep deletes nothing.
    try { const dir = (await store.manifest(subject, point.pointId)).refs.iw4mdb?.dir; if (dir) used.add(dir); } // manifest only: no content read
    catch { return []; }
  }
  const removed = [];
  for (const folder of folders) {
    if (used.has(`${IW4M_DB_BACKUP_DIR}/${folder}`)) continue;
    await fs.rm(path.join(paths.dbBackups, folder), { recursive: true, force: true });
    removed.push(folder);
  }
  return removed;
}

// Runs the bootstrap release once in scratch until it prints the marker, then returns the scratch
// Database folder. 2026.11.23.2 cannot create a fresh SQLite database (upstream #421).
export async function runIw4mDbBootstrap({ appDir, dotnetPath = 'dotnet', instance, settingsInput, gameLogFile, spawn = nodeSpawn, timeoutMs = 120_000, env = process.env,
  platform = process.platform, getuid = () => process.getuid?.() ?? null, geteuid = () => process.geteuid?.() ?? null }) {
  if (platform === 'linux' && (getuid() === 0 || geteuid() === 0)) fail('IW4M_ROOT_BLOCKED'); // like Iw4mRuntime.start
  const settings = renderIw4mSettings({ existing: null, netPort: instance.port, rconPassword: 'bootstrap-not-used', gameLogFile, settings: settingsInput ?? instance.iw4m }); // webfront settings of the instance; the server entry's port is replaced below
  settings.Webfront.Enabled = false; // migrations only (Codex #129): no webfront, so no port to collide with
  // Migrations run before IW4MAdmin contacts a server; after them it must not send RCON with a wrong password
  // to the instance's live game port. UDP 9 (discard) has nobody answering: the run ends unreachable, after the marker.
  settings.Servers[0].Port = 9;
  await writeJson(path.join(appDir, 'Configuration', 'IW4MAdminSettings.json'), settings);
  const child = spawn(dotnetPath, ['Lib/IW4MAdmin.dll', IW4M_CONSTANTS.noConfirmFlag], {
    cwd: appDir, shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: launchEnvironment(env) // the same environment as a normal start
  });
  let spawnFailed = false, spawnError = null;
  const done = await new Promise(resolve => {
    // One buffer per stream: a stderr chunk between two parts of the marker must not hide it.
    const buffers = { stdout: '', stderr: '' };
    const seen = () => Object.values(buffers).some(text => text.includes(IW4M_CONSTANTS.bootstrapDoneMarker));
    let grace;
    const timer = setTimeout(() => resolve(false), timeoutMs);
    const watch = stream => chunk => { buffers[stream] = (buffers[stream] + chunk).slice(-65536); if (seen()) { clearTimeout(timer); resolve(true); } };
    child.stdout?.on('data', watch('stdout')); child.stderr?.on('data', watch('stderr'));
    child.once('error', error => { spawnFailed = true; spawnError = error; clearTimeout(timer); resolve(false); });
    // close = exit plus drained pipes (the marker may still be in flight at exit); 1 s grace if close never comes.
    child.once('close', () => { clearTimeout(timer); clearTimeout(grace); resolve(seen()); });
    child.once('exit', () => { clearTimeout(timer); grace = setTimeout(() => resolve(seen()), 1000); });
  });
  if (!spawnFailed && child.exitCode === null && child.signalCode === null) { // a process that never started has no exit to wait for
    const exited = new Promise(resolve => child.once('exit', resolve));
    try { child.kill('SIGKILL'); } catch { /* already gone */ }
    let timer;
    const gone = await Promise.race([exited.then(() => true), new Promise(resolve => { timer = setTimeout(resolve, 10_000, false); })]);
    clearTimeout(timer);
    if (!gone) fail('IW4M_DB_BOOTSTRAP_FAILED'); // still writing its database: nothing is copied from it
  }
  if (spawnError?.code === 'ENOENT') fail('IW4M_DOTNET_MISSING');
  if (!done) fail('IW4M_DB_BOOTSTRAP_FAILED');
  const database = path.join(appDir, 'Database');
  if (!await exists(path.join(database, 'Database.db'))) fail('IW4M_DB_BOOTSTRAP_FAILED');
  return database;
}

// Unlinks the old name first, so a hard-linked target's other names keep their content (Codex #129).
async function replaceCopy(from, to) {
  await fs.rm(to, { force: true });
  await fs.copyFile(from, to, fs.constants.COPYFILE_EXCL);
}
async function copyDatabase(from, to) {
  await fs.mkdir(to, { recursive: true, mode: 0o700 });
  // Orphaned side files of a missing database (checked regular files) must not be replayed onto the new one (Codex #129).
  for (const entry of await fs.readdir(to, { withFileTypes: true })) {
    if (entry.isFile() && /^Database\.db(?:-wal|-shm|-journal)?$/.test(entry.name)) await fs.rm(path.join(to, entry.name), { force: true });
  }
  for (const entry of await fs.readdir(from, { withFileTypes: true })) {
    if (entry.isFile() && DB_FILE.test(entry.name)) await replaceCopy(path.join(from, entry.name), path.join(to, entry.name));
  }
}

// 73 MiB at about 110 KB/s (WSL) needs 11 minutes, so the limit allows 20.
const IW4M_DOWNLOAD_TIMEOUT_MS = 20 * 60_000;
// guard: ServerInstanceManager.guardFor bound to this manager. bootstrap: runIw4mDbBootstrap or a test double.
export async function installIw4m({ instance, release, guard, store, pointStore, actor = null, running = false, download = downloadPinned, bootstrap = runIw4mDbBootstrap, gameLogFile = null, bootstrapOptions = {}, now = () => new Date(), statfs } = {}) {
  if (running) fail('IW4M_RUNNING');
  if (!release?.tag || !release.url || !release.sha256) fail('IW4M_SETTINGS_INVALID');
  const paths = iw4mPaths(instance);
  // An existing database always counts as an install to preserve (Codex #129: a repair of a missing Lib/
  // must never bootstrap over the server's data); the bootstrap runs only where no database exists yet.
  const hasDb = await exists(path.join(paths.database, 'Database.db'));
  const fresh = !hasDb && (!instance.iw4mInstalledTag || !await exists(path.join(paths.app, 'Lib')));
  // The bootstrap release needs the instance's game log in its settings (Codex #129): checked up front.
  if (!hasDb && release.needsDbBootstrap && (typeof gameLogFile !== 'string' || !path.isAbsolute(gameLogFile))) fail('IW4M_GAME_LOG_NOT_CONFIGURED');
  await fs.mkdir(paths.root, { recursive: true, mode: 0o700 });
  await inside(instance.homePath, 'iw4madmin/app'); // a linked iw4madmin/ or app/ would send every write outside the home
  if (!hasDb) await checkedDbEntries(instance); // leftover side files are checked even when no backup runs
  // Work folders of an install cut short by a crash; installs of one instance never overlap (instance lock).
  for (const entry of await fs.readdir(paths.root, { withFileTypes: true })) if (entry.isDirectory() && entry.name.startsWith('.work-')) await fs.rm(path.join(paths.root, entry.name), { recursive: true, force: true });
  const work = await fs.mkdtemp(path.join(paths.root, '.work-'));
  let backup = null, pointCreated = false;
  try {
    const zip = await download({ url: release.url, sha256: release.sha256, directory: work, timeoutMs: IW4M_DOWNLOAD_TIMEOUT_MS });
    let bootstrapDb = null;
    if (!hasDb && release.needsDbBootstrap) {
      const scratchZip = await download({ url: IW4M_DB_BOOTSTRAP_RELEASE.url, sha256: IW4M_DB_BOOTSTRAP_RELEASE.sha256, directory: work, timeoutMs: IW4M_DOWNLOAD_TIMEOUT_MS });
      const staged = await stageArchive(scratchZip);
      try {
        const scratchApp = path.join(work, 'bootstrap');
        await fs.cp(staged.directory, scratchApp, { recursive: true });
        bootstrapDb = await bootstrap({ appDir: scratchApp, instance, gameLogFile, ...bootstrapOptions });
      } finally { await staged.cleanup(); }
    }
    if (hasDb) backup = await backupIw4mDatabase(instance, { tag: instance.iw4mInstalledTag, now, ...(statfs ? { statfs } : {}) });
    const previous = await readManifest(paths.manifest); // before the capture, so a damaged one is IW4M_MANIFEST_INVALID
    const staged = await stageArchive(zip);
    try {
      // Every name and the file count must fit the restore-point rules, or the next capture would refuse the manifest.
      const files = staged.entries.filter(entry => !entry.directory);
      if (files.length > IW4M_MAX_FILES || !files.every(entry => iw4mReleaseNameAllowed(entry.name))) fail('INSTALL_ARCHIVE_INVALID');
      const result = await guard(instance.id, 'iw4m.change', {
        actor, refs: backup ? { iw4mdb: backup } : {},
        change: async () => {
          pointCreated = true;
          const names = staged.entries.filter(entry => !entry.directory).map(entry => entry.name);
          // Manifest first (own review #129): a rollback of this change then sees the new release's Configuration
          // files as present and moves them aside; the rollback writes the old manifest back.
          await writeJson(paths.manifest, { tag: release.tag, files: names });
          await fs.mkdir(paths.app, { recursive: true, mode: 0o700 });
          for (const name of names) {
            if (!fresh && PROTECTED(name)) continue;
            // A bundled plugin the operator switched off stays off: the new version replaces the switched-off copy.
            const off = /^Plugins\/[^/]+$/.test(name) && await exists(path.join(paths.app, 'Plugins', 'disabled', name.slice(8)));
            const target = await inside(paths.app, off ? `Plugins/disabled/${name.slice(8)}` : name);
            await fs.mkdir(path.dirname(target), { recursive: true });
            await replaceCopy(path.join(staged.directory, ...name.split('/')), target);
          }
          const current = new Set(names);
          for (const name of previous) if (!current.has(name) && !PROTECTED(name)) await fs.rm(await inside(paths.app, name), { force: true });
          if (bootstrapDb) await copyDatabase(bootstrapDb, path.dirname(await inside(paths.app, 'Database/Database.db')));
          await store.setIw4mInstalledTag(instance.id, release.tag);
          return { tag: release.tag };
        }
      });
      if (pointStore) await sweepIw4mDbBackups({ instance, store: pointStore }).catch(() => {});
      // No restore points (guard fallback): nothing names the backup, so it is removed again.
      else if (backup && !result?.restorePointId) await fs.rm(path.join(instance.homePath, ...backup.dir.split('/')), { recursive: true, force: true }).catch(() => {});
      return { tag: release.tag, pointId: result?.restorePointId ?? null };
    } finally { await staged.cleanup(); }
  } catch (error) {
    // No point names the backup when the capture failed, nothing ran, or there is no point store: remove the fresh copy.
    if (backup && (!pointCreated || !pointStore) && !error.restorePointId) await fs.rm(path.join(instance.homePath, ...backup.dir.split('/')), { recursive: true, force: true }).catch(() => {});
    throw error;
  } finally { await fs.rm(work, { recursive: true, force: true }).catch(() => {}); }
}

// Manual rollback to an iw4m.change point: program files, installed tag and, when the point names one,
// the database backup taken before that change. A missing backup fails before anything changes.
// The rollback itself runs through guard like an install (Codex #129): today's files and database are captured
// first, so a failure half way puts them back (or marks recovery) instead of leaving a mixed release.
export async function rollbackIw4m({ instance, pointId, store, pointStore, guard, actor = null, running = false, now = () => new Date(), statfs }) {
  if (running) fail('IW4M_RUNNING');
  if (!pointStore) fail('RESTORE_POINT_INVALID'); // a rollback needs the points
  const point = await pointStore.read(`local:${instance.id}`, pointId);
  if (point.manifest.action !== 'iw4m.change') fail('RESTORE_POINT_INVALID');
  if (point.manifest.refs.iw4mdb) await checkIw4mDbBackup(instance.homePath, point.manifest.refs.iw4mdb);
  const subject = `local:${instance.id}`;
  const recovery = await pointStore.recovery(subject);
  if (recovery) {
    // A failed IW4MAdmin change whose own rollback failed: guard refuses everything now, so the marked point is
    // restored directly (it is the state before that change) and the mark lifted. Any other point waits.
    if (recovery.pointId !== pointId) fail('RECOVERY_REQUIRED');
    const restored = await restoreInstanceParts(store.get(instance.id), point, ['record', 'iw4mfiles', 'iw4mdb'], { store, now, recordFields: ['iw4mInstalledTag'] });
    await pointStore.clearRecovery(subject);
    return { ...restored, restorePointId: null };
  }
  const backup = await backupIw4mDatabase(instance, { tag: instance.iw4mInstalledTag, now, ...(statfs ? { statfs } : {}) });
  let pointCreated = false, result;
  try {
    result = await guard(instance.id, 'iw4m.change', {
      actor, refs: backup ? { iw4mdb: backup } : {}, keep: [pointId],
      change: async () => { pointCreated = true; return restoreInstanceParts(store.get(instance.id), point, ['record', 'iw4mfiles', 'iw4mdb'], { store, now, recordFields: ['iw4mInstalledTag'] }); }
    });
  } catch (error) {
    if (backup && !pointCreated && !error.restorePointId) await fs.rm(path.join(instance.homePath, ...backup.dir.split('/')), { recursive: true, force: true }).catch(() => {});
    throw error;
  }
  if (backup && !result?.restorePointId) await fs.rm(path.join(instance.homePath, ...backup.dir.split('/')), { recursive: true, force: true }).catch(() => {});
  else await sweepIw4mDbBackups({ instance, store: pointStore }).catch(() => {});
  // Back to "not installed": the settings file written at start holds the RCON password and is no longer needed.
  if (!store.get(instance.id).iw4mInstalledTag) await fs.rm(iw4mPaths(instance).settings, { force: true }).catch(() => {});
  return result;
}
