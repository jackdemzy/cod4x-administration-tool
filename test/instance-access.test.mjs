import test from 'node:test';
import assert from 'node:assert/strict';
import { allowedInstances, parseInstances, storedInstances, createInstanceScope } from '../lib/instance-access.mjs';

const users = { admin: { role: 'admin', instances: [] }, free: { role: 'operator' }, all: { role: 'operator', instances: null }, a: { role: 'operator', instances: ['alpha', 'rmt_beta'] }, none: { role: 'operator', instances: [] }, broken: { role: 'operator', instances: 'alpha' } };

test('allowedInstances: admin and missing list see all, an empty or broken list sees none', () => {
  assert.equal(allowedInstances(users.admin), null);
  assert.equal(allowedInstances(users.free), null);
  assert.equal(allowedInstances(users.all), null);
  assert.deepEqual(allowedInstances(users.none), []);
  assert.deepEqual(allowedInstances(users.broken), []);
  assert.deepEqual(allowedInstances(null), []);
});

test('parseInstances accepts null or a list of valid ids only; storedInstances keeps an array an array', () => {
  assert.equal(parseInstances(null), null);
  assert.deepEqual(parseInstances(['a', 'a', 'rmt_b']), ['a', 'rmt_b']);
  for (const bad of [undefined, 'a', {}, [1], ['../x'], ['a b'], Array(101).fill('a')]) assert.equal(parseInstances(bad), undefined);
  assert.deepEqual(storedInstances(['a', 5, '../x']), ['a']);
  assert.deepEqual(storedInstances(['../x']), []);
  assert.equal(storedInstances(undefined), null);
});

function run(username, method, path, { globalWrites = true, body } = {}) {
  const out = { denied: null, nexted: false };
  const res = { json(value) { out.body = value; return this; } };
  const req = { method, path };
  const mw = createInstanceScope({ session: () => username && { username }, user: name => users[name], onDeny: (_r, _s, id) => { out.denied = id ?? 'global'; }, globalWrites });
  mw(req, res, () => { out.nexted = true; if (body) res.json(body); });
  return out;
}

test('scope: restricted users reach only their servers (local, monitor and remote paths)', () => {
  assert.equal(run('a', 'POST', '/instances/alpha/start').nexted, true);
  assert.equal(run('a', 'GET', '/monitor/instances/alpha/history').nexted, true);
  assert.equal(run('a', 'POST', '/remote-instances/beta/restart').nexted, true);
  assert.equal(run('a', 'POST', '/instances/other/start').denied, 'other');
  assert.equal(run('a', 'GET', '/monitor/instances/other/events').denied, 'other');
  assert.equal(run('a', 'GET', '/remote-instances/alpha').denied, 'rmt_alpha');
  assert.equal(run('a', 'GET', '/instances/%zz').denied, '%zz');
  assert.equal(run('none', 'GET', '/instances/alpha').denied, 'alpha');
  assert.equal(run('a', 'POST', '/Instances/other/start').denied, 'other', 'Express routes ignore case');
  assert.equal(run('a', 'GET', '/MONITOR/instances/other/history').denied, 'other');
  assert.equal(run('a', 'GET', '/Remote-Instances/alpha').denied, 'rmt_alpha');
  assert.equal(run('a', 'GET', '/Players').denied, 'global');
  assert.equal(run('broken', 'GET', '/instances/alpha').denied, 'alpha');
});

test('scope: admin, unrestricted users and anonymous requests pass untouched', () => {
  for (const name of ['admin', 'free', 'all']) assert.equal(run(name, 'POST', '/instances/anything/start').nexted, true);
  assert.equal(run(null, 'POST', '/instances/anything/start').nexted, true); // the route answers 401
  assert.equal(run('a', 'POST', '/instances/anything/start').nexted, false);
});

test('scope: lists are filtered, global writes are refused only where asked', () => {
  const body = { instances: [{ id: 'alpha' }, { id: 'other' }], root: 'x' };
  assert.deepEqual(run('a', 'GET', '/instances', { body }).body, { instances: [{ id: 'alpha' }], root: 'x' });
  assert.deepEqual(run('a', 'GET', '/remote-instances', { body: { instances: [{ id: 'beta' }, { id: 'alpha' }] } }).body.instances, [{ id: 'beta' }]);
  assert.deepEqual(run('a', 'GET', '/monitor/overview', { body: { ok: true, monitor: { host: 1, instances: [{ id: 'rmt_beta' }, { id: 'other' }] } } }).body.monitor, { host: 1, instances: [{ id: 'rmt_beta' }] });
  assert.deepEqual(run('none', 'GET', '/instances', { body }).body.instances, []);
  assert.equal(run('a', 'POST', '/runtime/start').denied, 'global');
  assert.equal(run('a', 'POST', '/instances').denied, 'global');
  for (const [method, path] of [['GET', '/players'], ['GET', '/players/abc'], ['GET', '/bans'], ['POST', '/bans'], ['POST', '/bans/1/revoke']]) assert.equal(run('a', method, path).denied, 'global', `${method} ${path}`);
  assert.equal(run('free', 'GET', '/players').nexted, true);
  assert.equal(run('a', 'POST', '/auth/logout').nexted, true);
  assert.equal(run('a', 'GET', '/runtime/status').nexted, true);
  assert.equal(run('a', 'POST', '/login', { globalWrites: false }).nexted, true);
});

test('remote gateway: a restricted user reaches only their servers (monitor and actions)', async t => {
  const fs = await import('node:fs/promises'), os = await import('node:os'), path = await import('node:path');
  const { createRemoteGateway, listenRemoteGateway } = await import('../lib/remote-gateway.mjs');
  const { RemoteSessions } = await import('../lib/remote-sessions.mjs');
  const { LoginThrottle } = await import('../lib/login-throttle.mjs');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cod4x-scope-gw-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const accounts = { a: { username: 'a', role: 'operator', instances: ['alpha'], remoteAccess: true, totpEnabled: true }, free: { username: 'free', role: 'operator', remoteAccess: true, totpEnabled: true } };
  const said = [];
  const app = createRemoteGateway({
    login: async ({ username }) => accounts[username] || null,
    verifySecondFactor: async () => ({ ok: true, method: 'totp' }),
    hasPermission: () => true,
    monitor: { overview: async () => ({ instances: [{ id: 'alpha' }, { id: 'beta' }] }), history: async id => ({ id }), events: async () => ({ events: [] }) },
    sessions: new RemoteSessions(), throttle: new LoginThrottle(), policy: () => ({ proxy: false }), staticDir: dir,
    actions: { allowed: () => true, players: async () => ({ players: [] }), say: async id => { said.push(id); return { said: true }; }, kick: async () => ({}), restart: async () => ({}), notify: () => {} },
    scope: session => createInstanceScope({ session, user: name => accounts[name], globalWrites: false, onDeny: (_req, res, id) => res.status(403).json({ ok: false, code: 'INSTANCE_ACCESS_DENIED', instanceId: id }) }),
  });
  const server = await listenRemoteGateway(app, { host: '127.0.0.1', port: 0 });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const login = async username => (await fetch(`${base}/remote/api/login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ username, password: 'x', code: '123456' }) })).headers.get('set-cookie').split(';')[0];
  const get = async (cookie, route) => { const r = await fetch(base + route, { headers: { cookie } }); return { status: r.status, json: await r.json().catch(() => null) }; };
  const a = await login('a'), free = await login('free');
  assert.deepEqual((await get(a, '/remote/api/monitor/overview')).json.monitor.instances, [{ id: 'alpha' }]);
  assert.equal((await get(free, '/remote/api/monitor/overview')).json.monitor.instances.length, 2);
  assert.equal((await get(a, '/remote/api/monitor/instances/alpha/history')).status, 200);
  const denied = await get(a, '/remote/api/monitor/instances/beta/history');
  assert.equal(denied.status, 403); assert.equal(denied.json.code, 'INSTANCE_ACCESS_DENIED');
  assert.equal((await get(free, '/remote/api/monitor/instances/beta/history')).status, 200);
  const say = await fetch(`${base}/remote/api/instances/beta/say`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base, cookie: a }, body: JSON.stringify({ text: 'hi' }) });
  assert.equal(say.status, 403);
  for (const route of ['/remote/api/monitor/instances/%62eta/history', '/remote/api/monitor/instances/beta/history/', '/remote/api/Monitor/Instances/beta/history', '/remote/api//monitor/instances/beta/history']) {
    const response = await get(a, route);
    assert.notEqual(response.status, 200, route);
  }
  for (const route of ['/remote/api/instances/%62eta/say', '/remote/api/Instances/beta/say']) {
    const response = await fetch(base + route, { method: 'POST', headers: { 'content-type': 'application/json', origin: base, cookie: a }, body: JSON.stringify({ text: 'hi' }) });
    assert.notEqual(response.status, 200, route);
  }
  assert.deepEqual(said, [], 'the action never ran');
});
