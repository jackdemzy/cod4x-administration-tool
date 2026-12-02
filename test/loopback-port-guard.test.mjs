import assert from 'node:assert/strict';
import { test } from 'node:test';
import dgram from 'node:dgram';
import { LoopbackPortGuard } from '../lib/loopback-port-guard.mjs';

const bound = (type, address, port = 0) => new Promise((resolve, reject) => {
  const socket = dgram.createSocket({ type, reuseAddr: false });
  socket.once('error', error => { socket.close(); reject(error); });
  socket.bind({ port, address }, () => resolve(socket));
});
const closed = socket => new Promise(resolve => socket.close(resolve));

test('guard binds only for a running loopback server on Windows and frees on release', async () => {
  const binds = [], closes = [];
  const fake = (type, address, port) => { binds.push([type, address, port]); return { close: done => { closes.push([type, port]); done(); } }; };
  const guard = new LoopbackPortGuard({ platform: 'win32', bind: async (...args) => fake(...args), log: () => {} });
  await guard.sync('a', { running: false, loopback: true, port: 28960 });
  await guard.sync('a', { running: true, loopback: false, port: 28960 });
  assert.deepEqual(binds, []);
  assert.equal(guard.state('a'), 'NONE');
  await guard.sync('a', { running: true, loopback: true, port: 28960 });
  await guard.sync('a', { running: true, loopback: true, port: 28960 }); // idempotent
  assert.deepEqual(binds, [['udp4', '0.0.0.0', 28960], ['udp6', '::', 28960]]);
  assert.equal(guard.state('a'), 'HELD');
  await guard.sync('a', { running: false, loopback: true, port: 28960 });
  assert.deepEqual(closes, [['udp4', 28960], ['udp6', 28960]]);
  assert.equal(guard.state('a'), 'NONE');
  const linux = new LoopbackPortGuard({ platform: 'linux', bind: async () => assert.fail('no bind on Linux') });
  await linux.sync('a', { running: true, loopback: true, port: 28960 });
  assert.equal(linux.state('a'), 'NONE');
});

test('a wildcard already taken (game client first) leaves the guard UNAVAILABLE, not failing', async () => {
  const logs = [];
  const guard = new LoopbackPortGuard({ platform: 'win32', bind: async () => { throw Object.assign(new Error('bind EADDRINUSE'), { code: 'EADDRINUSE' }); }, log: message => logs.push(message) });
  await guard.sync('a', { running: true, loopback: true, port: 28960 });
  assert.equal(guard.state('a'), 'UNAVAILABLE');
  assert.match(logs[0], /0\.0\.0\.0: EADDRINUSE, ::: EADDRINUSE/);
  await guard.releaseAll();
  assert.equal(guard.state('a'), 'NONE');
});

// The native behaviour the fix relies on: Windows lets a wildcard bind sit next to 127.0.0.1:<port>,
// so the guard takes it, the "client" bind then fails, and the server socket still gets loopback packets.
test('Windows: with the guard a later wildcard bind fails and loopback packets still reach the server', { skip: process.platform !== 'win32' && 'Windows socket semantics' }, async t => {
  const server = await bound('udp4', '127.0.0.1');
  t.after(() => closed(server));
  const { port } = server.address();
  const guard = new LoopbackPortGuard({ log: () => {} });
  t.after(() => guard.releaseAll());
  await guard.sync('a', { running: true, loopback: true, port });
  assert.equal(guard.state('a'), 'HELD');
  await assert.rejects(bound('udp4', '0.0.0.0', port), { code: 'EADDRINUSE' });
  const received = new Promise(resolve => server.once('message', message => resolve(message.toString())));
  const sender = await bound('udp4', '127.0.0.1');
  t.after(() => closed(sender));
  sender.send('getinfo', port, '127.0.0.1');
  assert.equal(await received, 'getinfo');
  await guard.release('a');
  const client = await bound('udp4', '0.0.0.0', port); // free again once released
  await closed(client);
});

// PR #107 review: with the IPv4 wildcard taken (game client first) a successful IPv6 bind is no HELD guard.
test('only the IPv4 guard counts as HELD', async () => {
  const guard = new LoopbackPortGuard({ platform: 'win32', log: () => {}, bind: async type => { if (type === 'udp4') throw Object.assign(new Error('bind EADDRINUSE'), { code: 'EADDRINUSE' }); return { close: done => done() }; } });
  await guard.sync('a', { running: true, loopback: true, port: 28960 });
  assert.equal(guard.state('a'), 'UNAVAILABLE');
  await guard.releaseAll();
});

// PR #107 review: an UNAVAILABLE guard is retried, the game client may have closed since.
test('an unavailable guard is tried again on the next sync', async () => {
  let busy = true;
  const guard = new LoopbackPortGuard({ platform: 'win32', log: () => {}, bind: async () => { if (busy) throw Object.assign(new Error('bind EADDRINUSE'), { code: 'EADDRINUSE' }); return { close: done => done() }; } });
  await guard.sync('a', { running: true, loopback: true, port: 28960 });
  assert.equal(guard.state('a'), 'UNAVAILABLE');
  busy = false;
  await guard.sync('a', { running: true, loopback: true, port: 28960 });
  assert.equal(guard.state('a'), 'HELD');
  await guard.releaseAll();
});