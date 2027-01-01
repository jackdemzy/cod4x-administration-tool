import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import dgram from 'node:dgram';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const here = fileURLToPath(new URL('..', import.meta.url));
const freePort = async () => {
  const reservation = net.createServer();
  await new Promise((resolve, reject) => { reservation.once('error', reject); reservation.listen(0, '127.0.0.1', resolve); });
  const { port } = reservation.address();
  await new Promise(resolve => reservation.close(resolve));
  return port;
};
const freeUdpPort = async () => {
  const socket = dgram.createSocket('udp4');
  await new Promise(resolve => socket.bind(0, '0.0.0.0', resolve));
  const { port } = socket.address();
  await new Promise(resolve => socket.close(resolve));
  return port;
};

test('install and environment routes sit in the server-code matrix area, and no gateway route exists', async () => {
  const server = await fs.readFile(path.join(here, 'installer-server.mjs'), 'utf8');
  const area = server.split('\n').find(line => line.includes('area: "server-code"'));
  for (const route of ['PUT /api/iw4m/environment', 'POST /api/instances/:id/iw4m/install', 'POST /api/instances/:id/iw4m/update', 'POST /api/instances/:id/iw4m/rollback', 'POST /api/instances/:id/iw4m/plugins/install', 'POST /api/instances/:id/iw4m/plugins/:file/enable', 'POST /api/instances/:id/iw4m/plugins/:file/remove', 'PUT /api/instances/:id/iw4m/plugin-configs/:name']) assert.ok(area.includes(route), route);
  for (const file of await fs.readdir(path.join(here, 'lib'))) {
    if (/gateway|remote/.test(file)) assert.doesNotMatch(await fs.readFile(path.join(here, 'lib', file), 'utf8'), /iw4m/i, file);
  }
});

test('IW4MAdmin routes on the real backend: permissions, masking and no secrets', { timeout: 60000 }, async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cod4x-iw4m-http-'));
  const port = await freePort();
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^COD4X_/i.test(key)));
  Object.assign(env, { PORT: String(port), HOST: '127.0.0.1', COD4X_DATA_ROOT: path.join(root, 'data'), COD4X_INSTALL_ROOT: path.join(root, 'installations'), COD4X_RUNTIME_ROOT: root, COD4X_MONITOR: 'off' });
  const child = spawn(process.execPath, [path.join(here, 'installer-server.mjs')], { cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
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
    const response = await fetch(`${url}${route}`, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, json: await response.json() };
  };
  const password = `${crypto.randomBytes(16).toString('hex')}Aa9!`;
  const admin = (await call(null, '/api/auth/init', { username: 'iw4mAdmin', password })).json.token;
  const tokens = {};
  for (const role of ['viewer', 'operator']) {
    assert.equal((await call(admin, '/api/users', { username: role, password, role })).status, 201);
    tokens[role] = (await call(null, '/api/auth/login', { username: role, password })).json.token;
  }
  const platform = process.platform === 'win32' ? 'windows' : 'linux';
  const baseGame = path.join(root, 'game'), core = path.join(root, 'core', platform === 'windows' ? 'cod4x18_dedrun.exe' : 'cod4x18_dedrun');
  for (const dir of ['main', 'zone']) await fs.mkdir(path.join(baseGame, dir), { recursive: true });
  await fs.writeFile(path.join(baseGame, 'main', 'iw_00.iwd'), 'fixture');
  await fs.writeFile(path.join(baseGame, 'zone', 'common_mp.ff'), 'fixture');
  await fs.mkdir(path.dirname(core)); await fs.writeFile(core, 'NOT EXECUTED');
  const created = await call(admin, '/api/instances', { id: 'iw4m-01', name: 'IW4M 01', platform, serverCore: { executablePath: core, version: '21.2' }, basePath: baseGame, port: await freeUdpPort() });
  assert.equal(created.status, 201, created.json.error);
  const base = '/api/instances/iw4m-01/iw4m';

  // Reads need diagnostics.read only; every change needs its own permission.
  const view = await call(tokens.viewer, base);
  assert.equal(view.status, 200, view.json.error);
  assert.equal(view.json.iw4m.installed, false);
  assert.equal(view.json.iw4m.exposure.bindAll, true);
  assert.ok(Array.isArray(view.json.iw4m.dependencies.rows));
  assert.equal((await call(tokens.viewer, `${base}/config`)).status, 403);
  assert.equal((await call(tokens.viewer, `${base}/settings`, { enabled: false, port: 1700, whitelist: [] }, 'PUT')).status, 403);
  assert.equal((await call(tokens.viewer, `${base}/start`, {})).status, 403);
  assert.equal((await call(tokens.viewer, `${base}/players/5/unban`, { reason: 'x' })).status, 403);
  // Browser preflight: PUT is advertised for the IW4MAdmin routes.
  for (const route of [`${base}/settings`, `${base}/account`, '/api/iw4m/environment']) {
    const preflight = await fetch(`${url}${route}`, { method: 'OPTIONS' });
    assert.match(preflight.headers.get('access-control-allow-methods') || '', /PUT/, route);
  }
  // Installing brings code: operators lack server.code.
  for (const [route, body, method] of [[`${base}/install`, {}], [`${base}/update`, {}], [`${base}/rollback`, { pointId: 'p' }], ['/api/iw4m/environment', { dotnetPath: null }, 'PUT']]) {
    assert.equal((await call(tokens.operator, route, body, method)).status, 403, route);
  }
  assert.equal((await call(tokens.operator, '/api/iw4m/environment')).status, 200);
  assert.equal((await call(tokens.viewer, '/api/iw4m/environment')).status, 403);

  // Operators may change settings; the document never holds a password.
  const saved = await call(tokens.operator, `${base}/settings`, { enabled: false, port: 1700, whitelist: [] }, 'PUT');
  assert.equal(saved.status, 200, saved.json.error);
  assert.equal((await call(tokens.operator, `${base}/settings`, { enabled: false, port: 1700, whitelist: [], extra: 1 }, 'PUT')).status, 400);
  const config = await call(tokens.operator, `${base}/config`);
  assert.equal(config.status, 200);
  assert.doesNotMatch(JSON.stringify(config.json), /"(?:rcon)?password"\s*:\s*"[^"]/i);
  // Not installed: fixed error codes, never a server error.
  const start = await call(tokens.operator, `${base}/start`, {});
  assert.equal(start.status, 400);
  assert.equal(start.json.code, 'IW4M_NOT_INSTALLED');
  assert.equal((await call(tokens.viewer, `${base}/players/abc`)).status, 400);
  // Plugins: reading needs diagnostics.read; adding code or writing a config needs server.code.
  const plugins = await call(tokens.viewer, `${base}/plugins`);
  assert.deepEqual([plugins.status, plugins.json.installed, plugins.json.plugins], [200, false, []]);
  for (const [route, body, method] of [[`${base}/plugins/install`, { sourcePath: core }], [`${base}/plugins/x.cs/enable`, { sha256: 'a' }], [`${base}/plugins/x.cs/remove`, { sha256: 'a' }], [`${base}/plugin-configs/x.json`, { text: '{}', expectedSha256: 'a' }, 'PUT']]) {
    assert.equal((await call(tokens.operator, route, body, method)).status, 403, route);
  }
  assert.equal((await call(tokens.viewer, `${base}/plugin-configs/x.json`)).status, 403);
  assert.equal((await call(tokens.operator, `${base}/plugins/x.cs/disable`, { sha256: 'a' })).json.code, 'IW4M_NOT_INSTALLED');
  assert.equal((await call(tokens.operator, `${base}/plugin-code/x.cs`)).status, 403);
  assert.equal((await call(tokens.operator, `${base}/plugin-code/x.cs`, { text: '', expectedSha256: 'a' }, 'PUT')).status, 403);
  assert.equal((await call(admin, `${base}/plugin-code/x.cs`, { text: '', expectedSha256: 'a' }, 'PUT')).json.code, 'IW4M_NOT_INSTALLED');
  const put = await fetch(`${url}${base}/plugin-configs/x.json`, { method: 'OPTIONS' });
  assert.match(put.headers.get('access-control-allow-methods') || '', /PUT/);
});
