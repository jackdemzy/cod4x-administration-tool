import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { openSession } from '../lib/ssh-transport.mjs';
import { RemoteSessionPool } from '../lib/remote-session-pool.mjs';
import { generateTestKeyPair } from './support/ssh-keys.mjs';

// Security/debug check 2026-12-08 (M-1): after the SSH connection dropped, ssh2 threw "Not connected"
// without a code, the pool kept the dead session and every remote call failed until a backend restart.
const require = createRequire(import.meta.url);
const { Server, utils } = require('ssh2');

test('a dropped SSH connection is detected and the pool logs in again', async t => {
  // ssh2 sometimes generates an ed25519 key it cannot parse again (Windows CI run of this PR); the shared
  // helper retries until both halves parse.
  const hostKey = generateTestKeyPair();
  const userKey = generateTestKeyPair();
  const connections = [];
  const server = new Server({ hostKeys: [hostKey.private] }, client => {
    connections.push(client);
    client.on('authentication', context => (context.method === 'publickey' ? context.accept() : context.reject(['publickey'])));
    client.on('session', accept => accept().on('exec', acceptExec => { const stream = acceptExec(); stream.write('ok\n'); stream.exit(0); stream.end(); }));
    client.on('error', () => {});
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const { port } = server.address();
  const fingerprint = crypto.createHash('sha256').update(utils.parseKey(hostKey.public).getPublicSSH()).digest('hex');
  let logins = 0;
  const pool = new RemoteSessionPool({ connect: async () => {
    logins++;
    return { session: await openSession({ host: { host: '127.0.0.1', port, username: 'tester', hostKeySha256: fingerprint }, privateKey: userKey.private }) };
  } });
  t.after(() => pool.closeAll());
  const run = () => pool.use('lab', ({ session }) => session.exec('true', { timeoutMs: 5000 }));

  assert.equal((await run()).stdout.toString().trim(), 'ok');
  assert.equal(logins, 1);
  let session;
  await pool.use('lab', context => { session = context.session; });
  assert.equal(session.closed, false);

  for (const connection of connections) connection.end(); // host reboot or network reset
  const deadline = Date.now() + 5000;
  while (!session.closed && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(session.closed, true, 'the dead session must be marked closed');
  await assert.rejects(session.exec('true'), { code: 'REMOTE_CONNECT_FAILED' });
  await assert.rejects(session.sftp(), { code: 'REMOTE_CONNECT_FAILED' });

  assert.equal((await run()).stdout.toString().trim(), 'ok', 'the next call logs in again');
  assert.equal(logins, 2);
  assert.equal((await run()).stdout.toString().trim(), 'ok');
  assert.equal(logins, 2, 'the fresh session is reused');
});

test('the pool drops a session that reports itself closed before handing it out', async () => {
  let connects = 0;
  const sessions = [];
  const pool = new RemoteSessionPool({ connect: async () => { connects++; const session = { closed: false, close() { this.closed = true; } }; sessions.push(session); return { session }; } });
  await pool.use('lab', async () => {});
  sessions[0].closed = true;
  await pool.use('lab', async ({ session }) => assert.equal(session, sessions[1]));
  assert.equal(connects, 2);
  pool.closeAll();
});
