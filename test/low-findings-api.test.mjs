import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';

// Native security check 2026-12-07, low findings 2, 3, 4 and 6 on the real backend.
import { backend, DESKTOP_TOKEN, password } from './support/security-backend.mjs';

test('finding 2: in the desktop app only the window with the per-launch secret creates the first administrator', { timeout: 60000 }, async t => {
  const { call } = await backend(t);
  const body = { username: 'intruder', password: password() };
  const plain = await call('/api/auth/init', { body, headers: { 'X-COD4X-Desktop': '' } });
  assert.equal(plain.status, 403, 'a local process without the secret');
  assert.equal(plain.json.code, 'INIT_DESKTOP_REQUIRED');
  const wrong = await call('/api/auth/init', { body, headers: { 'X-COD4X-Desktop': 'e'.repeat(64) } });
  assert.equal(wrong.status, 403, 'a wrong secret');
  assert.equal((await call('/api/auth/status')).json.initialized, false);
  const desktop = await call('/api/auth/init', { body: { username: 'owner', password: password() }, headers: { 'X-COD4X-Desktop': DESKTOP_TOKEN } });
  assert.equal(desktop.status, 201);
});

test('finding 2: a backend without the desktop app (browser, dev server, scripts) keeps its first run on loopback', { timeout: 60000 }, async t => {
  const { call } = await backend(t, { COD4X_DESKTOP_CLIENT_TOKEN: '' });
  const created = await call('/api/auth/init', { body: { username: 'owner', password: password() }, headers: { 'X-COD4X-Desktop': '' } });
  assert.equal(created.status, 201);
});

test('findings 3 and 4: failed vault unlocks are braked, and both brakes survive a restart', { timeout: 120000 }, async t => {
  const { call, root, restart } = await backend(t);
  const secret = password();
  const admin = (await call('/api/auth/init', { body: { username: 'owner', password: secret } })).json.token;
  const passphrase = `vault-${password()}`;
  assert.equal((await call('/api/credentials/vault/initialize', { body: { passphrase }, token: admin })).status, 201);
  for (let attempt = 1; attempt <= 10; attempt++) {
    const failed = await call('/api/credentials/vault/unlock', { body: { passphrase: `wrong-${attempt}-${password()}` }, token: admin });
    assert.equal(failed.status, 400, `attempt ${attempt}`);
    assert.equal(failed.json.code, 'VAULT_UNLOCK_FAILED');
  }
  const locked = await call('/api/credentials/vault/unlock', { body: { passphrase }, token: admin });
  assert.equal(locked.status, 429, 'locked even for the right passphrase');
  assert.equal(locked.json.code, 'VAULT_UNLOCK_LOCKED');
  assert.ok(Number(locked.headers.get('retry-after')) > 0);
  for (let attempt = 1; attempt <= 10; attempt++) await call('/api/auth/login', { body: { username: 'owner', password: `wrong-${attempt}` } });
  assert.equal((await call('/api/auth/login', { body: { username: 'owner', password: secret } })).status, 429);

  const state = path.join(root, 'data', 'data', 'security', 'auth-throttle.json');
  const stored = await fs.readFile(state, 'utf8');
  assert.ok(!stored.includes(secret) && !stored.includes(passphrase), 'no secret in the state file');
  if (process.platform !== 'win32') assert.equal((await fs.stat(state)).mode & 0o777, 0o600);

  await restart();
  const again = (await call('/api/auth/login', { body: { username: 'owner', password: secret } }));
  assert.equal(again.status, 429, 'the login lock survives a restart');
  assert.equal(again.json.code, 'LOGIN_LOCKED');
});

test('finding 4: a damaged throttle state file does not stop the backend', { timeout: 60000 }, async t => {
  const { call, root, restart } = await backend(t);
  await fs.mkdir(path.join(root, 'data', 'data', 'security'), { recursive: true });
  await fs.writeFile(path.join(root, 'data', 'data', 'security', 'auth-throttle.json'), '{ not json');
  await restart();
  assert.equal((await call('/api/auth/init', { body: { username: 'owner', password: password() } })).status, 201);
});

test('finding 6: the API sends protective headers and no X-Powered-By', { timeout: 60000 }, async t => {
  const { call } = await backend(t);
  for (const route of ['/api/auth/status', '/api/does-not-exist']) {
    const { headers } = await call(route);
    assert.equal(headers.get('x-powered-by'), null, route);
    assert.equal(headers.get('x-content-type-options'), 'nosniff', route);
    assert.equal(headers.get('x-frame-options'), 'DENY', route);
    assert.equal(headers.get('referrer-policy'), 'no-referrer', route);
    assert.match(headers.get('content-security-policy') || '', /frame-ancestors 'none'/, route);
    assert.match(headers.get('content-security-policy') || '', /default-src 'none'/, route);
  }
});
