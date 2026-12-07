import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { LoginThrottle } from '../lib/login-throttle.mjs';
import { readThrottleState, throttleStateWriter } from '../lib/throttle-state.mjs';

// Native security check 2026-12-07, low finding 4: the brakes survive a restart.
test('snapshot and restore keep a lock and the failures inside the window, and drop what ran out', () => {
  let now = 1_000_000_000;
  const first = new LoginThrottle({ maxFailures: 3, windowMs: 60_000, lockMs: 120_000, now: () => now });
  for (let i = 0; i < 3; i++) first.fail('loopback|owner');
  first.fail('loopback|other');
  const second = new LoginThrottle({ maxFailures: 3, windowMs: 60_000, lockMs: 120_000, now: () => now });
  assert.equal(second.restore(JSON.parse(JSON.stringify(first.snapshot()))), 2);
  assert.equal(second.check('loopback|owner').locked, true);
  second.fail('loopback|other'); second.fail('loopback|other');
  assert.equal(second.check('loopback|other').locked, true, 'restored failures still count');
  now += 121_000;
  assert.equal(second.check('loopback|owner').locked, false);
  assert.deepEqual(second.snapshot(), []);
});

test('restore never trusts a lock longer than configured, nor malformed entries', () => {
  const now = 5_000_000;
  const throttle = new LoginThrottle({ lockMs: 60_000, now: () => now });
  assert.equal(throttle.restore([['a', { failures: [], lockedUntil: now + 10 * 365 * 864e5 }], ['b', null], [7, {}], 'x', ['c', { failures: ['x', Infinity], lockedUntil: 'y' }]]), 1);
  assert.equal(throttle.check('a').retryAfterMs, 60_000);
  assert.equal(throttle.restore('nonsense'), 0);
});

test('onChange fires on a failure and on a success that cleared an entry, not otherwise', () => {
  let changes = 0;
  const throttle = new LoginThrottle({ onChange: () => { changes++; } });
  throttle.succeed('none');
  assert.equal(changes, 0);
  throttle.fail('k');
  throttle.succeed('k');
  assert.equal(changes, 2);
  const broken = new LoginThrottle({ onChange: () => { throw new Error('x'); } });
  assert.doesNotThrow(() => broken.fail('k'));
});

test('the state file is written 0600, collapses parallel saves, and a damaged file reads as empty', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cod4x-throttle-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const file = path.join(root, 'security', 'auth-throttle.json');
  const login = new LoginThrottle({ maxFailures: 2 });
  const save = throttleStateWriter(file, { login });
  login.fail('loopback|owner'); login.fail('loopback|owner');
  await Promise.all([save(), save(), save()]);
  const state = await readThrottleState(file);
  assert.equal(state.login.length, 1);
  if (process.platform !== 'win32') assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
  assert.deepEqual((await fs.readdir(path.dirname(file))).sort(), ['auth-throttle.json'], 'no temporary file left');
  await fs.writeFile(file, '{');
  assert.deepEqual(await readThrottleState(file), {});
  assert.deepEqual(await readThrottleState(path.join(root, 'missing.json')), {});
  const errors = [];
  const failing = throttleStateWriter(path.join(file, 'not-a-dir', 'x.json'), { login }, { onError: error => errors.push(error.code) });
  await failing();
  assert.equal(errors.length, 1);
});

// Codex review of #117: an unauthenticated caller must not grow the state file with huge user names
// (or forwarded client addresses), and the remote gateway's proxy and per-user brakes persist too.
test('throttle keys stay short however long the user name or client is, and stay distinct and stable', () => {
  const long = 'x'.repeat(60_000);
  const key = LoginThrottle.key('loopback', long);
  assert.ok(key.length <= 200, `key length ${key.length}`);
  assert.equal(key, LoginThrottle.key('loopback', long.toUpperCase()), 'case still folded');
  assert.notEqual(key, LoginThrottle.key('loopback', `${long}y`));
  assert.ok(LoginThrottle.key(`remote:${'1'.repeat(20_000)}`, 'owner').length <= 200);
  assert.equal(LoginThrottle.key('loopback', ' Owner '), 'loopback|owner', 'short keys unchanged');
  const throttle = new LoginThrottle();
  throttle.fail(key);
  assert.ok(JSON.stringify(throttle.snapshot()).length < 500);
});

test('the backend persists the remote gateway proxy and per-user brakes as well', async () => {
  const server = await fs.readFile(new URL('../installer-server.mjs', import.meta.url), 'utf8');
  assert.match(server, /throttleStateWriter\(THROTTLE_STATE_FILE, \{ login: loginThrottle, vault: vaultThrottle, remoteProxy: remoteProxyThrottle, remoteUser: remoteUserThrottle \}/);
  assert.match(server, /proxyThrottle: remoteProxyThrottle, userThrottle: remoteUserThrottle/);
  for (const name of ['login', 'vault', 'remoteProxy', 'remoteUser']) assert.ok(server.includes(`.restore(stored.${name})`), name);
});

test('the remote gateway answers a failed login only after the brake state is stored', async t => {
  const { createRemoteGateway, listenRemoteGateway } = await import('../lib/remote-gateway.mjs');
  const { RemoteSessions } = await import('../lib/remote-sessions.mjs');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cod4x-gw-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const events = [];
  let release;
  const app = createRemoteGateway({
    login: async () => null, verifySecondFactor: async () => ({ ok: false }), hasPermission: () => false,
    monitor: { overview: async () => ({ instances: [] }), history: async () => ({}), events: async () => ({ events: [] }) },
    sessions: new RemoteSessions(), staticDir: dir, policy: () => ({ proxy: false }),
    persistThrottles: () => new Promise(resolve => { events.push('persist-started'); release = () => { events.push('persist-done'); resolve(); }; }),
  });
  const server = await listenRemoteGateway(app, { host: '127.0.0.1', port: 0 });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const answer = fetch(`${base}/remote/api/login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ username: 'op', password: 'wrong-password-123' }) }).then(response => { events.push('answered'); return response; });
  for (const deadline = Date.now() + 3000; !release; ) {
    assert.ok(Date.now() < deadline, `the gateway never stored the brake state (${events.join(', ')})`);
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  await new Promise(resolve => setTimeout(resolve, 100));
  assert.deepEqual(events, ['persist-started'], 'no answer while the state is being written');
  release();
  assert.equal((await answer).status, 401);
  assert.deepEqual(events, ['persist-started', 'persist-done', 'answered']);
});
