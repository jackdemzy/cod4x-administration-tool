import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createB3InstanceFixture } from './support/b3-instance-fixture.mjs';
import { InstanceIw4mService } from '../lib/instance-iw4m-service.mjs';
import { createCompanionLock } from '../lib/companion-lock.mjs';
import { iw4mPaths } from '../lib/iw4m-config.mjs';

const TAG = '2026.11.23.2', ACCOUNT = { clientId: 5, password: 'Machine-Pass-42' }, RCON = 'rcon-secret-xyz';
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const environment = {
  check: async () => ({ environment: { dotnetPath: null }, dotnetError: null, runtimes: ['Microsoft.NETCore.App', 'Microsoft.AspNetCore.App'].map(name => ({ name, version: '10.0.16', major: 10, prerelease: false })) }),
  read: async () => ({ dotnetPath: null }),
};
const configEngine = { read: async () => ({ entries: [{ name: 'g_log', value: 'logs/games_mp.log' }, { name: 'g_logsync', value: '1' }] }) };

// Stand-in for Iw4mRuntime: records starts, can delay or fail them.
class FakeRuntime {
  constructor(shared) { this.shared = shared; this.running = false; this.started = []; this.stops = []; }
  async load() {}
  get stateUnknown() { return this.unknown === true; }
  setSecrets(secrets) { this.secrets = secrets; }
  async reconcile() {}
  async health() { return { status: this.running ? 'HEALTHY' : 'DOWN' }; }
  snapshot() { return { status: this.running ? 'RUNNING' : 'STOPPED', running: this.running }; }
  async logs() { return { iw4mLog: 'player 192.168.1.23 joined', output: '', logFile: null }; }
  async start(options) {
    this.shared.active++; this.shared.max = Math.max(this.shared.max, this.shared.active);
    try {
      await sleep(this.shared.delay);
      if (this.shared.startError) throw Object.assign(new Error(this.shared.startError), { code: this.shared.startError });
      this.running = true; this.started.push(options);
      return this.snapshot();
    } finally { this.shared.active--; }
  }
  async restart(options) { this.running = false; return this.start(options); }
  async stop(reason) { this.running = false; this.stops.push(reason); return this.snapshot(); }
}

async function setup(t, ids = ['a']) {
  const f = await createB3InstanceFixture();
  t.after(f.cleanup);
  for (const id of ids) {
    await f.create(id);
    await f.setRcon(id, RCON);
    await f.store.setIw4mInstalledTag(id, TAG);
    await f.store.setIw4m(id, { enabled: false, port: 1700 + ids.indexOf(id), whitelist: [] });
  }
  const status = await f.credentialService.status();
  await f.credentialService.setIw4mAccount(ids[0], { account: ACCOUNT, expectedSha256: status.sha256 });
  const shared = { delay: 0, active: 0, max: 0, startError: null, reachable: true };
  const events = [], runtimes = new Map();
  const companion = createCompanionLock();
  const service = new InstanceIw4mService({
    store: f.store, credentials: f.credentialService, environment, configEngine, companion, b3: f.b3Service, portCheck: async () => true, serverReachable: async () => shared.reachable,
    onEvent: event => events.push(event), runtimeFactory: options => { const runtime = new FakeRuntime(shared); runtimes.set(options.instanceId, runtime); return runtime; },
    apiFactory: () => ({ query: async name => (name === 'unban' ? { unbanned: true } : [{ clientId: 7, name: 'bob', ip: '192.168.1.23', guid: '1234567890' }]) }),
  });
  f.b3Service.companionLock = companion;
  f.b3Service.iw4m = service;
  const file = id => iw4mPaths(f.store.get(id)).settings;
  return { ...f, service, shared, events, runtimes, file };
}

test('start writes the settings inside the vault scope and hands the secrets to the runtime', async t => {
  const { service, runtimes, file, store } = await setup(t);
  assert.equal((await service.start('a')).runtime.status, 'RUNNING');
  const document = JSON.parse(await fs.readFile(file('a'), 'utf8'));
  assert.equal(document.Servers[0].Password, RCON);
  assert.equal(document.Servers[0].Port, store.get('a').port);
  assert.equal(document.Webfront.BindUrl, 'http://0.0.0.0:1700');
  if (process.platform !== 'win32') assert.equal((await fs.stat(file('a'))).mode & 0o077, 0); // Windows has no POSIX modes
  assert.deepEqual(runtimes.get('a').started[0].secrets, [RCON, ACCOUNT.password]);
});

test('a failed start restores the previous settings file, or removes it when there was none', async t => {
  const { service, shared, file } = await setup(t);
  shared.startError = 'IW4M_START_TIMEOUT';
  await assert.rejects(service.start('a'), { code: 'IW4M_START_TIMEOUT' });
  await assert.rejects(fs.access(file('a')));
  await fs.mkdir(file('a').replace(/[\\/][^\\/]+$/, ''), { recursive: true });
  await fs.writeFile(file('a'), '{"Id":"keep"}');
  await assert.rejects(service.start('a'), { code: 'IW4M_START_TIMEOUT' });
  assert.equal(await fs.readFile(file('a'), 'utf8'), '{"Id":"keep"}');
});

test('a locked vault fails the start without a file, and an unreachable game server before any file or spawn', async t => {
  const { service, shared, runtimes, credentialService, file } = await setup(t);
  shared.reachable = false;
  await assert.rejects(service.start('a'), { code: 'IW4M_SERVER_UNREACHABLE' });
  assert.equal(runtimes.get('a').started.length, 0);
  await assert.rejects(fs.access(file('a')));
  shared.reachable = true;
  credentialService.lock();
  await assert.rejects(service.start('a'), { code: 'VAULT_LOCKED' });
  await assert.rejects(fs.access(file('a')));
  // A runtime's own IW4M_SERVER_UNREACHABLE passes through unchanged.
  await credentialService.unlock('Disposable rcon fixture passphrase!');
  shared.startError = 'IW4M_SERVER_UNREACHABLE';
  await assert.rejects(service.start('a'), { code: 'IW4M_SERVER_UNREACHABLE' });
});

test('start refuses a port of another instance, a missing install and B3, and changes need a stopped IW4MAdmin', async t => {
  const { service, store, setRcon } = await setup(t, ['a', 'b']);
  await store.setIw4m('b', { enabled: true, port: 1750, whitelist: [] });
  await store.setIw4m('a', { enabled: false, port: 1750, whitelist: [] });
  await assert.rejects(service.start('a'), { code: 'IW4M_PORT_IN_USE' });
  await store.setIw4m('a', { enabled: false, port: 1700, whitelist: [] });
  await store.setIw4mInstalledTag('a', null);
  await assert.rejects(service.start('a'), { code: 'IW4M_NOT_INSTALLED' });
  await assert.rejects(service.update('a'), { code: 'IW4M_NOT_INSTALLED' });
  await store.setIw4mInstalledTag('a', TAG);
  await setRcon('a', RCON);
  service.b3 = { isRunning: async () => true };
  await assert.rejects(service.start('a'), { code: 'IW4M_B3_CONFLICT' });
  service.b3 = null;
  await service.start('a');
  await assert.rejects(service.setSettings('a', { enabled: false, port: 1700, whitelist: [] }), { code: 'IW4M_RUNNING' });
  await assert.rejects(service.install('a'), { code: 'IW4M_RUNNING' });
});

test('B3 and IW4MAdmin starting at the same time on one instance: exactly one process starts', async t => {
  const { service, shared, b3Service } = await setup(t);
  shared.delay = 50;
  const results = await Promise.allSettled([service.start('a'), b3Service.start('a')]);
  const codes = results.map(result => (result.status === 'rejected' ? result.reason.code : 'started'));
  assert.equal(codes.filter(code => code === 'started').length, 1);
  assert.ok(codes.includes('IW4M_B3_CONFLICT') || codes.includes('B3_IW4M_CONFLICT'));
});

test('B3 start with IW4MAdmin enabled fails B3_IW4M_CONFLICT; different instances start in parallel', async t => {
  const { service, shared, store, b3Service } = await setup(t, ['a', 'b']);
  await store.setIw4m('a', { enabled: true, port: 1700, whitelist: [] });
  await assert.rejects(b3Service.start('a'), { code: 'B3_IW4M_CONFLICT' });
  await store.setIw4m('a', { enabled: false, port: 1700, whitelist: [] });
  shared.delay = 1000; // long enough that both starts overlap on a slow Windows runner
  await Promise.all([service.start('a'), service.start('b')]);
  assert.equal(shared.max, 2);
});

test('status shows the configured exposure port, and unban audits ids only', async t => {
  const { service, events } = await setup(t);
  const status = await service.status('a');
  assert.deepEqual([status.exposure, status.heartbeat, status.installedTag, status.account?.clientId], [{ bindAll: true, port: 1700 }, 'iw4madmin-default', TAG, 5]);
  await service.unban('a', 7, 'evading from 192.168.1.23', 'rafiki');
  const entry = events.find(event => event.event === 'iw4m.unbanned');
  assert.deepEqual(entry, { event: 'iw4m.unbanned', instanceId: 'a', actor: 'rafiki', clientId: 7 });
  assert.doesNotMatch(JSON.stringify(events), /192\.168|evading|Machine-Pass|rcon-secret/);
});

test('query and logs mask player data without full access; the config view hides secrets', async t => {
  const { service, file } = await setup(t);
  assert.equal((await service.query('a', 'players', { search: 'bob' }))[0].ip, '192.168.1.x');
  assert.equal((await service.query('a', 'players', { search: 'bob' }, { full: true }))[0].ip, '192.168.1.23');
  assert.doesNotMatch((await service.logs('a')).iw4mLog, /192\.168\.1\.23/);
  await service.start('a');
  const { config } = await service.config('a');
  assert.doesNotMatch(JSON.stringify(config), /rcon-secret/);
  assert.equal(JSON.parse(await fs.readFile(file('a'), 'utf8')).Servers[0].Password, RCON);
});

test('install, update and rollback run through the injected installer and are audited by id and tag', async t => {
  const { service, events } = await setup(t);
  const calls = [];
  const dotnet = [];
  service.installFn = async options => { dotnet.push(options.bootstrapOptions.dotnetPath); calls.push([options.running, options.gameLogFile.endsWith('games_mp.log')]); return { tag: TAG, pointId: 'p1' }; };
  service.rollbackFn = async options => { calls.push(options.pointId); return { restored: true }; };
  await service.install('a', 'rafiki');
  await service.update('a', 'rafiki');
  await service.rollback('a', 'p1', 'rafiki');
  assert.deepEqual(calls, [[false, true], [false, true], 'p1']);
  assert.deepEqual(dotnet, ['dotnet', 'dotnet']); // the bootstrap uses the configured .NET path (default: PATH)
  assert.deepEqual(events.map(event => [event.event, event.tag ?? event.pointId]), [['iw4m.installed', TAG], ['iw4m.updated', TAG], ['iw4m.rolled_back', 'p1']]);
  service.environment = { ...environment, read: async () => ({ dotnetPath: '/opt/dotnet/dotnet' }) };
  await service.install('a', 'rafiki');
  assert.equal(dotnet.at(-1), '/opt/dotnet/dotnet');
});

test('isRunning (delete guard) is true only for a live process, and start/stop are audited with the actor', async t => {
  const { service, events } = await setup(t);
  assert.equal(await service.isRunning('a'), false);
  await service.start('a', 'op');
  assert.equal(await service.isRunning('a'), true);
  await service.stop('a', 'op');
  assert.equal(await service.isRunning('a'), false);
  const audited = events.filter(entry => /\.requested$/.test(entry.event));
  assert.deepEqual(audited.map(entry => [entry.event, entry.actor]), [['iw4m.start.requested', 'op'], ['iw4m.stop.requested', 'op']]);
});

test('archive waits for an IW4MAdmin start in preflight (companion lock)', async t => {
  const { service, shared, manager } = await setup(t);
  if (!manager?.archive) return t.skip('fixture has no manager');
  shared.delay = 100;
  manager.iw4mService = service;
  const start = service.start('a');
  await sleep(10);
  const order = [];
  await Promise.all([start.then(() => order.push('start')), manager.archive('a').catch(() => {}).then(() => order.push('archive'))]);
  assert.deepEqual(order, ['start', 'archive']);
});

test('API calls fail VAULT_LOCKED once the vault is locked, even with a cached session', async t => {
  const { service, credentialService } = await setup(t);
  await service.query('a', 'privileged');
  credentialService.lock();
  await assert.rejects(service.query('a', 'privileged'), { code: 'VAULT_LOCKED' });
  await assert.rejects(service.unban('a', 7, 'x', 'op'), { code: 'VAULT_LOCKED' });
});

test('logs refresh the redaction secrets of a runtime that was built while the vault was locked', async t => {
  const { service, runtimes } = await setup(t);
  await service.logs('a');
  assert.deepEqual(runtimes.get('a').secrets, [RCON, ACCOUNT.password]);
});

test('an unknown runtime state counts as busy for the delete guard and for changes', async t => {
  const { service, runtimes } = await setup(t);
  await service.status('a');
  runtimes.get('a').unknown = true;
  assert.equal(await service.isRunning('a'), true);
  await assert.rejects(service.setSettings('a', { enabled: false, port: 1700, whitelist: [] }), { code: 'IW4M_RUNNING' });
});

test('stop is refused while the runtime state is unknown, and an unreadable B3 state blocks the start', async t => {
  const { service, runtimes, b3Service } = await setup(t);
  await service.status('a');
  runtimes.get('a').unknown = true;
  await assert.rejects(service.stop('a'), { code: 'IW4M_INSPECTION_FAILED' });
  runtimes.get('a').unknown = false;
  b3Service.stateUnknown = async () => true;
  await assert.rejects(service.start('a'), { code: 'IW4M_B3_CONFLICT' });
});

test('status reports UNKNOWN for an unknown runtime state, and update rechecks the tag under the lock', async t => {
  const { service, runtimes, store } = await setup(t);
  await service.status('a');
  runtimes.get('a').unknown = true;
  assert.equal((await service.status('a')).runtime.status, 'UNKNOWN');
  runtimes.get('a').unknown = false;
  await store.setIw4mInstalledTag('a', null);
  await assert.rejects(service.update('a'), { code: 'IW4M_NOT_INSTALLED' });
});
