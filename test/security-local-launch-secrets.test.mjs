import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRconFixture } from './support/rcon-instance-fixture.mjs';

// Security audit 4.18.26, finding A2-1: on Linux every local user can read a process's
// command line (/proc/<pid>/cmdline). The RCON password and the master token must reach
// the local core through a private file it reads with +exec, never as arguments.
const rcon = 'RconPass-A21-local';
const master = 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6';
async function fixture(t) { const value = await createRconFixture(); t.after(value.cleanup); return value; }

test('A2-1: a local launch keeps the RCON password and the master token out of the core arguments', async t => {
  const { manager, children, create, setRcon, setMaster, rconService, masterService, store } = await fixture(t);
  await create('argv-a');
  await setRcon('argv-a', rcon);
  await setMaster('argv-a', master);
  const state = await manager.launch('argv-a');
  const child = children.get(state.pid);
  const line = child.args.join(' ');
  for (const secret of [rcon, master, 'rcon_password', 'sv_authtoken']) assert.ok(!line.includes(secret), `argument list must not contain ${secret}`);
  const execs = child.args.flatMap((value, i) => value === '+exec' ? [child.args[i + 1]] : []);
  assert.equal(execs.length, 2, 'one private launch file, then server.cfg');
  assert.match(execs[0], /^launch-[0-9a-f-]{36}\.cfg$/);
  assert.equal(execs[1], 'server.cfg');
  const main = path.join(store.get('argv-a').homePath, 'main');
  assert.deepEqual((await fs.readdir(main)).filter(name => name.startsWith('launch-')), [], 'the launch file is gone once the core has read it');
  assert.equal(child.execedSettings.rcon_password, rcon, 'the core read the RCON password from the file');
  assert.equal(child.execedSettings.sv_authtoken, master, 'the core read the master token from the file');
  if (process.platform !== 'win32') assert.equal(child.launchFileMode & 0o077, 0, 'the launch file was private (0600)');
  assert.equal(rconService.status('argv-a').provisioning, 'PROVISIONED');
  assert.equal((await masterService.status('argv-a')).transfer, 'PROVISIONED');
  const reply = await rconService.execute('argv-a', 'status');
  assert.equal(typeof reply.response, 'string', 'RCON works with the password from the file (a wrong one throws)');
});

test('A2-1: a launch file left by a crash is removed before the next start', async t => {
  const { manager, create, setRcon, store } = await fixture(t);
  await create('argv-b');
  await setRcon('argv-b', rcon);
  const main = path.join(store.get('argv-b').homePath, 'main');
  await fs.mkdir(main, { recursive: true });
  await fs.writeFile(path.join(main, 'launch-00000000-0000-4000-8000-000000000000.cfg'), 'set rcon_password "old"\n', { mode: 0o600 });
  await manager.launch('argv-b');
  assert.deepEqual((await fs.readdir(main)).filter(name => name.startsWith('launch-')), []);
});

test('A2-1 (PR #46 review): without "execing <file>" the transfer is UNKNOWN, not PROVISIONED', async t => {
  const value = await createRconFixture({ printExecing: false, managerOptions: { launchFileWaitMs: 300 } });
  t.after(value.cleanup);
  const { manager, create, setRcon, setMaster, rconService, masterService, store } = value;
  await create('argv-c');
  await setRcon('argv-c', rcon);
  await setMaster('argv-c', master);
  await manager.launch('argv-c');
  assert.equal(rconService.status('argv-c').provisioning, 'UNKNOWN');
  assert.equal((await masterService.status('argv-c')).transfer, 'UNKNOWN');
  const main = path.join(store.get('argv-c').homePath, 'main');
  assert.deepEqual((await fs.readdir(main)).filter(name => name.startsWith('launch-')), [], 'the file is still removed after the timeout');
});

test('PR #112 review: a launch file with only the master token is recorded as launch evidence of the run', async t => {
  const value = await createRconFixture({ printExecing: false, managerOptions: { launchFileWaitMs: 300 } });
  t.after(value.cleanup);
  const { manager, create, setMaster, rconService } = value;
  await create('argv-m');
  await setMaster('argv-m', master);
  const state = await manager.launch('argv-m');
  assert.equal(rconService.status('argv-m').provisioning, 'NOT_CONFIGURED');
  assert.deepEqual([manager.launchedWith('argv-m').runId, manager.launchedWith('argv-m').launchFile], [state.runId, 'UNKNOWN']);
});

test('Phase J (native Linux core 21.2): "execing <file>" on stderr counts as read', async t => {
  const value = await createRconFixture({ printExecing: 'stderr', managerOptions: { launchFileWaitMs: 15_000 } });
  t.after(value.cleanup);
  const { manager, create, setRcon, setMaster, rconService, masterService } = value;
  await create('argv-d');
  await setRcon('argv-d', rcon);
  await setMaster('argv-d', master);
  const started = performance.now();
  await manager.launch('argv-d');
  assert.ok(performance.now() - started < 4_900, 'the start does not wait out the full launch-file timeout');
  assert.equal(rconService.status('argv-d').provisioning, 'PROVISIONED');
  assert.equal((await masterService.status('argv-d')).transfer, 'PROVISIONED');
});

test('Phase J (native Windows core): "execing <file>" only in qconsole.log counts as read', async t => {
  const value = await createRconFixture({ printExecing: 'qconsole', managerOptions: { launchFileWaitMs: 15_000 } });
  t.after(value.cleanup);
  const { manager, create, setRcon, setMaster, rconService, masterService } = value;
  await create('argv-w');
  await setRcon('argv-w', rcon);
  await setMaster('argv-w', master);
  const started = performance.now();
  await manager.launch('argv-w');
  assert.ok(performance.now() - started < 4_900, 'the start does not wait out the full launch-file timeout');
  assert.equal(rconService.status('argv-w').provisioning, 'PROVISIONED');
  assert.equal((await masterService.status('argv-w')).transfer, 'PROVISIONED');
});

// PR #107 review: the client port guard is taken when the core runs, not after the launch-file wait.
test('the client port guard is taken before the launch-file wait ends', async t => {
  const events = [];
  const portGuard = { sync: async (id, value) => { if (value.running) events.push(['sync', Date.now()]); }, release: async () => {}, state: () => 'HELD' };
  const value = await createRconFixture({ printExecing: false, managerOptions: { launchFileWaitMs: 300, portGuard } });
  t.after(value.cleanup);
  const { manager, create, setRcon } = value;
  await create('argv-g');
  await setRcon('argv-g', rcon);
  await manager.launch('argv-g');
  const done = Date.now();
  assert.ok(events.length >= 1);
  // The wait without "execing" lasts 300 ms; the first sync came before it, not at its end.
  assert.ok(done - events[0][1] >= 250, `first guard sync only ${done - events[0][1]} ms before the launch returned`);
  await manager.stop('argv-g');
});
test('plugin access reaches the core through the launch file, only while its plugin is enabled', async t => {
  const { root, manager, children, create, credentialService, setRcon } = await fixture(t);
  await create('argv-p');
  await setRcon('argv-p', rcon);
  await credentialService.set('argv-p', 'sourcebans', { value: JSON.stringify({ url: 'https://bans.example/api', key: 'Bans-Key-99' }), expectedSha256: (await credentialService.status()).sha256 });
  const source = path.join(root, 'sourcebansplugin.dll');
  await fs.writeFile(source, Buffer.concat([Buffer.from('MZ'), Buffer.alloc(4096)]));
  await manager.installPlugin('argv-p', { sourcePath: source });
  const disabled = children.get((await manager.launch('argv-p')).pid);
  assert.equal(disabled.execedSettings.sourcebans_identkey, undefined, 'a disabled plugin gets nothing');
  await manager.stop('argv-p');
  await manager.setPluginEnabled('argv-p', 'sourcebansplugin', true);
  const child = children.get((await manager.launch('argv-p')).pid);
  assert.equal(child.execedSettings.sourcebans_url, 'https://bans.example/api');
  assert.equal(child.execedSettings.sourcebans_identkey, 'Bans-Key-99');
  assert.ok(!child.args.join(' ').includes('Bans-Key-99'));
  assert.ok(child.args.indexOf('+exec') < child.args.indexOf('+loadPlugin'), 'set before the plugin loads');
});
