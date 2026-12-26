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
  assert.deepEqual(run('a', 'GET', '/monitor/overview', { body: { instances: [{ id: 'rmt_beta' }, { id: 'other' }] } }).body.instances, [{ id: 'rmt_beta' }]);
  assert.deepEqual(run('none', 'GET', '/instances', { body }).body.instances, []);
  assert.equal(run('a', 'POST', '/runtime/start').denied, 'global');
  assert.equal(run('a', 'POST', '/instances').denied, 'global');
  assert.equal(run('a', 'POST', '/auth/logout').nexted, true);
  assert.equal(run('a', 'GET', '/runtime/status').nexted, true);
  assert.equal(run('a', 'POST', '/login', { globalWrites: false }).nexted, true);
});
