import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import { Iw4mApiClient, validateIw4mQuery, maskIw4mResult, parseIw4mJson } from '../lib/iw4m-api.mjs';

const fixture = name => fs.readFileSync(new URL(`./fixtures/iw4m/${name}`, import.meta.url), 'utf8');
const PASSWORD = 'Machine-Pass-42';

// Fake IW4MAdmin webfront built from the spike fixtures.
async function fakeIw4m(t, { routes = {}, loginStatus = 200 } = {}) {
  const seen = [];
  let sessions = 0;
  const routeMap = new Map(Object.entries(routes));
  const server = http.createServer((request, response) => {
    let body = '';
    request.on('data', chunk => { body += chunk; });
    request.on('end', () => {
      seen.push({ method: request.method, url: request.url, cookie: request.headers.cookie || null, body });
      const login = /^\/api\/client\/(\d+)\/login$/.exec(request.url);
      if (login && request.method === 'POST') {
        if (loginStatus !== 200 || JSON.parse(body).password !== PASSWORD) { response.writeHead(loginStatus === 200 ? 401 : loginStatus); return response.end(); }
        sessions += 1;
        response.writeHead(200, { 'set-cookie': `.AspNetCore.Cookies=session-${sessions}; path=/; httponly` });
        return response.end();
      }
      const route = routeMap.get(`${request.method} ${request.url.split('?')[0]}`);
      if (!route) { response.writeHead(404); return response.end(); }
      const { status = 200, type = 'application/json; charset=utf-8', body: out = '' } = typeof route === 'function' ? route(request, seen) : route;
      response.writeHead(status, { 'content-type': type });
      response.end(out);
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const port = server.address().port;
  const client = (options = {}) => new Iw4mApiClient({ port, account: async () => ({ clientId: 4, password: PASSWORD }), ...options });
  return { seen, port, client };
}

test('login posts the password once, reuses the cookie and maps players without unknown fields', async t => {
  const { seen, client } = await fakeIw4m(t, { routes: { 'GET /api/client/search': { body: fixture('native-client-search-anonymous.json') } } });
  const api = client();
  const first = await api.query('players', { search: 'bot' });
  await api.query('players', { search: 'bot', offset: 50, limit: 10 });
  assert.deepEqual(seen.filter(entry => entry.url.endsWith('/login')).map(entry => [entry.method, entry.url, JSON.parse(entry.body)]), [['POST', '/api/client/4/login', { password: PASSWORD }]]);
  assert.equal(seen[1].cookie, '.AspNetCore.Cookies=session-1');
  assert.equal(seen[1].url, '/api/client/search?clientName=bot&offset=0&count=50');
  assert.equal(seen[2].url, '/api/client/search?clientName=bot&offset=50&count=10');
  assert.deepEqual(first[0], { clientId: 3, name: 'botb^7', level: 'User', guid: null, ip: null, lastSeen: '2026-12-09T21:07:31.4531182', online: null });
  assert.equal('aliasId' in first[0], false);
});

test('a 401 triggers exactly one re-login; a second 401 is IW4M_LOGIN_FAILED', async t => {
  let calls = 0;
  const { seen, client } = await fakeIw4m(t, { routes: { 'GET /api/server': () => ({ status: ++calls === 1 ? 401 : 200, body: fixture('native-server-authenticated.json') }) } });
  const servers = await client().query('servers');
  assert.equal(seen.filter(entry => entry.url.endsWith('/login')).length, 2);
  assert.deepEqual(servers[0], { id: JSON.parse(fixture('native-server-authenticated.json'))[0].id, hostname: 'IW4M Spike', map: 'Crash', players: 1, maxPlayers: 24 });
  const always = await fakeIw4m(t, { routes: { 'GET /api/server': { status: 401 } } });
  await assert.rejects(always.client().query('servers'), { code: 'IW4M_LOGIN_FAILED' });
  assert.equal(always.seen.filter(entry => entry.url.endsWith('/login')).length, 2);
});

test('error codes: no account, refused login, 403, not running, HTML, 302, oversized body', async t => {
  const { client, port } = await fakeIw4m(t, { routes: {
    'GET /api/penalty': { status: 403 },
    'GET /api/server': { type: 'text/html', body: '<html>login</html>' },
    'GET /api/client/privileged': { status: 302 },
    'GET /api/client/7': { body: `{"name":"${'a'.repeat(2048)}"}` },
  } });
  await assert.rejects(client({ account: async () => null }).query('servers'), { code: 'IW4M_ACCOUNT_MISSING' });
  await assert.rejects(client({ account: async () => ({ clientId: 4, password: 'wrong-password' }) }).query('servers'), error => error.code === 'IW4M_LOGIN_FAILED' && !error.message.includes('wrong-password'));
  await assert.rejects(client().query('penalties'), { code: 'IW4M_PERMISSION_DENIED' });
  await assert.rejects(client().query('servers'), { code: 'IW4M_API_FAILED' });
  await assert.rejects(client().query('privileged'), { code: 'IW4M_API_FAILED' });
  await assert.rejects(client({ maxBytes: 1024 }).query('player', { clientId: 7 }), { code: 'IW4M_API_FAILED' });
  const closed = new Iw4mApiClient({ port: port === 65535 ? 1 : port + 1, account: async () => ({ clientId: 4, password: PASSWORD }), timeoutMs: 2000 });
  await assert.rejects(closed.query('servers'), { code: 'IW4M_NOT_RUNNING' });
});

test('requests go only to 127.0.0.1 with redirect manual', async () => {
  const calls = [];
  const fetchImpl = async (url, options) => { calls.push([url, options.redirect]); return new Response('', { status: 200, headers: { 'set-cookie': '.AspNetCore.Cookies=x; path=/' } }); };
  await new Iw4mApiClient({ port: 1700, account: async () => ({ clientId: 4, password: PASSWORD }), fetchImpl }).query('servers').catch(() => {});
  assert.ok(calls.length >= 2);
  for (const [url, redirect] of calls) { assert.match(url, /^http:\/\/127\.0\.0\.1:1700\/api\//); assert.equal(redirect, 'manual'); }
});

test('bans and penalties come from /api/penalty; unban posts the reason to /api/penalty/unban/<id>', async t => {
  const { seen, client } = await fakeIw4m(t, { routes: {
    'GET /api/penalty': { body: fixture('native-penalty-after-unban.json') },
    'POST /api/penalty/unban/10': { body: fixture('native-unban-response.json') },
  } });
  const api = client();
  const penalties = await api.query('penalties');
  assert.deepEqual(penalties[0], { penaltyId: 2, clientId: 10, clientName: 'both^7', type: 'Unban', reason: 'spike test', issuedAt: '2026-12-09T21:44:57.6000276', expiresAt: '2026-12-09T22:44:57.4820368', active: true });
  await api.query('bans', { limit: 25 });
  assert.equal(seen.at(-1).url, '/api/penalty?showOnly=Ban&offset=0&count=25');
  assert.deepEqual(await api.query('unban', { clientId: 10, reason: 'spike test' }), { unbanned: true });
  assert.deepEqual([seen.at(-1).method, seen.at(-1).url, JSON.parse(seen.at(-1).body)], ['POST', '/api/penalty/unban/10', { reason: 'spike test' }]);
});

test('networkId stays exact: 64-bit and negative values, full and masked', async t => {
  const { client } = await fakeIw4m(t, { routes: { 'GET /api/client/4': { body: '{"clientId":4,"name":"admin-player","level":"Owner","networkId":1234567890123456789,"ipAddress":"127.0.0.1","online":true}' } } });
  const full = await client().query('player', { clientId: 4 });
  assert.equal(full.guid, '1234567890123456789');
  assert.equal(full.ip, '127.0.0.1');
  assert.equal(maskIw4mResult('player', full, false).guid, '…6789');
  assert.equal(maskIw4mResult('player', full, false).ip, '127.0.0.x');
  const server = parseIw4mJson(fixture('native-server-authenticated.json'));
  assert.equal(server[0].players.find(entry => entry.clientId === 4).networkId, '1234567890123456789');
  const bans = parseIw4mJson(fixture('native-admin-bans-by-client.json'));
  assert.equal(bans.results[0].networkId, '-1764977027');
});

test('masking: IPs, GUIDs and IPv6 in reasons without config.manage', () => {
  const players = maskIw4mResult('players', [{ clientId: 1, name: 'a', level: 'User', guid: '1234567890', ip: '192.168.1.23', lastSeen: null, online: true }], false);
  assert.deepEqual([players[0].ip, players[0].guid], ['192.168.1.x', '…7890']);
  const penalties = maskIw4mResult('penalties', [{ penaltyId: 1, clientId: 1, clientName: 'a', type: 'Ban', reason: 'evading from 2001:db8::1', issuedAt: null, expiresAt: null, active: true }], false);
  assert.equal(penalties[0].reason, 'evading from x');
  assert.equal(maskIw4mResult('players', players, true), players);
});

test('schema rejects bad input', () => {
  const code = fn => { try { fn(); } catch (error) { return error.code; } return null; };
  for (const [name, params] of [['bans', { limit: 101 }], ['players', { search: '' }], ['player', { clientId: -1 }], ['unban', { clientId: 3, reason: 'a\nb' }], ['servers', { extra: 1 }], ['nope', {}], ['toString', {}]]) {
    assert.equal(code(() => validateIw4mQuery(name, params)), 'IW4M_INPUT_INVALID', `${name} ${JSON.stringify(params)}`);
  }
  assert.deepEqual(validateIw4mQuery('penalties', {}), { offset: 0, limit: 50 });
});
