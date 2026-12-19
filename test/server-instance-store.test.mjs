import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import dgram from 'node:dgram';
import { ServerInstanceStore, assertUdpPortAvailable, describePortOwners } from '../lib/server-instance-store.mjs';

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cod4x-instance-store-'));
  t.after(() => fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const basePath = path.join(root, 'game');
  const executablePath = path.join(root, 'core', 'cod4x18_dedrun.exe');
  await fs.mkdir(path.join(basePath, 'main'), { recursive: true });
  await fs.mkdir(path.join(basePath, 'zone'), { recursive: true });
  await fs.mkdir(path.dirname(executablePath));
  await fs.writeFile(path.join(basePath, 'main', 'pak0.iwd'), 'fixture');
  await fs.writeFile(path.join(basePath, 'zone', 'common.ff'), 'fixture');
  await fs.writeFile(executablePath, 'unverified fixture');
  const options = { root: path.join(root, 'servers'), registryFile: path.join(root, 'instances.json'), checkPort: async () => {} };
  const store = new ServerInstanceStore(options);
  await store.load();
  const input = { id: 'public-01', name: 'Public 01', platform: 'windows', serverCore: { executablePath, version: '21.3' }, basePath, port: 28960 };
  return { root, store, input, options };
}

test('creates two isolated persisted instances sharing only read-only assets/core', async t => {
  const { store, input, options } = await fixture(t);
  const [a, b] = await Promise.all([store.create(input), store.create({ ...input, id: 'public-02', port: 28961 })]);
  assert.notEqual(a.homePath, b.homePath);
  assert.equal(a.basePath, b.basePath);
  for (const instance of [a, b]) {
    for (const folder of ['main', 'zone', 'mods', 'plugins', 'usermaps', 'players', 'logs']) assert.ok((await fs.stat(path.join(instance.homePath, folder))).isDirectory());
    assert.match(await fs.readFile(instance.configPath, 'utf8'), new RegExp(`net_port "${instance.port}"`));
    await assert.rejects(fs.stat(path.join(instance.homePath, 'main', 'pak0.iwd')), { code: 'ENOENT' });
  }
  const loaded = new ServerInstanceStore(options);
  await loaded.load();
  assert.deepEqual(loaded.list(), store.list());
  const list = store.list(); list[0].name = 'mutated';
  assert.notEqual(store.get('public-01').name, 'mutated');
});

test('Linux Core filename is exact and case-sensitive even when configured on Windows', async t => {
  const { store, input } = await fixture(t);
  const linux = { ...input, platform: 'linux', serverCore: { ...input.serverCore, executablePath: path.join(path.dirname(input.serverCore.executablePath), 'cod4x18_dedrun') } };
  assert.equal(store.model(linux).platform, 'linux');
  await assert.rejects(store.create({ ...linux, serverCore: { ...linux.serverCore, executablePath: path.join(path.dirname(input.serverCore.executablePath), 'COD4X18_DEDRUN') } }), { code: 'INSTANCE_CORE_INVALID' });
});

test('the official server versions survive a registry reload; labels of earlier releases are migrated', async t => {
  const { store, input, options } = await fixture(t);
  // 21.2 and 21.3 are CoD4x server releases; 21.4 and 21.5 were offered by earlier releases of CONTROL
  // (21.5 is a client version) and are stored as 21.3, the newest server release.
  const versions = ['21.2', '21.3', '21.4', '21.5'], stored = ['21.2', '21.3', '21.3', '21.3'];
  for (const [index, version] of versions.entries()) {
    const instance = await store.create({ ...input, id: `version-${index}`, port: 29000 + index, serverCore: { ...input.serverCore, version } });
    assert.equal(instance.serverCore.version, stored[index]);
  }
  const loaded = new ServerInstanceStore(options);
  await loaded.load();
  assert.deepEqual(loaded.list().map(instance => instance.serverCore.version), stored);
  await assert.rejects(loaded.create({ ...input, id: 'unsupported', serverCore: { ...input.serverCore, version: '99.0' } }), { code: 'INSTANCE_CORE_VERSION_INVALID' });
});

test('duplicate IDs and ports are rejected even in concurrent creation', async t => {
  const { store, input } = await fixture(t);
  await store.create(input);
  await assert.rejects(store.create(input), { code: 'INSTANCE_ID_CONFLICT' });
  await assert.rejects(store.create({ ...input, id: 'public-02' }), { code: 'INSTANCE_PORT_CONFLICT' });
  assert.equal(store.list().length, 1);
});

test('rejects traversal, arbitrary homes, wrong core and invalid ports before creating directories', async t => {
  const { store, input, options } = await fixture(t);
  for (const body of [{ ...input, id: '../escape' }, { ...input, homePath: input.basePath }, { ...input, port: 0 }, { ...input, platform: 'macos' }, { ...input, serverCore: { ...input.serverCore, executablePath: path.join(path.dirname(input.serverCore.executablePath), 'iw3mp.exe') } }]) await assert.rejects(store.create(body));
  assert.equal(store.list().length, 0);
  await assert.rejects(fs.stat(path.join(options.root, input.id)), { code: 'ENOENT' });
});

test('clone gets new identity/home/port, while delete archives only that instance', async t => {
  const { store, input } = await fixture(t);
  const a = await store.create(input);
  const b = await store.clone(a.id, { id: 'public-02', name: 'Clone', port: 28961 });
  assert.notEqual(a.homePath, b.homePath);
  assert.equal(b.rcon.configured, false);
  const result = await store.archive(a.id);
  assert.ok((await fs.stat(result.archivedHomePath)).isDirectory());
  assert.ok((await fs.stat(b.homePath)).isDirectory());
  assert.ok((await fs.stat(a.basePath)).isDirectory());
  assert.equal(store.list().length, 1);
});

test('corrupt registries fail closed rather than being silently replaced', async t => {
  const { options } = await fixture(t);
  await fs.writeFile(options.registryFile, '{broken');
  const store = new ServerInstanceStore(options);
  await assert.rejects(store.load());
  await assert.rejects(store.create({}));
  assert.equal(await fs.readFile(options.registryFile, 'utf8'), '{broken');
});

test('UDP port occupied by another process is rejected', async t => {
  const { options, input } = await fixture(t);
  const socket = dgram.createSocket('udp4');
  await new Promise(resolve => socket.bind(0, '0.0.0.0', resolve));
  t.after(() => new Promise(resolve => socket.close(resolve)));
  const { checkPort, ...realOptions } = options;
  const store = new ServerInstanceStore(realOptions);
  await store.load();
  await assert.rejects(store.create({ ...input, port: socket.address().port }), { code: 'INSTANCE_PORT_UNAVAILABLE' });
});

test('existing homes are never adopted or overwritten', async t => {
  const { store, input, options } = await fixture(t);
  const home = path.join(options.root, input.id);
  await fs.mkdir(home, { recursive: true });
  await fs.writeFile(path.join(home, 'user-owned.txt'), 'keep');
  await assert.rejects(store.create(input), { code: 'INSTANCE_HOME_EXISTS' });
  assert.equal(await fs.readFile(path.join(home, 'user-owned.txt'), 'utf8'), 'keep');
});

test('junction aliases into BaseGame are rejected without altering assets', async t => {
  const { root, input, options } = await fixture(t);
  const alias = path.join(root, 'alias');
  await fs.symlink(input.basePath, alias, process.platform === 'win32' ? 'junction' : 'dir');
  const store = new ServerInstanceStore({ ...options, root: path.join(alias, 'servers') });
  await store.load();
  await assert.rejects(store.create(input), { code: 'INSTANCE_PATH_OVERLAP' });
  await assert.rejects(fs.stat(path.join(input.basePath, 'servers')), { code: 'ENOENT' });
});

test('post-creation junctions cannot redirect archive or runtime paths', async t => {
  const { store, input } = await fixture(t);
  const instance = await store.create(input);
  const logs = path.join(instance.homePath, 'logs');
  await fs.rmdir(logs);
  await fs.symlink(input.basePath, logs, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(store.validatePaths(instance), { code: 'INSTANCE_PATH_ALIAS_BLOCKED' });
  await assert.rejects(store.archive(instance.id), { code: 'INSTANCE_PATH_ALIAS_BLOCKED' });
  assert.ok((await fs.stat(input.basePath)).isDirectory());
});

test('registry write failure leaves a recoverable directory and no phantom instance', async t => {
  const { store, input, options } = await fixture(t);
  store.persist = async () => { throw Object.assign(new Error('Simulated registry write denial'), { code: 'EACCES' }); };
  await assert.rejects(store.create(input), { code: 'EACCES' });
  assert.equal(store.list().length, 0);
  await assert.rejects(fs.stat(path.join(options.root, input.id)), { code: 'ENOENT' });
  assert.equal((await fs.readdir(path.join(options.root, '.recovery'))).length, 1);
});

test('Block 21: replaceRecord restores a record of the same home and refuses another home or port', async t => {
  const { store, input } = await fixture(t);
  const created = await store.create(input);
  await store.create({ ...input, id: 'public-02', port: 28961 });
  const saved = store.get('public-01');
  await store.setPlugins('public-01', [{ name: 'demo', platform: 'windows', sha256: 'a'.repeat(64), bytes: 200, enabled: false, approvedAt: new Date().toISOString(), source: 'installed', config: {} }]);
  const restored = await store.replaceRecord('public-01', saved);
  assert.deepEqual(restored.plugins, saved.plugins);
  assert.equal(restored.b3PluginsRevision > saved.b3PluginsRevision, true);
  await assert.rejects(store.replaceRecord('public-01', { ...saved, homePath: path.join(path.dirname(created.homePath), 'other') }), { code: 'INSTANCE_RECORD_INVALID' });
  await assert.rejects(store.replaceRecord('public-01', { ...saved, id: 'public-02' }), { code: 'INSTANCE_RECORD_INVALID' });
  await assert.rejects(store.replaceRecord('public-01', { ...saved, port: 28961 }), { code: 'INSTANCE_PORT_CONFLICT' });
});

test('Block 21: setCore accepts only the platform core file and keeps the record otherwise', async t => {
  const { root, store, input } = await fixture(t);
  await store.create(input);
  const other = path.join(root, 'core2', 'cod4x18_dedrun.exe');
  await fs.mkdir(path.dirname(other));
  await fs.writeFile(other, 'second core');
  const updated = await store.setCore('public-01', { executablePath: other, version: '21.2' });
  assert.equal(updated.serverCore.executablePath, other);
  assert.equal(updated.serverCore.version, '21.2');
  await assert.rejects(store.setCore('public-01', { executablePath: path.join(root, 'core2', 'evil.exe'), version: '21.3' }), { code: 'INSTANCE_CORE_INVALID' });
  await assert.rejects(store.setCore('public-01', { executablePath: path.join(root, 'missing', 'cod4x18_dedrun.exe'), version: '21.3' }), { code: 'ENOENT' });
  assert.equal(store.get('public-01').serverCore.executablePath, other);
});

// CodeQL js/path-injection on #66 (lines with noLink and the config stat): every path the store
// touches comes from the managed root plus a checked server ID. Hostile IDs, a tampered registry
// and a restore record with another home never reach the file system outside the root.
test('hostile server IDs, a tampered registry and a foreign restore record never leave the managed root', async t => {
  const { root, store, input, options } = await fixture(t);
  const outside = path.join(root, 'outside');
  for (const id of ['../outside', '..', '.', '/etc', 'C:\\Windows', 'a/../../outside', 'a\\..\\..\\outside', 'public-01/../../outside', 'Public', 'con', 'aux', 'lpt1', '', ' public', 'public%2f..', 'x'.repeat(49), 'a\u0000b', 1, null]) {
    await assert.rejects(store.create({ ...input, id }), { code: 'INSTANCE_ID_INVALID' }, String(id));
  }
  await assert.rejects(store.create({ ...input, homePath: outside }), { code: 'INSTANCE_HOME_INVALID' });
  await assert.rejects(fs.stat(outside), { code: 'ENOENT' });
  assert.deepEqual(store.list(), []);
  const instance = await store.create(input);
  assert.equal(instance.homePath, path.join(options.root, 'public-01'));
  assert.equal(instance.configPath, path.join(instance.homePath, 'main', 'server.cfg'));
  // A registry edited by hand to point the home or the config elsewhere does not load.
  const raw = JSON.parse(await fs.readFile(options.registryFile, 'utf8'));
  for (const patch of [{ homePath: outside }, { configPath: path.join(outside, 'server.cfg') }, { savePath: outside }, { id: '../outside' }]) {
    await fs.writeFile(options.registryFile, JSON.stringify({ ...raw, instances: [{ ...raw.instances[0], ...patch }] }));
    const loaded = new ServerInstanceStore(options);
    await assert.rejects(loaded.load(), { code: /INSTANCE_REGISTRY_INVALID|INSTANCE_ID_INVALID|INSTANCE_HOME_INVALID/ }, JSON.stringify(patch));
  }
  // A restore record must name the same home.
  await assert.rejects(store.checkRecord('public-01', { ...instance, homePath: outside }), { code: 'INSTANCE_RECORD_INVALID' });
  // A config path in the record is ignored: it is always derived from the home again.
  const replaced = await store.replaceRecord('public-01', { ...instance, configPath: path.join(outside, 'server.cfg') });
  assert.equal(replaced.configPath, instance.configPath);
  // Even an instance object that skipped the model checks is stopped right at the file system call.
  await fs.mkdir(path.join(outside, 'main'), { recursive: true });
  await assert.rejects(store.validatePaths({ ...instance, homePath: outside, configPath: path.join(outside, 'main', 'server.cfg') }), { code: /INSTANCE_PATH_ALIAS_BLOCKED/ });
});

// 4.18.32 desktop run: the CoD4 game client (iw3mp.exe) held 0.0.0.0:28960 and the start only said EADDRINUSE.
test('a busy UDP port names its holder and hints at the game client', async t => {
  const socket = dgram.createSocket('udp4');
  await new Promise(resolve => socket.bind(0, '0.0.0.0', resolve));
  t.after(() => new Promise(resolve => socket.close(resolve)));
  const port = socket.address().port;
  const asked = [];
  const error = await assertUdpPortAvailable(port, { portOwners: async value => { asked.push(value); return [{ pid: 9592, name: 'iw3mp' }]; } }).then(() => null, value => value);
  assert.equal(error?.code, 'INSTANCE_PORT_UNAVAILABLE');
  assert.deepEqual(asked, [port]);
  assert.deepEqual(error.owners, [{ pid: 9592, name: 'iw3mp' }]);
  assert.match(error.message, /Held by iw3mp\.exe \(PID 9592\)\. This is the CoD4 game client/);
  assert.match(error.message, /start the server, then start the game again/);
  // A failing lookup keeps the plain message; other holders get no client hint.
  const plain = await assertUdpPortAvailable(port, { portOwners: async () => { throw new Error('no powershell'); } }).then(() => null, value => value);
  assert.equal(plain.code, 'INSTANCE_PORT_UNAVAILABLE');
  assert.doesNotMatch(plain.message, /Held by/);
  assert.equal(plain.owners, undefined);
  assert.equal(describePortOwners([{ pid: 7, name: 'cod4x18_dedrun' }, { pid: 8, name: null }]), ' Held by cod4x18_dedrun.exe (PID 7), unknown process (PID 8).');
  assert.equal(describePortOwners(null), '');
});
test('fsGame is kept only for a plain mods/<name> folder', async t => {
  const { store, input } = await fixture(t);
  const a = await store.create({ ...input, fsGame: 'mods/mp_bots' });
  const b = await store.create({ ...input, id: 'public-02', port: 28961, fsGame: '../evil+quit' });
  assert.equal(a.fsGame, 'mods/mp_bots');
  assert.equal(b.fsGame, '');
});
