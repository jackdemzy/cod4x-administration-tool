import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { backend, DESKTOP_TOKEN, password } from './support/security-backend.mjs';
import { unsafeB3PathLine } from '../lib/b3-plugin-validate.mjs';
import { rebindingHostRefused } from '../lib/local-origin-policy.mjs';
import { networkPath, ServerInstanceStore } from '../lib/server-instance-store.mjs';
import { createRuntimeManager } from '../lib/runtime-manager.mjs';
import { removeRconFilesCommand } from '../lib/remote-commands.mjs';

// Security and debug check 2026-12-08: regression tests for the low findings N-1 to N-15
// (N-6 is covered in test/remote.test.mjs and test/alerts-http.test.mjs, N-12 in test/restore-point-order.test.mjs,
// N-15 on a real SSH host in test/remote-instance-install.test.mjs).

const admin = async call => {
  const secret = password();
  const created = await call('/api/auth/init', { body: { username: 'owner', password: secret } });
  assert.equal(created.status, 201, JSON.stringify(created.json));
  return { token: created.json.token, secret };
};
const loginAs = async (call, username, secret, headers = {}) => call('/api/auth/login', { body: { username, password: secret }, headers });
const rawGet = (port, route, headers) => new Promise((resolve, reject) => {
  const request = http.request({ host: '127.0.0.1', port, path: route, method: 'GET', headers }, response => {
    let body = ''; response.on('data', chunk => { body += chunk; });
    response.on('end', () => resolve({ status: response.statusCode, json: JSON.parse(body || 'null') }));
  });
  request.on('error', reject); request.end();
});

test('N-1: a flood of denied reads writes one audit entry per minute; an operator cannot lower the audit retention', { timeout: 90000 }, async t => {
  const { call } = await backend(t);
  const { token } = await admin(call);
  const viewerSecret = password(), operatorSecret = password();
  assert.equal((await call('/api/users', { body: { username: 'viewer1', password: viewerSecret, role: 'viewer' }, token })).status, 201);
  assert.equal((await call('/api/users', { body: { username: 'operator1', password: operatorSecret, role: 'operator' }, token })).status, 201);
  const viewer = (await loginAs(call, 'viewer1', viewerSecret)).json.token;
  for (let i = 0; i < 40; i++) assert.equal((await call('/api/users', { token: viewer })).status, 403);
  for (let i = 0; i < 20; i++) assert.equal((await call('/api/audit', { token: viewer })).status, 200);
  const events = (await call('/api/audit?limit=5000', { token })).json.events;
  const denied = events.filter(entry => entry.event === 'rbac.permission.checked' && entry.details?.username === 'viewer1' && entry.details?.allowed === false);
  assert.equal(denied.length, 1, 'one entry for 40 denials inside the window');
  assert.equal(events.filter(entry => entry.event === 'rbac.permission.checked' && entry.details?.username === 'viewer1' && entry.details?.allowed === true).length, 0, 'allowed reads are not audited');

  const operator = (await loginAs(call, 'operator1', operatorSecret)).json.token;
  const current = (await call('/api/policy', { token: operator })).json.policy;
  const lower = { ...current, audit: { ...current.audit, maxBytes: 1024 * 1024, maxRotated: 1 } };
  const refused = await call('/api/policy/save', { body: { policy: lower }, token: operator });
  assert.equal(refused.status, 403);
  assert.equal(refused.json.code, 'AUDIT_RETENTION_LOWER_REQUIRES_ADMIN');
  const higher = { ...current, audit: { ...current.audit, maxRotated: Math.min(30, current.audit.maxRotated + 1) } };
  assert.equal((await call('/api/policy/save', { body: { policy: higher }, token: operator })).status, 200, 'raising it stays allowed');
  assert.equal((await call('/api/policy/save', { body: { policy: lower }, token })).status, 200, 'the administrator may lower it');
  // review of #120: a save that leaves the audit block out keeps the stored retention
  const raised = { ...current, audit: { ...current.audit, maxBytes: 50 * 1024 * 1024, maxRotated: 20 } };
  assert.equal((await call('/api/policy/save', { body: { policy: raised }, token })).status, 200);
  const { audit: _omitted, ...withoutAudit } = current;
  const partial = await call('/api/policy/save', { body: { policy: withoutAudit }, token: operator });
  assert.equal(partial.status, 200, JSON.stringify(partial.json));
  const stored = (await call('/api/policy', { token })).json.policy.audit;
  assert.deepEqual([stored.maxBytes, stored.maxRotated], [50 * 1024 * 1024, 20]);
});

test('N-2: the B3 path check is linear for long lines of blanks', () => {
  const started = process.hrtime.bigint();
  assert.equal(unsafeB3PathLine(`[settings]\n${' '.repeat(80_000)}x`, 'b3'), 0);
  assert.ok(Number(process.hrtime.bigint() - started) / 1e6 < 1000, 'well below the 6 s of the old pattern');
  assert.equal(unsafeB3PathLine('[settings]\n  path : ../../etc/passwd', 'b3'), 2, 'a value behind leading blanks is still checked');
});

test('N-3, N-8, N-9, N-10: installer profile errors, the RCON relay, the status route and weak passwords', { timeout: 60000 }, async t => {
  const { call, port } = await backend(t);
  for (const weak of ['password1234', '123456789012', 'aaaaaaaaaaaa', 'Passwort2024!', 'qwertz123456']) {
    const refused = await call('/api/auth/init', { body: { username: 'owner', password: weak } });
    assert.equal(refused.status, 400, weak);
  }
  const { token } = await admin(call);
  const status = await call('/api/auth/status');
  assert.equal(status.json.initialized, true);
  assert.equal('username' in status.json, false, 'no account name without a login');

  const installer = await call('/api/installer', { body: { profile: { target: 'not-a-target' }, dryRun: true }, token });
  assert.equal(installer.status, 400, JSON.stringify(installer.json));
  assert.match(installer.json.error, /target|version/i);

  for (const host of ['8.8.8.8', '192.168.1.10', 'example.org', '::1']) {
    const relayed = await call('/api/rcon/execute', { body: { host, port: 28960, password: 'secretpass', command: 'status' }, token });
    assert.equal(relayed.status, 400, host);
    assert.match(relayed.json.error, /only local servers|not allowed/i, host);
  }

  const rebound = await rawGet(port, '/api/auth/status', { Host: `attacker.example:${port}` });
  assert.equal(rebound.status, 403);
  assert.equal(rebound.json.code, 'HOST_REFUSED');
  assert.equal((await rawGet(port, '/api/auth/status', { Host: `localhost:${port}` })).status, 200);
  assert.equal((await rawGet(port, '/api/auth/status', { Host: `attacker.example:${port}`, 'X-Forwarded-For': '203.0.113.5' })).status, 200, 'a reverse proxy is not affected');
});

test('N-9: rebindingHostRefused admits IP literals, localhost, allowed names and forwarded requests', () => {
  const refused = (host, extra = {}) => rebindingHostRefused({ host, peer: 'loopback', ...extra });
  assert.equal(refused('evil.example:8787'), true);
  assert.equal(refused('EVIL.example'), true);
  for (const host of ['127.0.0.1:8787', '[::1]:8787', 'localhost:8787', '192.168.1.5', '']) assert.equal(refused(host), false, host);
  assert.equal(refused('control.lan', { allowedHosts: new Set(['control.lan']) }), false);
  assert.equal(refused('evil.example', { headers: { forwarded: 'for=1.2.3.4' } }), false);
  assert.equal(rebindingHostRefused({ host: 'evil.example', peer: 'remote' }), false);
  // review of #120: the machine's own name (127.0.1.1 on Debian), *.localhost and a trailing dot
  for (const host of ['cod4box:8787', 'COD4BOX', 'cod4box.lan', 'app.localhost', 'localhost.']) assert.equal(refused(host, { hostname: 'cod4box.lan' }), false, host);
  assert.equal(refused('evil.example', { hostname: 'cod4box.lan' }), true);
});

test('N-4 and N-5: a local process cannot lock the desktop login; disabling TOTP is braked', { timeout: 90000 }, async t => {
  const { call } = await backend(t);
  const { token, secret } = await admin(call);
  for (let i = 0; i < 10; i++) assert.equal((await loginAs(call, 'owner', `wrong-${i}-${password()}`, { 'X-COD4X-Desktop': '' })).status, 401);
  assert.equal((await loginAs(call, 'owner', secret, { 'X-COD4X-Desktop': '' })).status, 429, 'the shared loopback client is locked');
  const desktop = await loginAs(call, 'owner', secret, { 'X-COD4X-Desktop': DESKTOP_TOKEN });
  assert.equal(desktop.status, 200, 'the desktop window has a brake of its own');

  const { totp } = await import('../lib/totp.mjs');
  const setup = await call('/api/auth/totp/setup', { body: {}, token });
  assert.equal(setup.status, 200);
  assert.equal((await call('/api/auth/totp/confirm', { body: { code: totp(setup.json.secret, Date.now() - 30e3) }, token })).status, 200);
  for (let i = 0; i < 10; i++) {
    const failed = await call('/api/auth/totp/disable', { body: { password: `wrong-${i}-${password()}` }, token, headers: { 'X-COD4X-Desktop': DESKTOP_TOKEN } });
    assert.equal(failed.status, 401, `attempt ${i + 1}`);
  }
  const locked = await call('/api/auth/totp/disable', { body: { password: secret }, token, headers: { 'X-COD4X-Desktop': DESKTOP_TOKEN } });
  assert.equal(locked.status, 429);
  assert.equal(locked.json.code, 'LOGIN_LOCKED');
});

test('N-7: a refused user change leaves role and sessions as they were', { timeout: 60000 }, async t => {
  const { call } = await backend(t);
  const { token } = await admin(call);
  const userSecret = password();
  assert.equal((await call('/api/users', { body: { username: 'helper', password: userSecret, role: 'viewer' }, token })).status, 201);
  const helper = (await loginAs(call, 'helper', userSecret)).json.token;
  const refused = await call('/api/users/helper', { method: 'PATCH', body: { role: 'admin', password: 'short' }, token });
  assert.equal(refused.status, 400);
  const listed = (await call('/api/users', { token })).json.users.find(user => user.username === 'helper');
  assert.equal(listed.role, 'viewer', 'the role of a refused change is not applied in memory');
  assert.equal((await call('/api/users', { token: helper })).status, 403, 'the session keeps its old role');
});

test('Codex #122: a queued change without a role keeps a role set meanwhile', { timeout: 60000 }, async t => {
  const { call } = await backend(t);
  const { token } = await admin(call);
  assert.equal((await call('/api/users', { body: { username: 'helper2', password: password(), role: 'viewer' }, token })).status, 201);
  assert.equal((await call('/api/users', { body: { username: 'filler', password: password(), role: 'viewer' }, token })).status, 201);
  // Changes of another account hold the lock while the two changes of helper2 arrive and wait for it.
  const fillers = Array.from({ length: 6 }, (_, index) => call('/api/users/filler', { method: 'PATCH', body: { remoteActions: index % 2 === 0 }, token }));
  const results = await Promise.all([
    ...fillers,
    call('/api/users/helper2', { method: 'PATCH', body: { role: 'operator' }, token }),
    call('/api/users/helper2', { method: 'PATCH', body: { remoteAccess: true }, token }),
  ]);
  assert.ok(results.every(result => result.status === 200), JSON.stringify(results.map(result => result.status)));
  const listed = (await call('/api/users', { token })).json.users.find(user => user.username === 'helper2');
  assert.equal(listed.role, 'operator', 'the role change is kept');
  assert.equal(listed.remoteAccess, true);
});

test('Codex #122: a queued TOTP disable is refused once the password changed while it waited', { timeout: 60000 }, async t => {
  const { call } = await backend(t);
  const { token, secret } = await admin(call);
  const { totp } = await import('../lib/totp.mjs');
  const setup = await call('/api/auth/totp/setup', { body: {}, token });
  assert.equal((await call('/api/auth/totp/confirm', { body: { code: totp(setup.json.secret, Date.now() - 30e3) }, token })).status, 200);
  assert.equal((await call('/api/users', { body: { username: 'filler', password: password(), role: 'viewer' }, token })).status, 201);
  const fillers = Array.from({ length: 6 }, (_, index) => call('/api/users/filler', { method: 'PATCH', body: { remoteActions: index % 2 === 0 }, token }));
  const desktop = { 'X-COD4X-Desktop': DESKTOP_TOKEN };
  const [changed, disable] = await Promise.all([
    call('/api/users/owner', { method: 'PATCH', body: { password: password() }, token, headers: desktop }),
    call('/api/auth/totp/disable', { body: { password: secret }, token, headers: desktop }),
  ]);
  await Promise.all(fillers);
  assert.equal(changed.status, 200, JSON.stringify(changed.json));
  // The disable waited behind the password change, so the old password no longer authorises it.
  assert.equal(disable.status, 401, JSON.stringify(disable.json));
  assert.equal(disable.json.code, 'PASSWORD_INVALID');
});

test('N-7: a user change that cannot be stored is taken back and reported', { timeout: 60000, skip: process.platform === 'win32' || process.getuid?.() === 0 ? 'needs POSIX permissions as a non-root user' : false }, async t => {
  const { call, root } = await backend(t);
  const { token } = await admin(call);
  const config = path.join(root, 'data', 'config');
  await fs.chmod(config, 0o500);
  t.after(() => fs.chmod(config, 0o700).catch(() => {}));
  const failed = await call('/api/users', { body: { username: 'ghost', password: password(), role: 'viewer' }, token });
  assert.equal(failed.status, 500);
  assert.equal(failed.json.code, 'USERS_SAVE_FAILED');
  await fs.chmod(config, 0o700);
  assert.equal((await call('/api/users', { token })).json.users.some(user => user.username === 'ghost'), false, 'the unsaved user is not kept in memory');
  const events = (await call('/api/audit?limit=200', { token })).json.events;
  assert.ok(events.some(entry => entry.event === 'auth.users_save_failed'));
  assert.equal((await call('/api/users', { body: { username: 'ghost', password: password(), role: 'viewer' }, token })).status, 201, 'a later save works');
});

test('N-11: UNC and device paths are network paths on Windows only', () => {
  for (const value of ['\\\\server\\share\\cod4x', '//server/share', '\\\\?\\UNC\\server\\share', '\\\\.\\pipe\\x']) assert.equal(networkPath(value, 'win32'), true, value);
  for (const value of ['C:\\Games\\CoD4', 'D:/cod4', '\\Games', '']) assert.equal(networkPath(value, 'win32'), false, value);
  assert.equal(networkPath('//srv/cod4', 'linux'), false);
});

test('N-13: a state write requested while the previous one finishes is stored', async () => {
  for (let depth = 0; depth < 8; depth++) {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cod4x-persist-race-'));
    try {
      const stateFile = path.join(root, 'state.json');
      let runtime, armed = true, late;
      const rename = async (from, to) => {
        await fs.rename(from, to);
        if (!armed) return;
        armed = false;
        let chain = Promise.resolve();
        for (let i = 0; i < depth; i++) chain = chain.then(() => {});
        chain.then(() => { runtime.state.lastError = 'LATE'; late = runtime.persistRuntimeState(); });
      };
      runtime = createRuntimeManager({ path, fs: { ...fs, rename }, crypto, process, SERVER_CORE_DEFINITIONS: { windows: { executable: 'x.exe' }, linux: { executable: 'x' } } }, { stateFile });
      await runtime.persistRuntimeState();
      await new Promise(resolve => setTimeout(resolve, 20));
      await late;
      assert.equal(JSON.parse(await fs.readFile(stateFile, 'utf8')).lastError, 'LATE', `depth ${depth}`);
    } finally { await fs.rm(root, { recursive: true, force: true }); }
  }
});

test('N-14: a failed rename of the instance list leaves no temporary file', { skip: process.platform === 'win32' ? 'rename onto a directory is retried on Windows' : false }, async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cod4x-store-tmp-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const registryFile = path.join(root, 'config', 'instances.json');
  await fs.mkdir(registryFile, { recursive: true }); // the target is a directory: the rename fails
  const store = new ServerInstanceStore({ root: path.join(root, 'servers'), registryFile, checkPort: async () => {} });
  for (let i = 0; i < 2; i++) await assert.rejects(store.persist(new Map()));
  assert.deepEqual(await fs.readdir(path.dirname(registryFile)), ['instances.json']);
});

test('N-15: the RCON sweep refuses a main/ that is a link', () => {
  const command = removeRconFilesCommand('/srv/cod4x/public-01');
  assert.match(command, /^\[ -L '\/srv\/cod4x\/public-01\/main' \] && exit 3; \[ -d /);
});

// ---- Codex review of #120 (follow-up) -------------------------------------------------------------------
test('Codex #120: held denials are written when the window closes; preflight path refusals are braked too', { timeout: 60000 }, async t => {
  const { call } = await backend(t, { COD4X_RBAC_DENIAL_WINDOW_MS: '1000' });
  const { token } = await admin(call);
  const operatorSecret = password();
  assert.equal((await call('/api/users', { body: { username: 'operator2', password: operatorSecret, role: 'operator' }, token })).status, 201);
  const operator = (await loginAs(call, 'operator2', operatorSecret)).json.token;
  for (let i = 0; i < 10; i++) assert.equal((await call('/api/runtime/preflight?path=./elsewhere', { token: operator })).status, 403);
  await new Promise(resolve => setTimeout(resolve, 1800));
  const denials = (await call('/api/audit?limit=5000', { token })).json.events
    .filter(entry => entry.event === 'rbac.permission.checked' && entry.details?.username === 'operator2' && entry.details?.permission === 'server.code');
  assert.equal(denials.length, 2, JSON.stringify(denials.map(entry => entry.details)));
  assert.equal(denials.reduce((sum, entry) => sum + (entry.details.repeated || 1), 0), 10, 'every denial is accounted for');
  assert.ok(denials.some(entry => entry.details.held === true && entry.details.repeated === 9));
});

test('Codex #120: repeated common words, a lower in-memory audit cap by an operator, and a failed auth-user save', { timeout: 60000 }, async t => {
  const { call, root } = await backend(t);
  for (const weak of ['passwordpassword', 'Password!Password!', 'adminadminadmin1']) assert.equal((await call('/api/auth/init', { body: { username: 'owner', password: weak } })).status, 400, weak);
  const { token } = await admin(call);
  const operatorSecret = password();
  assert.equal((await call('/api/users', { body: { username: 'operator3', password: operatorSecret, role: 'operator' }, token })).status, 201);
  const operator = (await loginAs(call, 'operator3', operatorSecret)).json.token;
  const current = (await call('/api/policy', { token })).json.policy;
  const fewer = { ...current, audit: { ...current.audit, maxEvents: 100 } };
  const refused = await call('/api/policy/save', { body: { policy: fewer }, token: operator });
  assert.equal(refused.status, 403);
  assert.equal(refused.json.code, 'AUDIT_RETENTION_LOWER_REQUIRES_ADMIN');

  if (process.platform === 'win32' || process.getuid?.() === 0) return; // the failure below needs POSIX semantics
  const authUserFile = path.join(root, 'data', 'config', 'auth-user.json');
  const usersFile = path.join(root, 'data', 'config', 'users.json');
  const usersBefore = await fs.readFile(usersFile, 'utf8');
  await fs.rm(authUserFile, { force: true });
  await fs.mkdir(path.join(authUserFile, 'blocker'), { recursive: true }); // a directory: its rename target fails
  const failed = await call('/api/users/owner', { method: 'PATCH', body: { remoteAccess: true }, token });
  assert.equal(failed.status, 500, JSON.stringify(failed.json));
  assert.equal(failed.json.code, 'USERS_SAVE_FAILED');
  assert.equal(await fs.readFile(usersFile, 'utf8'), usersBefore, 'users.json is back to the stored state');
  assert.equal((await call('/api/users', { token })).json.users.find(user => user.username === 'owner').remoteAccess, false);
  // Codex #121: two overlapping changes of the first administrator that both fail leave nothing behind
  // (a rollback used to land on the other request's unstored snapshot and keep its new password hash).
  const [first, second] = await Promise.all([
    call('/api/users/owner', { method: 'PATCH', body: { password: password() }, token }),
    call('/api/users/owner', { method: 'PATCH', body: { remoteAccess: true }, token }),
  ]);
  assert.deepEqual([first.status, second.status], [500, 500], JSON.stringify([first.json, second.json]));
  assert.equal(await fs.readFile(usersFile, 'utf8'), usersBefore, 'users.json still holds the stored accounts');
});

test('Codex #120: BaseGame refuses UNC and device paths on Windows before opening them', { skip: process.platform !== 'win32' ? 'Windows only' : false }, async () => {
  const { inspectBaseGame } = await import('../lib/base-game-manager.mjs');
  for (const value of ['\\\\attacker\\share\\cod4', '//attacker/share', '\\\\?\\UNC\\attacker\\share']) {
    const result = await inspectBaseGame(value);
    assert.equal(result.valid, false);
    assert.equal(result.reasons[0].code, 'BASEGAME_NETWORK_PATH', value);
  }
});
