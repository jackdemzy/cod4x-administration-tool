import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { backend, password } from './support/security-backend.mjs';

// Repository audit 2027-01-01, findings 1 to 4: account files, unknown roles, audit trail of a restricted user.
const login = (call, username, secret) => call('/api/auth/login', { body: { username, password: secret } });

async function setup(t) {
  const api = await backend(t);
  const ownerPassword = password(), secret = password();
  const owner = (await api.call('/api/auth/init', { body: { username: 'owner', password: ownerPassword } })).json.token;
  assert.equal((await api.call('/api/users', { body: { username: 'helper', password: secret, role: 'operator' }, token: owner })).status, 201);
  const config = path.join(api.root, 'data', 'config');
  return { ...api, owner, ownerPassword, secret, usersFile: path.join(config, 'users.json'), ownerFile: path.join(config, 'auth-user.json') };
}

for (const [label, file, damage] of [
  ['users.json with broken JSON', 'usersFile', text => `${text}}`],
  ['users.json without a user list', 'usersFile', () => '{"version":1}'],
  ['users.json with one invalid account', 'usersFile', text => text.replace('"helper"', '"h"')],
  ['auth-user.json with broken JSON', 'ownerFile', text => `${text}}`],
]) {
  test(`a damaged account file stops the start and stays untouched: ${label}`, { timeout: 60000 }, async t => {
    const api = await setup(t);
    const target = api[file], damaged = damage(await fs.readFile(target, 'utf8'));
    await fs.writeFile(target, damaged);
    await assert.rejects(api.restart(), /cannot be read/);
    assert.equal(await fs.readFile(target, 'utf8'), damaged);
  });
}

test('account files saved with a byte order mark still load', { timeout: 60000 }, async t => {
  const api = await setup(t);
  for (const file of [api.usersFile, api.ownerFile]) await fs.writeFile(file, `\uFEFF${await fs.readFile(file, 'utf8')}`);
  await api.restart();
  assert.equal((await login(api.call, 'helper', api.secret)).status, 200);
  assert.equal((await login(api.call, 'owner', api.ownerPassword)).status, 200);
});

test('a role this version does not know gets the weakest rights, a record without a role stays admin', { timeout: 60000 }, async t => {
  const api = await setup(t);
  const stored = JSON.parse(await fs.readFile(api.usersFile, 'utf8'));
  stored.users.find(user => user.username === 'helper').role = 'moderator';
  delete stored.users.find(user => user.username === 'owner').role;
  await fs.writeFile(api.usersFile, JSON.stringify(stored));
  await api.restart();
  assert.equal((await login(api.call, 'helper', api.secret)).json.user.role, 'monitor');
  assert.equal((await login(api.call, 'owner', api.ownerPassword)).json.user.role, 'admin');
});

test('a user restricted to some servers cannot read the audit trail of all servers', { timeout: 60000 }, async t => {
  const api = await setup(t);
  assert.equal((await api.call('/api/users/helper', { method: 'PATCH', body: { role: 'viewer', instances: ['server-a'] }, token: api.owner })).status, 200);
  const helper = (await login(api.call, 'helper', api.secret)).json.token;
  for (const route of ['/api/audit', '/api/audit/persistent', '/api/AUDIT/checkpoint']) {
    const refused = await api.call(route, { token: helper });
    assert.equal(refused.status, 403, route);
    assert.equal(refused.json.code, 'INSTANCE_ACCESS_DENIED', route);
  }
  assert.equal((await api.call('/api/audit', { token: api.owner })).status, 200);
});

test('a failed write of the first administrator can be retried without a restart', { timeout: 60000 }, async t => {
  const api = await backend(t);
  const file = path.join(api.root, 'data', 'config', 'auth-user.json');
  await fs.mkdir(file, { recursive: true }); // a folder in the way makes the write fail
  const body = { username: 'owner', password: password() };
  assert.equal((await api.call('/api/auth/init', { body })).status, 500);
  await fs.rmdir(file);
  assert.equal((await api.call('/api/auth/init', { body })).status, 201);
});
