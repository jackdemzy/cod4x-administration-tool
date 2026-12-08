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

// Codex review of #117: behind a reverse proxy on the same machine every request has a loopback peer.
test('finding 2: forwarded requests and foreign host names never create the first administrator; a setup token can be required', { timeout: 60000 }, async t => {
  const { call } = await backend(t, { COD4X_DESKTOP_CLIENT_TOKEN: '' });
  const body = { username: 'intruder', password: password() };
  for (const headers of [{ 'X-Forwarded-For': '203.0.113.9' }, { Forwarded: 'for=203.0.113.9' }, { 'X-Real-IP': '203.0.113.9' }, { Via: '1.1 proxy' }]) {
    const refused = await call('/api/auth/init', { body, headers: { 'X-COD4X-Desktop': '', ...headers } });
    assert.equal(refused.status, 403, JSON.stringify(headers));
    assert.equal(refused.json.code, 'INIT_LOCAL_ONLY');
  }
  assert.equal((await call('/api/auth/status')).json.initialized, false);
  const token = 'setup-token-for-the-proxy-0123456789';
  const proxied = await backend(t, { COD4X_DESKTOP_CLIENT_TOKEN: '', COD4X_SETUP_TOKEN: token });
  const preflight = await proxied.call('/api/auth/init', { method: 'OPTIONS', headers: { Origin: proxied.url, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type,x-cod4x-setup-token' } });
  assert.match(preflight.headers.get('access-control-allow-headers') || '', /X-COD4X-Setup-Token/i, 'a browser may send the setup token');
  const missing = await proxied.call('/api/auth/init', { body, headers: { 'X-COD4X-Desktop': '' } });
  assert.equal(missing.status, 403);
  assert.equal(missing.json.code, 'INIT_SETUP_TOKEN_REQUIRED');
  assert.equal((await proxied.call('/api/auth/init', { body, headers: { 'X-COD4X-Desktop': '', 'X-COD4X-Setup-Token': `${token}x` } })).status, 403);
  assert.equal((await proxied.call('/api/auth/init', { body: { username: 'owner', password: password() }, headers: { 'X-COD4X-Desktop': '', 'X-COD4X-Setup-Token': token } })).status, 201);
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

import { firstRunRefusal } from '../lib/local-origin-policy.mjs';

test('finding 2: the first-run policy checks the Host name as well as the peer', () => {
  const decide = (headers, peer = 'loopback') => firstRunRefusal({ desktopToken: '', setupToken: '', headers, peer });
  for (const host of ['localhost:8787', '127.0.0.1:8787', '127.0.0.2', '[::1]:8787', 'LOCALHOST']) assert.equal(decide({ host }), null, host);
  for (const host of ['cod4x.example.com', 'cod4x.example.com:443', '192.168.1.5:8787', '127.999.999.999', '127.0.0.256:8787', '127.0.0', '127.0.0.1.evil.example', '', undefined]) assert.equal(decide({ host }), 'INIT_LOCAL_ONLY', String(host));
  assert.equal(decide({ host: 'localhost' }, 'remote'), 'INIT_LOCAL_ONLY');
  for (const name of ['x-forwarded-port', 'x-forwarded-server', 'X-Forwarded-Prefix', 'x-original-forwarded-for', 'true-client-ip', 'cf-connecting-ip', 'x-client-ip']) {
    assert.equal(decide({ host: 'localhost', [name]: '1' }), 'INIT_LOCAL_ONLY', name);
  }
  assert.equal(decide({ host: 'localhost', 'content-type': 'application/json', origin: 'http://localhost:8787' }), null, 'ordinary headers pass');
  assert.equal(firstRunRefusal({ desktopToken: '', setupToken: 'short', headers: { host: 'localhost', 'x-cod4x-setup-token': 'short' }, peer: 'loopback' }), 'INIT_SETUP_TOKEN_REQUIRED', 'a too short setup token fails closed');
});
