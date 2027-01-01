import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const freePort = async () => {
  const reservation = net.createServer();
  await new Promise((resolve, reject) => { reservation.once('error', reject); reservation.listen(0, '127.0.0.1', resolve); });
  const { port } = reservation.address();
  await new Promise(resolve => reservation.close(resolve));
  return port;
};


async function startBackend(t, extraEnv = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cod4x-audit-http-'));
  const port = await freePort();
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^COD4X_/i.test(key)));
  Object.assign(env, { PORT: String(port), HOST: '127.0.0.1', COD4X_DATA_ROOT: path.join(root, 'data'), COD4X_INSTALL_ROOT: path.join(root, 'installations'), COD4X_RUNTIME_ROOT: root, COD4X_MONITOR: 'off', ...extraEnv });
  const child = spawn(process.execPath, [fileURLToPath(new URL('../installer-server.mjs', import.meta.url))], { cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let diagnostics = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { diagnostics = (diagnostics + chunk.toString()).slice(-8000); });
  const closed = new Promise(resolve => child.once('close', resolve));
  t.after(async () => { child.kill(); await closed; await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
  const url = `http://127.0.0.1:${port}`;
  let ready = false;
  for (let attempt = 0; attempt < 80 && child.exitCode === null; attempt++) {
    try { if ((await fetch(`${url}/api/auth/status`, { signal: AbortSignal.timeout(500) })).ok) { ready = true; break; } } catch {}
    await delay(100);
  }
  assert.ok(ready, `backend did not become ready: ${diagnostics}`);
  const call = async (token, route, body, method = body ? 'POST' : 'GET') => {
    const response = await fetch(`${url}${route}`, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(5000) });
    return { status: response.status, json: await response.json().catch(() => null), headers: response.headers };
  };
  const raw = (token, rawPath) => new Promise((resolve, reject) => { const req = http.request({ host: '127.0.0.1', port, method: 'POST', path: rawPath, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } }, res => { let body = ''; res.on('data', c => { body += c; }); res.on('end', () => resolve({ status: res.statusCode, json: (() => { try { return JSON.parse(body); } catch { return null; } })() })); }); req.on('error', reject); req.end('{}'); });
  return { root, call, raw };
}

test('rights per server on the real backend: a user with a server list cannot touch other servers', { timeout: 90000 }, async t => {
  const { call, raw } = await startBackend(t);
  const password = `${crypto.randomBytes(16).toString('hex')}Aa9!`;
  const admin = (await call(null, '/api/auth/init', { username: 'scopeAdmin', password })).json.token;
  const login = async name => (await call(null, '/api/auth/login', { username: name, password })).json.token;
  assert.equal((await call(admin, '/api/users', { username: 'opAll', password, role: 'operator' })).json.user.instances, null);
  assert.deepEqual((await call(admin, '/api/users', { username: 'opA', password, role: 'operator', instances: ['alpha'] })).json.user.instances, ['alpha']);
  assert.equal((await call(admin, '/api/users', { username: 'bad', password, role: 'operator', instances: ['../x'] })).status, 400);
  assert.equal((await call(admin, '/api/users', { username: 'opNone', password, role: 'operator', instances: [] })).status, 201);
  const [opAll, opA, opNone] = [await login('opAll'), await login('opA'), await login('opNone')];
  // The UI hides pages by this list, so login and /me both carry it.
  assert.deepEqual((await call(null, '/api/auth/login', { username: 'opA', password })).json.user.instances, ['alpha']);
  assert.deepEqual((await call(opA, '/api/auth/me')).json.user.instances, ['alpha']);
  assert.equal((await call(opAll, '/api/auth/me')).json.user.instances, null);
  // A host without a server of this user stays hidden.
  assert.equal((await call(admin, '/api/remote-hosts', { id: 'foreign', label: 'Foreign', host: '192.0.2.7', port: 22, username: 'cod' })).status, 201);
  assert.equal((await call(opAll, '/api/remote-hosts')).json.hosts.length, 1);
  assert.deepEqual((await call(opA, '/api/remote-hosts')).json.hosts, []);
  assert.equal((await call(opA, '/api/remote-hosts/foreign/docker')).json.code, 'INSTANCE_ACCESS_DENIED');

  // Another server: refused before the route runs; an unrestricted operator reaches the route (unknown id there).
  const denied = await call(opA, '/api/instances/beta/start', {});
  assert.equal(denied.status, 403); assert.equal(denied.json.code, 'INSTANCE_ACCESS_DENIED');
  assert.equal((await call(opNone, '/api/instances/alpha/start', {})).json.code, 'INSTANCE_ACCESS_DENIED');
  assert.notEqual((await call(opAll, '/api/instances/beta/start', {})).json?.code, 'INSTANCE_ACCESS_DENIED');
  assert.notEqual((await call(opA, '/api/instances/alpha/start', {})).json?.code, 'INSTANCE_ACCESS_DENIED');
  assert.equal((await call(opA, '/API/Instances/beta/start', {})).json?.code, 'INSTANCE_ACCESS_DENIED', 'upper-case paths reach the same routes');
  // Odd spellings of another server's path never reach a route: denied by the scope or not a route at all.
  for (const route of ['/api/instances/%62eta/start', '/api/instances/beta/start/', '/api//instances/beta/start', '//api/instances/beta/start', '/api/instances/alpha/../beta/start', '/api/instances/alpha%2F..%2Fbeta/start', '/api/instances/beta%00/start', '/api/monitor/instances/%62eta/history', '/api/remote-instances/%62eta/restart', '/api/Instances//beta/start']) {
    const response = await call(opA, route, {});
    assert.ok(response.json?.code === 'INSTANCE_ACCESS_DENIED' || response.status === 404 || response.status === 400, `${route}: ${response.status} ${response.json?.code}`);
    assert.notEqual(response.status, 200, route);
  }
  // Dot segments sent raw (fetch would clean them up before sending): not a way around the check either.
  for (const rawPath of ['/api/instances/alpha/../beta/start', '/api/instances/./beta/start', '/api/instances/alpha/%2e%2e/beta/start']) {
    const response = await raw(opA, rawPath);
    assert.ok(response.json?.code === 'INSTANCE_ACCESS_DENIED' || response.status === 404 || response.status === 400, `${rawPath}: ${response.status} ${response.json?.code}`);
  }
  // The Plugins page: every route it calls for another server is refused, reads included.
  for (const [method, route] of [['GET', 'plugins'], ['GET', 'b3/plugins'], ['GET', 'iw4m/plugins'], ['GET', 'iw4m/plugin-configs/a.json'], ['GET', 'iw4m/plugin-code/a.js'], ['POST', 'plugins/install-official'], ['POST', 'iw4m/plugins/install'], ['PUT', 'iw4m/plugin-code/a.js']]) {
    assert.equal((await call(opA, `/api/instances/beta/${route}`, method === 'GET' ? undefined : {}, method)).json?.code, 'INSTANCE_ACCESS_DENIED', `${method} ${route}`);
  }
  // Both spellings of the allowed server still work.
  assert.notEqual((await call(opA, '/api/instances/%61lpha/start/', {})).json?.code, 'INSTANCE_ACCESS_DENIED');
  // Global changes are refused for a restricted user, reads of the lists are filtered.
  assert.equal((await call(opA, '/api/runtime/stop', {})).json.code, 'INSTANCE_ACCESS_DENIED');
  assert.deepEqual((await call(opNone, '/api/instances')).json.instances, []);

  // Admin changes the list; it applies at once. An empty list never turns into "all".
  assert.equal((await call(admin, '/api/users/opNone', { instances: ['alpha'] }, 'PATCH')).status, 200);
  assert.notEqual((await call(opNone, '/api/instances/alpha/start', {})).json?.code, 'INSTANCE_ACCESS_DENIED');
  assert.equal((await call(admin, '/api/users/opNone', { instances: [] }, 'PATCH')).status, 200);
  assert.equal((await call(opNone, '/api/instances/alpha/start', {})).json.code, 'INSTANCE_ACCESS_DENIED');
  assert.equal((await call(admin, '/api/users/opNone', { instances: 'alpha' }, 'PATCH')).status, 400);
  assert.equal((await call(admin, '/api/users/opNone', { role: 'viewer' }, 'PATCH')).json.user.instances.length, 0);
});
