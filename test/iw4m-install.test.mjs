import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import AdmZip from 'adm-zip';
import { ServerInstanceStore } from '../lib/server-instance-store.mjs';
import { ServerInstanceManager } from '../lib/server-instance-manager.mjs';
import { RestorePointStore } from '../lib/restore-points.mjs';
import { pointBringsCode, restoreInstanceParts, collectInstanceParts } from '../lib/instance-restore-points.mjs';
import { installIw4m, rollbackIw4m, runIw4mDbBootstrap, sweepIw4mDbBackups, backupIw4mDatabase } from '../lib/iw4m-install.mjs';
import { IW4M_DB_BOOTSTRAP_RELEASE, IW4M_CONSTANTS } from '../lib/iw4m-release.mjs';

const release = (tag, needsDbBootstrap = false) => ({ tag, url: `https://github.com/RaidMax/IW4M-Admin/releases/download/${tag}/IW4MAdmin-${tag}.zip`, sha256: 'a'.repeat(64), needsDbBootstrap });

async function fixture(t, { maxBytes, maxAutomatic } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cod4x-iw4m-install-'));
  t.after(() => fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const basePath = path.join(root, 'game'), executablePath = path.join(root, 'core', 'cod4x18_dedrun');
  await fs.mkdir(path.join(basePath, 'main'), { recursive: true });
  await fs.mkdir(path.join(basePath, 'zone'), { recursive: true });
  await fs.mkdir(path.dirname(executablePath));
  await fs.writeFile(path.join(basePath, 'main', 'pak0.iwd'), 'fixture');
  await fs.writeFile(path.join(basePath, 'zone', 'common.ff'), 'fixture');
  await fs.writeFile(executablePath, 'core');
  const store = new ServerInstanceStore({ root: path.join(root, 'servers'), registryFile: path.join(root, 'instances.json'), checkPort: async () => {} });
  await store.load();
  await store.create({ id: 'alpha', name: 'Alpha', platform: 'linux', serverCore: { executablePath, version: '21.3' }, basePath, port: 28960 });
  const points = new RestorePointStore({ root: path.join(root, 'points'), ...(maxBytes ? { maxBytes } : {}), ...(maxAutomatic ? { maxAutomatic } : {}) });
  const runtime = { busy: false, state: { status: 'STOPPED' }, async loadRuntimeState() {}, async reconcileRuntimeState() {}, async persistRuntimeState() {} };
  const manager = new ServerInstanceManager({ store, runtimeFactory: () => runtime, restorePoints: points });
  const guard = (id, action, options) => manager.guardFor(id, action, options);
  const zips = new Map();
  const downloads = [];
  // Fake downloadPinned: writes the registered zip for the url into the work directory.
  const download = async ({ url, directory }) => {
    downloads.push(url);
    if (!zips.has(url)) throw Object.assign(new Error('IW4M_DOWNLOAD_FAILED'), { code: 'IW4M_DOWNLOAD_FAILED' });
    const file = path.join(directory, path.basename(new URL(url).pathname));
    await fs.writeFile(file, zips.get(url));
    return file;
  };
  const zip = (url, files) => {
    const archive = new AdmZip();
    for (const [name, content] of Object.entries(files)) archive.addFile(name, Buffer.from(content));
    zips.set(url, archive.toBuffer());
  };
  const instance = () => store.get('alpha');
  const app = (...parts) => path.join(instance().homePath, 'iw4madmin', 'app', ...parts);
  const install = (rel, extra = {}) => installIw4m({ instance: instance(), release: rel, guard, store, pointStore: points, download, gameLogFile: path.join(root, 'game', 'main', 'games_mp.log'), bootstrap: async () => { throw new Error('bootstrap not expected'); }, ...extra });
  return { root, store, points, manager, guard, zip, download, downloads, instance, app, install };
}
const base = { 'Lib/IW4MAdmin.dll': 'dll-1', 'Lib/Old.dll': 'old', 'Configuration/DefaultSettings.json': '{}', 'Plugins/ScriptPlugins/a.js': 'a' };
async function installed(t, options) {
  const context = await fixture(t, options);
  context.zip(release('v1').url, base);
  await context.install(release('v1'));
  await fs.mkdir(context.app('Database'), { recursive: true });
  await fs.writeFile(context.app('Database', 'Database.db'), 'db-v1');
  await fs.mkdir(context.app('Log'), { recursive: true });
  await fs.writeFile(context.app('Log', 'x.log'), 'log');
  await fs.writeFile(context.app('Configuration', 'IW4MAdminSettings.json'), '{"mine":true}');
  await fs.writeFile(context.app('Plugins', 'MyPlugin.dll'), 'admin');
  return context;
}
const read = file => fs.readFile(file, 'utf8');
const exists = file => fs.lstat(file).then(() => true, () => false);

test('fresh install extracts into app, records the tag and makes an iw4m.change point without a database ref', async t => {
  const { zip, install, app, store, points } = await fixture(t);
  zip(release('v1').url, base);
  const result = await install(release('v1'));
  assert.equal(await read(app('Lib', 'IW4MAdmin.dll')), 'dll-1');
  assert.equal(store.get('alpha').iw4mInstalledTag, 'v1');
  const list = await points.list('local:alpha');
  assert.equal(list.length, 1);
  assert.equal(list[0].action, 'iw4m.change');
  assert.equal(list[0].pointId, result.pointId);
  assert.deepEqual(list[0].parts, ['iw4mdb', 'iw4mfiles', 'record']);
  assert.equal((await points.read('local:alpha', result.pointId)).manifest.refs.iw4mdb, undefined);
  assert.deepEqual(await points.list('default-runtime'), []);
  const manifest = JSON.parse(await read(path.join(store.get('alpha').homePath, 'iw4madmin', 'release-manifest.json')));
  assert.equal(manifest.tag, 'v1');
  assert.ok(manifest.files.includes('Lib/IW4MAdmin.dll'));
});

test('fresh install with needsDbBootstrap runs the bootstrap release and copies its database; rollback moves it aside', async t => {
  const { guard, zip, install, app, downloads, instance, store, points } = await fixture(t);
  zip(release('v1', true).url, base);
  zip(IW4M_DB_BOOTSTRAP_RELEASE.url, { 'Lib/IW4MAdmin.dll': 'bootstrap' });
  let ran = null;
  const result = await install(release('v1', true), {
    bootstrap: async ({ appDir, gameLogFile }) => {
      assert.match(gameLogFile, /games_mp\.log$/);
      ran = await read(path.join(appDir, 'Lib', 'IW4MAdmin.dll'));
      await fs.mkdir(path.join(appDir, 'Database'), { recursive: true });
      await fs.writeFile(path.join(appDir, 'Database', 'Database.db'), 'migrated');
      return path.join(appDir, 'Database');
    }
  });
  assert.equal(ran, 'bootstrap');
  assert.deepEqual(downloads, [release('v1', true).url, IW4M_DB_BOOTSTRAP_RELEASE.url]);
  assert.equal(await read(app('Database', 'Database.db')), 'migrated');
  assert.equal(await read(app('Lib', 'IW4MAdmin.dll')), 'dll-1');
  // Rolling back the first install leaves no database, so the next install bootstraps again.
  // A settings file written by a start (it holds the RCON password) is gone after the rollback to "not installed".
  await fs.mkdir(app('Configuration'), { recursive: true });
  await fs.writeFile(app('Configuration', 'IW4MAdminSettings.json'), '{"rcon":"secret"}');
  await rollbackIw4m({ instance: instance(), pointId: result.pointId, store, pointStore: points, guard });
  assert.equal(await exists(app('Configuration', 'IW4MAdminSettings.json')), false);
  assert.equal(await exists(app('Database', 'Database.db')), false);
  assert.equal(await exists(app('Lib', 'IW4MAdmin.dll')), false);
  assert.equal(store.get('alpha').iw4mInstalledTag, null);
});

test('bootstrap failure leaves app untouched and removes the scratch folder', async t => {
  const { zip, install, instance, store } = await fixture(t);
  zip(release('v1', true).url, base);
  zip(IW4M_DB_BOOTSTRAP_RELEASE.url, { 'Lib/IW4MAdmin.dll': 'bootstrap' });
  await assert.rejects(install(release('v1', true), { bootstrap: async () => { throw Object.assign(new Error('x'), { code: 'IW4M_DB_BOOTSTRAP_FAILED' }); } }), { code: 'IW4M_DB_BOOTSTRAP_FAILED' });
  const root = path.join(instance().homePath, 'iw4madmin');
  assert.deepEqual((await fs.readdir(root)).filter(name => name !== 'db-backups'), []);
  assert.equal(store.get('alpha').iw4mInstalledTag, null);
});

test('a bootstrap download with the wrong hash fails with IW4M_INTEGRITY_FAILED before app exists', async t => {
  const { zip, install, app, download } = await fixture(t);
  zip(release('v1', true).url, base);
  const checked = async options => {
    if (options.url === IW4M_DB_BOOTSTRAP_RELEASE.url) {
      assert.equal(options.sha256, IW4M_DB_BOOTSTRAP_RELEASE.sha256);
      assert.ok(options.timeoutMs >= 15 * 60_000); // slow lines (about 110 KB/s) need the long limit
      throw Object.assign(new Error('IW4M_INTEGRITY_FAILED'), { code: 'IW4M_INTEGRITY_FAILED' });
    }
    return download(options);
  };
  await assert.rejects(install(release('v1', true), { download: checked }), { code: 'IW4M_INTEGRITY_FAILED' });
  assert.equal(await exists(app()), false);
});

test('runIw4mDbBootstrap waits for the marker, stops the child and returns the scratch database', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cod4x-iw4m-boot-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const killed = [];
  const spawn = (command, args, options) => {
    assert.deepEqual(args, ['Lib/IW4MAdmin.dll', IW4M_CONSTANTS.noConfirmFlag]);
    assert.equal(options.shell, false);
    assert.equal(options.stdio[0], 'ignore');
    const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), exitCode: null, signalCode: null });
    child.kill = signal => { killed.push(signal); child.signalCode = signal; setImmediate(() => child.emit('exit', null, signal)); };
    setImmediate(async () => {
      await fs.mkdir(path.join(dir, 'Database'), { recursive: true });
      await fs.writeFile(path.join(dir, 'Database', 'Database.db'), 'migrated');
      child.stdout.write('Starting...\nMigrations are ');
      child.stdout.write('complete!\n');
    });
    return child;
  };
  const database = await runIw4mDbBootstrap({ appDir: dir, instance: { port: 28960 }, gameLogFile: path.join(dir, 'games_mp.log'), spawn });
  assert.equal(database, path.join(dir, 'Database'));
  assert.deepEqual(killed, ['SIGKILL']);
  const settings = JSON.parse(await read(path.join(dir, 'Configuration', 'IW4MAdminSettings.json')));
  assert.equal(settings.Servers[0].Port, 9); // never the live game port
});

test('runIw4mDbBootstrap without the marker in time is IW4M_DB_BOOTSTRAP_FAILED', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cod4x-iw4m-boot-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const spawn = () => {
    const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), exitCode: null, signalCode: null });
    child.kill = signal => { child.signalCode = signal; setImmediate(() => child.emit('exit', null, signal)); };
    setImmediate(() => child.stdout.write('Applying migration...\n'));
    return child;
  };
  await assert.rejects(runIw4mDbBootstrap({ appDir: dir, instance: { port: 28960 }, gameLogFile: path.join(dir, 'g.log'), spawn, timeoutMs: 50 }), { code: 'IW4M_DB_BOOTSTRAP_FAILED' });
});

test('runIw4mDbBootstrap: a failed spawn fails at once, and the run gets the normal launch environment', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cod4x-iw4m-boot-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  let env = null;
  const spawn = (file, args, options) => {
    env = options.env;
    const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), exitCode: null, signalCode: null, kill: () => {} });
    setImmediate(() => child.emit('error', Object.assign(new Error('ENOENT'), { code: 'ENOENT' })));
    return child;
  };
  const started = Date.now();
  await assert.rejects(runIw4mDbBootstrap({ appDir: dir, instance: { port: 28960 }, gameLogFile: path.join(dir, 'g.log'), spawn, env: { PATH: '/bin', TEMP: 'C:\\Temp', SECRET: 'x' } }), { code: 'IW4M_DOTNET_MISSING' });
  assert.ok(Date.now() - started < 5_000);
  assert.equal(env.TEMP, 'C:\\Temp');
  assert.equal(env.SECRET, undefined);
});

test('runIw4mDbBootstrap: dotnet missing is IW4M_DOTNET_MISSING; a child that never exits is never copied from', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cod4x-iw4m-boot-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const missing = () => {
    const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), exitCode: null, signalCode: null, kill: () => {} });
    setImmediate(() => child.emit('error', Object.assign(new Error('ENOENT'), { code: 'ENOENT' })));
    return child;
  };
  await assert.rejects(runIw4mDbBootstrap({ appDir: dir, instance: { port: 28960 }, gameLogFile: path.join(dir, 'g.log'), spawn: missing }), { code: 'IW4M_DOTNET_MISSING' });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const stuck = () => {
    const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), exitCode: null, signalCode: null, kill: () => {} });
    setImmediate(async () => {
      await fs.mkdir(path.join(dir, 'Database'), { recursive: true });
      await fs.writeFile(path.join(dir, 'Database', 'Database.db'), 'half');
      child.stdout.write('Migrations are complete!\n');
      setImmediate(() => t.mock.timers.tick(10_000));
    });
    return child;
  };
  await assert.rejects(runIw4mDbBootstrap({ appDir: dir, instance: { port: 28960 }, gameLogFile: path.join(dir, 'g.log'), spawn: stuck }), { code: 'IW4M_DB_BOOTSTRAP_FAILED' });
});

test('runIw4mDbBootstrap finds the marker even when a stderr chunk falls inside it', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cod4x-iw4m-boot-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const spawn = () => {
    const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), exitCode: null, signalCode: null });
    child.kill = signal => { child.signalCode = signal; setImmediate(() => child.emit('exit', null, signal)); };
    setImmediate(async () => {
      await fs.mkdir(path.join(dir, 'Database'), { recursive: true });
      await fs.writeFile(path.join(dir, 'Database', 'Database.db'), 'migrated');
      child.stdout.write('Migrations are com');
      await new Promise(resolve => setImmediate(resolve));
      child.stderr.write('warn\n');
      await new Promise(resolve => setImmediate(resolve));
      child.stdout.write('plete!\n');
    });
    return child;
  };
  assert.equal(await runIw4mDbBootstrap({ appDir: dir, instance: { port: 28960 }, gameLogFile: path.join(dir, 'g.log'), spawn, timeoutMs: 2000 }), path.join(dir, 'Database'));
});

test('update keeps settings, database, logs and admin plugins, removes dropped files; rollback brings them back', async t => {
  const { guard, zip, install, app, store, points, instance, downloads } = await installed(t);
  zip(release('v2').url, { 'Lib/IW4MAdmin.dll': 'dll-2', 'Configuration/DefaultSettings.json': '{"v":2}', 'Configuration/IW4MAdminSettings.json': '{"shipped":true}', 'Plugins/ScriptPlugins/a.js': 'a2' });
  downloads.length = 0;
  const result = await install(release('v2'), { bootstrap: async () => { throw new Error('never on update'); } });
  assert.deepEqual(downloads, [release('v2').url]);
  assert.equal(await read(app('Lib', 'IW4MAdmin.dll')), 'dll-2');
  assert.equal(await exists(app('Lib', 'Old.dll')), false);
  assert.equal(await read(app('Database', 'Database.db')), 'db-v1');
  assert.equal(await read(app('Log', 'x.log')), 'log');
  assert.equal(await read(app('Configuration', 'IW4MAdminSettings.json')), '{"mine":true}');
  assert.equal(await read(app('Plugins', 'MyPlugin.dll')), 'admin');
  assert.equal(store.get('alpha').iw4mInstalledTag, 'v2');
  const point = await points.read('local:alpha', result.pointId);
  assert.deepEqual(point.manifest.parts, ['iw4mdb', 'iw4mfiles', 'record']);
  assert.match(point.manifest.refs.iw4mdb.dir, /^iw4madmin\/db-backups\/.+-v1-[0-9a-f]{6}$/);
  assert.equal(point.manifest.files.some(entry => entry.name.includes('/Database/') || entry.name.endsWith('IW4MAdminSettings.json')), false);
  assert.equal(pointBringsCode(point.manifest, ['iw4mfiles']), true);

  await fs.writeFile(app('Database', 'Database.db'), 'db-after-update');
  await fs.writeFile(app('Database', 'Database.db-wal'), 'wal-after-update');
  await rollbackIw4m({ instance: instance(), pointId: result.pointId, store, pointStore: points, guard });
  assert.equal(await read(app('Lib', 'IW4MAdmin.dll')), 'dll-1');
  assert.equal(await read(app('Lib', 'Old.dll')), 'old');
  assert.equal(await read(app('Database', 'Database.db')), 'db-v1');
  assert.equal(await exists(app('Database', 'Database.db-wal')), false);
  assert.equal(await read(app('Log', 'x.log')), 'log');
  assert.equal(await read(app('Configuration', 'IW4MAdminSettings.json')), '{"mine":true}');
  assert.equal(store.get('alpha').iw4mInstalledTag, 'v1');
});

test('a big database never goes into the point; three updates keep three backups and the oldest rollback wins', async t => {
  const { guard, zip, install, app, store, points, instance } = await installed(t, { maxBytes: 1024 ** 2 });
  const results = [];
  for (const [index, tag] of ['v2', 'v3', 'v4'].entries()) {
    await fs.writeFile(app('Database', 'Database.db'), Buffer.alloc(2 * 1024 ** 2, index + 1));
    zip(release(tag).url, { 'Lib/IW4MAdmin.dll': `dll-${tag}` });
    results.push(await install(release(tag), { now: () => new Date(Date.UTC(2026, 11, 9, 10, index)) }));
  }
  assert.equal((await fs.readdir(path.join(instance().homePath, 'iw4madmin', 'db-backups'))).length, 3);
  await rollbackIw4m({ instance: instance(), pointId: results[0].pointId, store, pointStore: points, guard });
  assert.deepEqual(await fs.readFile(app('Database', 'Database.db')), Buffer.alloc(2 * 1024 ** 2, 1));
  assert.equal(await read(app('Lib', 'IW4MAdmin.dll')), 'dll-1');
});

test('a rollback to the oldest point keeps that point and its backup (prune spares the target)', async t => {
  const { guard, zip, install, app, store, points, instance } = await installed(t, { maxAutomatic: 2 });
  const results = [];
  for (const [index, tag] of ['v2', 'v3'].entries()) {
    await fs.writeFile(app('Database', 'Database.db'), `db-${index}`);
    zip(release(tag).url, { 'Lib/IW4MAdmin.dll': `dll-${tag}` });
    results.push(await install(release(tag), { now: () => new Date(Date.UTC(2026, 11, 9, 12, index)) }));
  }
  const target = results[0].pointId;
  const dir = (await points.read('local:alpha', target)).manifest.refs.iw4mdb.dir;
  await rollbackIw4m({ instance: instance(), pointId: target, store, pointStore: points, guard, now: () => new Date(Date.UTC(2026, 11, 9, 12, 5)) });
  assert.ok((await points.list('local:alpha')).some(point => point.pointId === target));
  assert.equal(await exists(path.join(instance().homePath, ...dir.split('/'))), true);
});

test('an admin file with an unusual name neither blocks an update nor is touched by it', async t => {
  const { zip, install, app } = await installed(t);
  await fs.writeFile(app('Plugins', 'My-Plugin!.js'), 'mine');
  zip(release('v2').url, { 'Lib/IW4MAdmin.dll': 'dll-v2' });
  await install(release('v2'));
  assert.equal(await read(app('Plugins', 'My-Plugin!.js')), 'mine');
});

test('an archive name outside the restore-point rule is refused before anything changes', async t => {
  const { zip, install, app } = await installed(t);
  zip(release('v2').url, { 'Lib/IW4MAdmin.dll': 'dll-v2', 'wwwroot/.well-known/x': 'x' });
  await assert.rejects(install(release('v2')), { code: 'INSTALL_ARCHIVE_INVALID' });
  assert.equal(await read(app('Lib', 'IW4MAdmin.dll')), 'dll-1');
});

test('an update removes work folders left by an interrupted install', async t => {
  const { zip, install, instance } = await installed(t);
  const stale = path.join(instance().homePath, 'iw4madmin', '.work-stale');
  await fs.mkdir(stale); await fs.writeFile(path.join(stale, 'release.zip'), 'x');
  zip(release('v2').url, { 'Lib/IW4MAdmin.dll': 'dll-v2' });
  await install(release('v2'));
  assert.equal(await exists(stale), false);
});

test('a failed IW4MAdmin change in recovery: only the IW4MAdmin rollback of the marked point restores it', async t => {
  const { zip, install, app, store, manager, points, guard, instance } = await installed(t);
  zip(release('v2').url, { 'Lib/IW4MAdmin.dll': 'dll-v2' });
  const { pointId } = await install(release('v2'));
  await points.markRecovery('local:alpha', pointId);
  await assert.rejects(manager.restoreRestorePoint('alpha', pointId, {}, { canCode: true }), { code: 'IW4M_ROLLBACK_REQUIRED' });
  const other = await points.capture('local:alpha', { action: 'manual', manual: true });
  await assert.rejects(manager.restoreRestorePoint('alpha', other.pointId, {}, { canCode: true }), { code: 'IW4M_ROLLBACK_REQUIRED' });
  await rollbackIw4m({ instance: instance(), pointId, store, pointStore: points, guard });
  assert.equal(await read(app('Lib', 'IW4MAdmin.dll')), 'dll-1');
  assert.equal(store.get('alpha').iw4mInstalledTag, 'v1');
  assert.equal(await points.recovery('local:alpha'), null);
});

test('an archive with more files than a restore point holds is refused before anything changes', async t => {
  const { zip, install, app } = await installed(t);
  const files = { 'Lib/IW4MAdmin.dll': 'dll-v2' };
  for (let index = 0; index < 2048; index++) files[`wwwroot/f${index}.js`] = 'x';
  zip(release('v2').url, files);
  await assert.rejects(install(release('v2')), { code: 'INSTALL_ARCHIVE_INVALID' });
  assert.equal(await read(app('Lib', 'IW4MAdmin.dll')), 'dll-1');
});

test('a manifest the capture would refuse is IW4M_MANIFEST_INVALID before anything changes', async t => {
  const { zip, install, instance } = await installed(t);
  await fs.writeFile(path.join(instance().homePath, 'iw4madmin', 'release-manifest.json'), JSON.stringify({ files: ['Lib/IW4MAdmin.dll'] }));
  zip(release('v2').url, { 'Lib/IW4MAdmin.dll': 'dll-v2' });
  await assert.rejects(install(release('v2')), { code: 'IW4M_MANIFEST_INVALID' });
});

test('a linked app/Database is refused before the rollback writes anything', async t => {
  const { zip, install, app, store, points, instance, root } = await installed(t);
  zip(release('v2').url, { 'Lib/IW4MAdmin.dll': 'dll-v2' });
  const first = await install(release('v2'));
  const outside = path.join(root, 'outside-db');
  await fs.mkdir(outside);
  await fs.rm(app('Database'), { recursive: true, force: true });
  await fs.symlink(outside, app('Database'), 'dir');
  const point = await points.read('local:alpha', first.pointId);
  await assert.rejects(restoreInstanceParts(instance(), point, ['record', 'iw4mfiles', 'iw4mdb'], { store, recordFields: ['iw4mInstalledTag'] }), error => error.code === 'RESTORE_POINT_INVALID' && error.beforeWrite === true);
  assert.equal(await read(app('Lib', 'IW4MAdmin.dll')), 'dll-v2');
});

test('two database backups in the same millisecond get separate folders', async t => {
  const { instance, app } = await installed(t);
  await fs.writeFile(app('Database', 'Database.db'), 'db');
  const now = () => new Date(Date.UTC(2026, 11, 10, 12));
  const a = await backupIw4mDatabase(instance(), { tag: 'v1', now });
  const b = await backupIw4mDatabase(instance(), { tag: 'v1', now });
  assert.notEqual(a.dir, b.dir);
});

test('an unreadable recovery point refuses the generic restore while IW4MAdmin is installed', async t => {
  const { manager, points } = await installed(t);
  const other = await points.capture('local:alpha', { action: 'manual', manual: true });
  await points.markRecovery('local:alpha', '20260101T000000Z-00000000');
  await assert.rejects(manager.restoreRestorePoint('alpha', other.pointId, {}, { canCode: true }), { code: 'IW4M_ROLLBACK_REQUIRED' });
});

test('the database bootstrap is refused as root on Linux, like a normal start', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cod4x-iw4m-boot-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  let spawned = false;
  await assert.rejects(runIw4mDbBootstrap({ appDir: dir, instance: { port: 28960 }, gameLogFile: path.join(dir, 'g.log'), spawn: () => { spawned = true; }, platform: 'linux', getuid: () => 1000, geteuid: () => 0 }), { code: 'IW4M_ROOT_BLOCKED' });
  assert.equal(spawned, false);
});

test('runtime files under Configuration stay out of points and survive a rollback', async t => {
  const { zip, install, app, store, points, guard, instance } = await installed(t);
  zip(release('v2').url, { ...base, 'Lib/IW4MAdmin.dll': 'dll-v2' });
  const { pointId } = await install(release('v2'));
  await fs.writeFile(app('Configuration', 'SomePluginSettings.json'), '{"token":"t"}');
  await rollbackIw4m({ instance: instance(), pointId, store, pointStore: points, guard });
  assert.equal(await read(app('Configuration', 'SomePluginSettings.json')), '{"token":"t"}');
  for (const point of await points.list('local:alpha')) {
    const names = (await points.manifest('local:alpha', point.pointId)).files.map(entry => entry.name);
    assert.equal(names.some(name => name.endsWith('SomePluginSettings.json')), false);
  }
});

test('the sweep reads only point manifests, never their files', async t => {
  const { zip, install, points, instance } = await installed(t);
  zip(release('v2').url, { 'Lib/IW4MAdmin.dll': 'dll-v2' });
  await install(release('v2'));
  const backups = path.join(instance().homePath, 'iw4madmin', 'db-backups');
  await fs.mkdir(backups, { recursive: true });
  await fs.mkdir(path.join(backups, 'orphan-x'));
  points.read = async () => { throw new Error('full read not expected'); };
  assert.deepEqual(await sweepIw4mDbBackups({ instance: instance(), store: points }), ['orphan-x']);
});

test('a failed update moves the new release\'s Configuration files aside again', async t => {
  const { zip, install, app, store } = await installed(t);
  zip(release('v2').url, { ...base, 'Lib/IW4MAdmin.dll': 'dll-v2', 'Configuration/NewPluginDefaults.json': '{}' });
  const original = store.setIw4mInstalledTag.bind(store);
  store.setIw4mInstalledTag = async () => { throw Object.assign(new Error('boom'), { code: 'STORE_FAILED' }); };
  await assert.rejects(install(release('v2')), error => error.rolledBack === true);
  store.setIw4mInstalledTag = original;
  assert.equal(await exists(app('Configuration', 'NewPluginDefaults.json')), false);
  assert.equal(await read(app('Lib', 'IW4MAdmin.dll')), 'dll-1');
});

test('a rollback refuses a database backup reached through a linked db-backups folder', async t => {
  const { zip, install, app, store, points, instance, root } = await installed(t);
  await fs.writeFile(app('Database', 'Database.db'), 'db-1');
  zip(release('v2').url, { 'Lib/IW4MAdmin.dll': 'dll-v2' });
  const { pointId } = await install(release('v2'));
  const backups = path.join(instance().homePath, 'iw4madmin', 'db-backups');
  const moved = path.join(root, 'moved-backups');
  await fs.rename(backups, moved);
  await fs.symlink(moved, backups, 'dir');
  // Directly through the restore (the rollback's own backup step refuses the link earlier).
  await assert.rejects(restoreInstanceParts(instance(), await points.read('local:alpha', pointId), ['record', 'iw4mfiles', 'iw4mdb'], { store, recordFields: ['iw4mInstalledTag'] }), error => error.code === 'RESTORE_POINT_INVALID' && error.beforeWrite === true);
  assert.equal(await read(app('Lib', 'IW4MAdmin.dll')), 'dll-v2');
});

test('the sweep deletes exactly the backup of a pruned point', async t => {
  const { zip, install, points, instance } = await installed(t, { maxAutomatic: 2 });
  const dirs = [];
  for (const [index, tag] of ['v2', 'v3', 'v4'].entries()) {
    zip(release(tag).url, { 'Lib/IW4MAdmin.dll': `dll-${tag}` });
    const { pointId } = await install(release(tag), { now: () => new Date(Date.UTC(2026, 11, 9, 11, index)) });
    dirs.push((await points.read('local:alpha', pointId)).manifest.refs.iw4mdb?.dir);
  }
  const backups = path.join(instance().homePath, 'iw4madmin', 'db-backups');
  const left = (await fs.readdir(backups)).map(name => `iw4madmin/db-backups/${name}`).sort();
  const alive = [];
  for (const point of await points.list('local:alpha')) {
    const dir = (await points.read('local:alpha', point.pointId)).manifest.refs.iw4mdb?.dir;
    if (dir) alive.push(dir);
  }
  assert.deepEqual(left, alive.sort());
  assert.ok(left.length < 3);
  assert.ok(left.includes(dirs[2]));
  assert.deepEqual(await sweepIw4mDbBackups({ instance: instance(), store: points }), []);
});

test('a backup deleted by hand makes the rollback fail with IW4M_DB_BACKUP_MISSING and leaves app unchanged', async t => {
  const { guard, zip, install, app, store, points, instance } = await installed(t);
  zip(release('v2').url, { 'Lib/IW4MAdmin.dll': 'dll-2' });
  const { pointId } = await install(release('v2'));
  const dir = (await points.read('local:alpha', pointId)).manifest.refs.iw4mdb.dir;
  await fs.rm(path.join(instance().homePath, ...dir.split('/')), { recursive: true });
  await assert.rejects(rollbackIw4m({ instance: instance(), pointId, store, pointStore: points, guard }), { code: 'IW4M_DB_BACKUP_MISSING' });
  assert.equal(await read(app('Lib', 'IW4MAdmin.dll')), 'dll-2');
  assert.equal(store.get('alpha').iw4mInstalledTag, 'v2');
});

test('a capture failure deletes the fresh database backup', async t => {
  const { zip, install, instance, app } = await installed(t, { maxBytes: 64 });
  await fs.writeFile(app('Lib', 'Big.dll'), Buffer.alloc(4096, 7));
  zip(release('v2').url, { 'Lib/IW4MAdmin.dll': 'dll-2' });
  await assert.rejects(install(release('v2')), error => ['RESTORE_POINT_TOO_LARGE', 'RESTORE_POINT_FAILED'].includes(error.code));
  assert.deepEqual(await fs.readdir(path.join(instance().homePath, 'iw4madmin', 'db-backups')), []);
  assert.equal(await read(app('Lib', 'IW4MAdmin.dll')), 'dll-1');
});

test('less free space than twice the database is IW4M_BACKUP_SPACE before anything changes', async t => {
  const { zip, install, app, store } = await installed(t);
  zip(release('v2').url, { 'Lib/IW4MAdmin.dll': 'dll-2' });
  await assert.rejects(install(release('v2'), { statfs: async () => ({ bavail: 1, bsize: 4 }) }), { code: 'IW4M_BACKUP_SPACE' });
  assert.equal(await read(app('Lib', 'IW4MAdmin.dll')), 'dll-1');
  assert.equal(store.get('alpha').iw4mInstalledTag, 'v1');
});

test('a change that fails half-way is rolled back to the byte-identical app', async t => {
  const { zip, app, store, points, instance, guard, download } = await installed(t);
  zip(release('v2').url, { 'Lib/IW4MAdmin.dll': 'dll-2', 'Lib/Old.dll': 'old-2' });
  const failing = (id, action, options) => guard(id, action, { ...options, change: async () => { await options.change(); throw Object.assign(new Error('boom'), { code: 'BOOM' }); } });
  await assert.rejects(installIw4m({ instance: instance(), release: release('v2'), guard: failing, store, pointStore: points, download }), { code: 'BOOM', rolledBack: true });
  assert.equal(await read(app('Lib', 'IW4MAdmin.dll')), 'dll-1');
  assert.equal(await read(app('Lib', 'Old.dll')), 'old');
  assert.equal(store.get('alpha').iw4mInstalledTag, 'v1');
  // The point that names the backup still exists, so the backup stays.
  assert.equal((await fs.readdir(path.join(instance().homePath, 'iw4madmin', 'db-backups'))).length, 1);
});

test('running is IW4M_RUNNING for install and rollback', async t => {
  const { guard, install, instance, store, points } = await fixture(t);
  await assert.rejects(install(release('v1'), { running: true }), { code: 'IW4M_RUNNING' });
  await assert.rejects(rollbackIw4m({ instance: instance(), pointId: 'x', store, pointStore: points, running: true, guard }), { code: 'IW4M_RUNNING' });
});

test('a download error leaves app untouched', async t => {
  const { install, app, store } = await installed(t);
  await assert.rejects(install(release('v9')), { code: 'IW4M_DOWNLOAD_FAILED' });
  assert.equal(await read(app('Lib', 'IW4MAdmin.dll')), 'dll-1');
  assert.equal(store.get('alpha').iw4mInstalledTag, 'v1');
  assert.deepEqual((await fs.readdir(path.join(store.get('alpha').homePath, 'iw4madmin'))).filter(name => name.startsWith('.work-')), []);
});

test('a zip entry ../evil is refused', async t => {
  const { install, app, instance, zip } = await fixture(t);
  zip(release('v1').url, { 'Lib/IW4MAdmin.dll': 'dll' });
  const archive = new AdmZip();
  archive.addFile('Lib/IW4MAdmin.dll', Buffer.from('dll'));
  archive.addFile('placeholder', Buffer.from('evil'));
  const entry = archive.getEntry('placeholder');
  entry.entryName = '../evil';
  const download = async ({ directory }) => { const file = path.join(directory, 'x.zip'); await fs.writeFile(file, archive.toBuffer()); return file; };
  await assert.rejects(install(release('v1'), { download }), /Unsafe path rejected/);
  assert.equal(await exists(app()), false);
  assert.equal(await exists(path.join(instance().homePath, 'iw4madmin', 'evil')), false);
});

test('pointBringsCode counts a differing iw4mInstalledTag in the record as code', () => {
  const manifest = { parts: ['record'], files: [], data: { record: { serverCore: null, plugins: [], iw4mInstalledTag: 'v1' } } };
  assert.equal(pointBringsCode(manifest, ['record'], { serverCore: null, plugins: [], iw4mInstalledTag: 'v2' }), true);
  assert.equal(pointBringsCode(manifest, ['record'], { serverCore: null, plugins: [], iw4mInstalledTag: 'v1' }), false);
});

test('a repair of a missing Lib keeps the existing database and never bootstraps over it', async t => {
  const { zip, install, app, store, points } = await installed(t);
  await fs.rm(app('Lib'), { recursive: true });
  zip(release('v1', true).url, base);
  const { pointId } = await install(release('v1', true), { bootstrap: async () => { throw new Error('must not bootstrap over a database'); } });
  assert.equal(await read(app('Database', 'Database.db')), 'db-v1');
  assert.equal(await read(app('Lib', 'IW4MAdmin.dll')), 'dll-1');
  assert.equal(await read(app('Configuration', 'IW4MAdminSettings.json')), '{"mine":true}');
  assert.equal(store.get('alpha').iw4mInstalledTag, 'v1');
  assert.ok((await points.read('local:alpha', pointId)).manifest.refs.iw4mdb);
});

test('generic manual points leave IW4MAdmin files, database and installed tag alone', async t => {
  const { zip, install, app, store, manager, points } = await installed(t);
  const manual = await manager.createRestorePoint('alpha');
  assert.equal(manual.parts.includes('iw4mfiles'), false);
  zip(release('v2').url, { 'Lib/IW4MAdmin.dll': 'dll-2' });
  const update = await install(release('v2'));
  await fs.writeFile(app('Database', 'Database.db'), 'db-v2');
  const result = await manager.restoreRestorePoint('alpha', manual.pointId, {}, { canCode: true });
  assert.equal(await read(app('Lib', 'IW4MAdmin.dll')), 'dll-2');
  assert.equal(await read(app('Database', 'Database.db')), 'db-v2');
  assert.equal(store.get('alpha').iw4mInstalledTag, 'v2');
  const safety = await points.read('local:alpha', result.safetyPointId);
  assert.equal(safety.manifest.parts.includes('iw4mfiles'), false);
  // An iw4m.change point through the generic restore: iw4m parts are skipped, the tag stays.
  const generic = await manager.restoreRestorePoint('alpha', update.pointId, {}, { canCode: true });
  assert.ok(generic.skipped.includes('iw4mfiles') && generic.skipped.includes('iw4mdb'));
  assert.equal(await read(app('Lib', 'IW4MAdmin.dll')), 'dll-2');
  assert.equal(store.get('alpha').iw4mInstalledTag, 'v2');
});

test('a generic restore of a point from before Block 25 keeps the IW4MAdmin settings', async t => {
  const { store, manager, points } = await installed(t);
  const manual = await manager.createRestorePoint('alpha');
  await store.setIw4m('alpha', { enabled: true, port: 1700, whitelist: [] });
  const read = points.read.bind(points);
  points.read = async (...args) => { const point = await read(...args); if (args[1] === manual.pointId) delete point.manifest.data.record.iw4m; return point; };
  await manager.restoreRestorePoint('alpha', manual.pointId, {}, { canCode: true });
  assert.equal(store.get('alpha').iw4m.enabled, true);
  assert.equal(store.get('alpha').iw4m.port, 1700);
});

test('a fresh install that needs the bootstrap without a game log is IW4M_GAME_LOG_NOT_CONFIGURED before any download', async t => {
  const { zip, install, downloads, app } = await fixture(t);
  zip(release('v1', true).url, base);
  await assert.rejects(install(release('v1', true), { gameLogFile: null }), { code: 'IW4M_GAME_LOG_NOT_CONFIGURED' });
  assert.deepEqual(downloads, []);
  assert.equal(await exists(app()), false);
});

test('a rollback puts the release manifest of that release back', async t => {
  const { guard, zip, install, store, points, instance } = await installed(t);
  const manifestFile = path.join(instance().homePath, 'iw4madmin', 'release-manifest.json');
  const before = await read(manifestFile);
  zip(release('v2').url, { 'Lib/IW4MAdmin.dll': 'dll-2' });
  const { pointId } = await install(release('v2'));
  assert.equal(JSON.parse(await read(manifestFile)).tag, 'v2');
  await rollbackIw4m({ instance: instance(), pointId, store, pointStore: points, guard });
  assert.equal(await read(manifestFile).then(text => JSON.stringify(JSON.parse(text))), JSON.stringify(JSON.parse(before)));
});

test('a linked directory in the app tree is refused before anything is copied through it', async t => {
  const { zip, app, root, store, instance, download } = await installed(t);
  const outside = path.join(root, 'outside');
  await fs.mkdir(outside);
  await fs.rename(app('Lib'), path.join(outside, 'Lib'));
  await fs.symlink(path.join(outside, 'Lib'), app('Lib'), 'dir');
  zip(release('v2').url, { 'Lib/IW4MAdmin.dll': 'dll-2' });
  // Without a restore-point store (guardFor's fallback) the change runs directly.
  const direct = (id, action, options) => options.change();
  await assert.rejects(installIw4m({ instance: instance(), release: release('v2'), guard: direct, store, pointStore: null, download }), { code: 'INSTALL_ARCHIVE_INVALID' });
  assert.equal(await read(path.join(outside, 'Lib', 'IW4MAdmin.dll')), 'dll-1');
});

test('a linked iw4madmin folder is refused before anything is written', async t => {
  const { zip, install, root, instance } = await fixture(t);
  const outside = path.join(root, 'outside-root');
  await fs.mkdir(outside);
  await fs.symlink(outside, path.join(instance().homePath, 'iw4madmin'), 'dir');
  zip(release('v1').url, base);
  await assert.rejects(install(release('v1')), { code: 'INSTALL_ARCHIVE_INVALID' });
  assert.deepEqual(await fs.readdir(outside), []);
});

test('without restore points an update removes its database backup again', async t => {
  const { zip, store, instance, download } = await installed(t);
  zip(release('v2').url, { 'Lib/IW4MAdmin.dll': 'dll-2' });
  const direct = (id, action, options) => options.change();
  await installIw4m({ instance: instance(), release: release('v2'), guard: direct, store, pointStore: null, download });
  assert.deepEqual(await fs.readdir(path.join(instance().homePath, 'iw4madmin', 'db-backups')), []);
});

test('the sweep keeps every backup when a point cannot be read', async t => {
  const { zip, install, points, instance } = await installed(t);
  zip(release('v2').url, { 'Lib/IW4MAdmin.dll': 'dll-2' });
  await install(release('v2'));
  const backups = path.join(instance().homePath, 'iw4madmin', 'db-backups');
  await fs.mkdir(path.join(backups, 'orphan'));
  const flaky = { list: subject => points.list(subject), read: async () => { throw Object.assign(new Error('EIO'), { code: 'EIO' }); } };
  assert.deepEqual(await sweepIw4mDbBackups({ instance: instance(), store: flaky }), []);
  assert.equal((await fs.readdir(backups)).length, 2);
});

test('the bootstrap runs without a webfront, so no port can collide', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cod4x-iw4m-boot-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const spawn = () => {
    const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), exitCode: 0, signalCode: null });
    setImmediate(() => child.emit('exit', 0, null));
    return child;
  };
  await assert.rejects(runIw4mDbBootstrap({ appDir: dir, instance: { port: 28960, iw4m: { enabled: true, port: 1625, whitelist: [] } }, gameLogFile: path.join(dir, 'g.log'), spawn, timeoutMs: 50 }), { code: 'IW4M_DB_BOOTSTRAP_FAILED' });
  const settings = JSON.parse(await read(path.join(dir, 'Configuration', 'IW4MAdminSettings.json')));
  assert.equal(settings.Webfront.Enabled, false);
});

test('a rollback through a linked iw4madmin folder is refused before any directory is created', async t => {
  const { guard, zip, install, root, instance, store, points } = await fixture(t);
  zip(release('v1').url, base);
  const { pointId } = await install(release('v1'));
  const home = instance().homePath;
  await fs.rename(path.join(home, 'iw4madmin'), path.join(root, 'moved'));
  const outside = path.join(root, 'outside-root');
  await fs.mkdir(outside);
  await fs.symlink(outside, path.join(home, 'iw4madmin'), 'dir');
  // Refused at the first path check: the database backup source (INSTALL_ARCHIVE_INVALID) or the restore (RESTORE_POINT_INVALID).
  await assert.rejects(rollbackIw4m({ instance: instance(), pointId, store, pointStore: points, guard }), error => ['INSTALL_ARCHIVE_INVALID', 'RESTORE_POINT_INVALID'].includes(error.code));
  // The restore's own check, reached directly.
  await assert.rejects(restoreInstanceParts(instance(), await points.read('local:alpha', pointId), ['record', 'iw4mfiles', 'iw4mdb'], { store, recordFields: ['iw4mInstalledTag'] }), { code: 'RESTORE_POINT_INVALID' });
  assert.deepEqual(await fs.readdir(outside), []);
});

test('an update over a damaged release manifest fails with IW4M_MANIFEST_INVALID and changes nothing', async t => {
  const { zip, install, app, instance } = await installed(t);
  await fs.writeFile(path.join(instance().homePath, 'iw4madmin', 'release-manifest.json'), '{"tag":"v1","fi');
  zip(release('v2').url, { 'Lib/IW4MAdmin.dll': 'dll-2' });
  await assert.rejects(install(release('v2')), { code: 'IW4M_MANIFEST_INVALID' });
  assert.equal(await read(app('Lib', 'IW4MAdmin.dll')), 'dll-1');
  assert.equal(await read(app('Lib', 'Old.dll')), 'old');
});

test('a manifest entry that is not a canonical path is IW4M_MANIFEST_INVALID and the database stays', async t => {
  const { zip, install, app, instance } = await installed(t);
  await fs.writeFile(path.join(instance().homePath, 'iw4madmin', 'release-manifest.json'), JSON.stringify({ tag: 'v1', files: ['Lib/IW4MAdmin.dll', './Database/Database.db'] }));
  zip(release('v2').url, { 'Lib/IW4MAdmin.dll': 'dll-2' });
  await assert.rejects(install(release('v2')), { code: 'IW4M_MANIFEST_INVALID' });
  assert.equal(await read(app('Database', 'Database.db')), 'db-v1');
});

test('a rollback that fails half way puts today\'s release back through its own point', async t => {
  const { guard, zip, install, app, store, points, instance } = await installed(t);
  zip(release('v2').url, { 'Lib/IW4MAdmin.dll': 'dll-2', 'Configuration/DefaultSettings.json': '{"v":2}', 'Plugins/ScriptPlugins/a.js': 'a2' });
  const { pointId } = await install(release('v2'));
  // The record write is the last step of the restore: fail it after the files moved.
  const original = store.replaceRecord.bind(store);
  store.replaceRecord = async () => { throw Object.assign(new Error('EIO'), { code: 'EIO' }); };
  await assert.rejects(rollbackIw4m({ instance: instance(), pointId, store, pointStore: points, guard }), { code: 'EIO' });
  store.replaceRecord = original;
  assert.equal(await read(app('Lib', 'IW4MAdmin.dll')), 'dll-2');
  assert.equal(await exists(app('Lib', 'Old.dll')), false);
  assert.equal(store.get('alpha').iw4mInstalledTag, 'v2');
});

test('a linked db-backups folder is never swept or written', async t => {
  const { root, instance, points } = await installed(t);
  const outside = path.join(root, 'outside-backups');
  await fs.mkdir(path.join(outside, 'precious'), { recursive: true });
  const backups = path.join(instance().homePath, 'iw4madmin', 'db-backups');
  await fs.rm(backups, { recursive: true, force: true });
  await fs.symlink(outside, backups, 'dir');
  await assert.rejects(sweepIw4mDbBackups({ instance: instance(), store: points }), { code: 'INSTALL_ARCHIVE_INVALID' });
  assert.deepEqual(await fs.readdir(outside), ['precious']);
});

test('without restore points a failed update removes its database backup too', async t => {
  const { zip, store, instance, download } = await installed(t);
  zip(release('v2').url, { 'Lib/IW4MAdmin.dll': 'dll-2' });
  const direct = (id, action, options) => options.change();
  const original = store.setIw4mInstalledTag.bind(store);
  store.setIw4mInstalledTag = async () => { throw Object.assign(new Error('EIO'), { code: 'EIO' }); };
  await assert.rejects(installIw4m({ instance: instance(), release: release('v2'), guard: direct, store, pointStore: null, download }), { code: 'EIO' });
  store.setIw4mInstalledTag = original;
  assert.deepEqual(await fs.readdir(path.join(instance().homePath, 'iw4madmin', 'db-backups')), []);
});

test('a linked Database folder is never copied into a backup', async t => {
  const { zip, install, root, app } = await installed(t);
  const outside = path.join(root, 'outside-db');
  await fs.mkdir(outside);
  await fs.writeFile(path.join(outside, 'Database.db'), 'foreign');
  await fs.rm(app('Database'), { recursive: true });
  await fs.symlink(outside, app('Database'), 'dir');
  zip(release('v2').url, { 'Lib/IW4MAdmin.dll': 'dll-2' });
  await assert.rejects(install(release('v2')), { code: 'INSTALL_ARCHIVE_INVALID' });
  assert.equal(await read(app('Lib', 'IW4MAdmin.dll')), 'dll-1');
});

test('a linked Database.db is refused before an update instead of skipping the backup', async t => {
  const { zip, install, root, app } = await installed(t);
  const outside = path.join(root, 'outside.db');
  await fs.writeFile(outside, 'foreign');
  await fs.rm(app('Database', 'Database.db'));
  await fs.symlink(outside, app('Database', 'Database.db'));
  zip(release('v2').url, { 'Lib/IW4MAdmin.dll': 'dll-2' });
  await assert.rejects(install(release('v2')), { code: 'INSTALL_ARCHIVE_INVALID' });
  assert.equal(await read(app('Lib', 'IW4MAdmin.dll')), 'dll-1');
});

test('a linked Database.db-shm is refused before an update', async t => {
  const { zip, install, root, app } = await installed(t);
  await fs.writeFile(path.join(root, 'outside.shm'), 'x');
  await fs.symlink(path.join(root, 'outside.shm'), app('Database', 'Database.db-shm'));
  zip(release('v2').url, { 'Lib/IW4MAdmin.dll': 'dll-2' });
  await assert.rejects(install(release('v2')), { code: 'INSTALL_ARCHIVE_INVALID' });
});

test('a linked .removed folder gets no directories when a rollback moves files aside', async t => {
  const { guard, zip, install, root, instance, store, points } = await installed(t);
  zip(release('v2').url, { 'Lib/IW4MAdmin.dll': 'dll-2', 'Lib/New.dll': 'new', 'Configuration/DefaultSettings.json': '{}', 'Plugins/ScriptPlugins/a.js': 'a' });
  const first = (await points.list('local:alpha')).find(point => point.action === 'iw4m.change').pointId;
  await install(release('v2'));
  const outside = path.join(root, 'outside-removed');
  await fs.mkdir(outside);
  await fs.rm(path.join(instance().homePath, 'iw4madmin', '.removed'), { recursive: true, force: true });
  await fs.symlink(outside, path.join(instance().homePath, 'iw4madmin', '.removed'), 'dir');
  await assert.rejects(rollbackIw4m({ instance: instance(), pointId: first, store, pointStore: points, guard }));
  assert.deepEqual(await fs.readdir(outside), []);
});

test('an update never writes through a hard-linked release file', async t => {
  const { zip, install, root, app, store, instance, download } = await installed(t);
  const outside = path.join(root, 'outside.dll');
  await fs.writeFile(outside, 'keep-me');
  await fs.rm(app('Lib', 'IW4MAdmin.dll'));
  await fs.link(outside, app('Lib', 'IW4MAdmin.dll'));
  zip(release('v2').url, { 'Lib/IW4MAdmin.dll': 'dll-2' });
  // With restore points the capture already refuses the hard link; without them the copy must not write through it.
  await assert.rejects(install(release('v2')), { code: 'RESTORE_POINT_FAILED' });
  assert.equal(await read(outside), 'keep-me');
  await installIw4m({ instance: instance(), release: release('v2'), guard: (id, action, options) => options.change(), store, pointStore: null, download });
  assert.equal(await read(outside), 'keep-me');
  assert.equal(await read(app('Lib', 'IW4MAdmin.dll')), 'dll-2');
});

test('a hard-linked Database.db is refused before an update', async t => {
  const { zip, install, root, app } = await installed(t);
  await fs.link(app('Database', 'Database.db'), path.join(root, 'outside.db'));
  zip(release('v2').url, { 'Lib/IW4MAdmin.dll': 'dll-2' });
  await assert.rejects(install(release('v2')), { code: 'INSTALL_ARCHIVE_INVALID' });
  assert.equal(await read(app('Lib', 'IW4MAdmin.dll')), 'dll-1');
});

test('a linked .removed/<stamp> folder gets no directories when a rollback moves files aside', async t => {
  const { guard, zip, install, root, instance, store, points } = await installed(t);
  zip(release('v2').url, { 'Lib/IW4MAdmin.dll': 'dll-2', 'Lib/New.dll': 'new', 'Configuration/DefaultSettings.json': '{}', 'Plugins/ScriptPlugins/a.js': 'a' });
  const first = (await points.list('local:alpha')).find(point => point.action === 'iw4m.change').pointId;
  await install(release('v2'));
  const when = new Date('2026-12-10T05:00:00.000Z');
  const outside = path.join(root, 'outside-stamp');
  await fs.mkdir(outside);
  const removed = path.join(instance().homePath, 'iw4madmin', '.removed');
  await fs.mkdir(removed, { recursive: true });
  await fs.symlink(outside, path.join(removed, when.toISOString().replace(/[:.]/g, '-')), 'dir');
  await assert.rejects(rollbackIw4m({ instance: instance(), pointId: first, store, pointStore: points, guard, now: () => when }));
  assert.deepEqual(await fs.readdir(outside), []);
});

test('a damaged release manifest makes a rollback fail and stays on disk', async t => {
  const { guard, zip, install, instance, store, points } = await installed(t);
  zip(release('v2').url, { 'Lib/IW4MAdmin.dll': 'dll-2' });
  const first = (await points.list('local:alpha')).find(point => point.action === 'iw4m.change').pointId;
  await install(release('v2'));
  const manifest = path.join(instance().homePath, 'iw4madmin', 'release-manifest.json');
  await fs.writeFile(manifest, '{"tag":"v2","fi');
  await assert.rejects(rollbackIw4m({ instance: instance(), pointId: first, store, pointStore: points, guard }));
  assert.equal(await read(manifest), '{"tag":"v2","fi');
});

test('create ignores an iw4mInstalledTag in the request', async t => {
  const { store } = await fixture(t);
  const source = store.get('alpha');
  const created = await store.create({ id: 'beta', name: 'Beta', platform: 'linux', serverCore: source.serverCore, basePath: source.basePath, port: 28961, iw4mInstalledTag: 'v9' });
  assert.equal(created.iw4mInstalledTag, null);
});

test('a rollback moves a linked Database.db-shm aside instead of leaving it for SQLite', async t => {
  const { guard, zip, install, root, app, instance, store, points } = await installed(t);
  zip(release('v2').url, { 'Lib/IW4MAdmin.dll': 'dll-2' });
  const { pointId } = await install(release('v2'));
  const outside = path.join(root, 'outside.shm');
  await fs.writeFile(outside, 'x');
  await fs.symlink(outside, app('Database', 'Database.db-shm'));
  // rollbackIw4m already refuses it in its own backup; the restore itself must not keep it either.
  await assert.rejects(rollbackIw4m({ instance: instance(), pointId, store, pointStore: points, guard }), { code: 'INSTALL_ARCHIVE_INVALID' });
  await restoreInstanceParts(instance(), await points.read('local:alpha', pointId), ['record', 'iw4mfiles', 'iw4mdb'], { store, recordFields: ['iw4mInstalledTag'] });
  assert.equal(await exists(app('Database', 'Database.db-shm')), false);
  assert.equal(await read(outside), 'x');
});

test('a linked Database.db-shm is refused when no database exists and no backup runs', async t => {
  const { zip, install, root, app } = await installed(t);
  await fs.rm(app('Database', 'Database.db'));
  await fs.writeFile(path.join(root, 'outside.shm'), 'x');
  await fs.symlink(path.join(root, 'outside.shm'), app('Database', 'Database.db-shm'));
  zip(release('v2').url, { 'Lib/IW4MAdmin.dll': 'dll-2' });
  await assert.rejects(install(release('v2')), { code: 'INSTALL_ARCHIVE_INVALID' });
  assert.equal(await read(app('Lib', 'IW4MAdmin.dll')), 'dll-1');
});

test('a fresh bootstrap removes orphaned database side files before copying the new database', async t => {
  const { zip, install, app } = await fixture(t);
  await fs.mkdir(app('Database'), { recursive: true });
  await fs.writeFile(app('Database', 'Database.db-wal'), 'stale-wal');
  await fs.writeFile(app('Database', 'Database.db-journal'), 'stale-journal');
  zip(release('v1', true).url, base);
  zip(IW4M_DB_BOOTSTRAP_RELEASE.url, { 'Lib/IW4MAdmin.dll': 'bootstrap' });
  await install(release('v1', true), {
    bootstrap: async ({ appDir }) => {
      await fs.mkdir(path.join(appDir, 'Database'), { recursive: true });
      await fs.writeFile(path.join(appDir, 'Database', 'Database.db'), 'migrated');
      return path.join(appDir, 'Database');
    }
  });
  assert.equal(await read(app('Database', 'Database.db')), 'migrated');
  assert.equal(await exists(app('Database', 'Database.db-wal')), false);
  assert.equal(await exists(app('Database', 'Database.db-journal')), false);
});

test('a database file in other casing is refused instead of dropping out of the backup', async t => {
  const { zip, install, app } = await installed(t);
  await fs.rename(app('Database', 'Database.db'), app('Database', 'database.db'));
  zip(release('v2').url, { 'Lib/IW4MAdmin.dll': 'dll-2' });
  await assert.rejects(install(release('v2')), { code: 'INSTALL_ARCHIVE_INVALID' });
  assert.equal(await read(app('Lib', 'IW4MAdmin.dll')), 'dll-1');
});

test('a manifest entry "." is IW4M_MANIFEST_INVALID before anything is copied', async t => {
  const { zip, install, app, instance } = await installed(t);
  await fs.writeFile(path.join(instance().homePath, 'iw4madmin', 'release-manifest.json'), JSON.stringify({ tag: 'v1', files: ['.'] }));
  zip(release('v2').url, { 'Lib/IW4MAdmin.dll': 'dll-2' });
  await assert.rejects(install(release('v2')), { code: 'IW4M_MANIFEST_INVALID' });
  assert.equal(await read(app('Lib', 'IW4MAdmin.dll')), 'dll-1');
});

test('the sweep keeps every backup when the list holds an unreadable point', async t => {
  const { zip, install, points, instance } = await installed(t);
  zip(release('v2').url, { 'Lib/IW4MAdmin.dll': 'dll-2' });
  await install(release('v2'));
  const backups = path.join(instance().homePath, 'iw4madmin', 'db-backups');
  await fs.mkdir(path.join(backups, 'orphan'));
  const listed = { list: async subject => [...await points.list(subject), { pointId: 'broken', valid: false, parts: [] }], read: (...args) => points.read(...args) };
  assert.deepEqual(await sweepIw4mDbBackups({ instance: instance(), store: listed }), []);
  assert.equal((await fs.readdir(backups)).length, 2);
});

test('the capture refuses files beyond the store limit before reading them', async t => {
  const { instance, app } = await installed(t);
  await fs.writeFile(app('Plugins', 'Big.dll'), 'x'.repeat(4096));
  await assert.rejects(collectInstanceParts(instance(), ['iw4mfiles'], { maxBytes: 1024 }), { code: 'RESTORE_POINT_TOO_LARGE' });
});

test('an update keeps a switched-off bundled plugin off and brings its new version', async t => {
  const { zip, install, app } = await installed(t);
  await fs.mkdir(app('Plugins', 'disabled'), { recursive: true });
  await fs.writeFile(app('Plugins', 'Welcome.dll'), 'unused');
  await fs.rename(app('Plugins', 'Welcome.dll'), app('Plugins', 'disabled', 'Welcome.dll'));
  zip(release('v2').url, { ...base, 'Plugins/Welcome.dll': 'welcome-2' });
  await install(release('v2'));
  assert.equal(await exists(app('Plugins', 'Welcome.dll')), false);
  assert.equal(await read(app('Plugins', 'disabled', 'Welcome.dll')), 'welcome-2');
});
