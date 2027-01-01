import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isSecretCvar, redactRuntimeArguments, redactRuntimeOutput, redactAuthCommands, redactProcessInfo } from '../lib/runtime-secret-redaction.mjs';
import { sweepLaunchFiles, writeLaunchFile, removeLaunchFile, waitExecuted } from '../lib/launch-secrets-file.mjs';
import { RemoteSessionPool } from '../lib/remote-session-pool.mjs';
import { RemoteSessions } from '../lib/remote-sessions.mjs';
import { validatePushSubscription, decryptPushPayload, encryptPushPayload, validateVapidKeys, createVapidKeys, vapidAuthorization, sendPush } from '../lib/web-push.mjs';
import { MonitorStore } from '../lib/monitor-store.mjs';

// Block 24 phase I: error and edge paths of security- and storage-related modules that the
// coverage report (docs/COVERAGE.md, risk 0) showed as never taken.
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cod4x-gaps-'));

test('secret redaction: odd inputs, every set form, process info without fields', () => {
  assert.equal(isSecretCvar(undefined), false);
  assert.equal(isSecretCvar('RCON_PASSWORD'), true);
  assert.deepEqual(redactRuntimeArguments('not an array'), []);
  assert.deepEqual(redactRuntimeArguments(['SETA', 'sv_authtoken', 'x', 'set', 'sv_hostname', 'Name']), ['SETA', 'sv_authtoken', '[redacted]', 'set', 'sv_hostname', 'Name']);
  assert.deepEqual(redactRuntimeArguments(['+set', 'rcon_password']), ['+set', 'rcon_password'], 'a name without value is left as is');
  assert.equal(redactRuntimeOutput(undefined), '');
  assert.equal(redactAuthCommands(null), '');
  assert.equal(redactRuntimeOutput('a\ng_password hunter2 more\nb'), 'a\ng_password [redacted]\nb');
  assert.equal(redactProcessInfo(null), null);
  assert.equal(redactProcessInfo('text'), 'text');
  assert.deepEqual(redactProcessInfo({ pid: 1 }), { pid: 1 });
  assert.deepEqual(redactProcessInfo({ commandLine: 'x +set rcon_password s', argv: ['+set', 'rcon_password', 's'] }), { commandLine: 'x +set rcon_password [redacted]', argv: ['+set', 'rcon_password', '[redacted]'] });
});

test('launch secrets file: missing folder, a failed write is removed and wiped, foreign names ignored, timeout', async t => {
  const dir = tmp();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  assert.equal(await sweepLaunchFiles(path.join(dir, 'absent')), 0);
  const notDir = path.join(dir, 'file');
  fs.writeFileSync(notDir, 'x');
  await assert.rejects(sweepLaunchFiles(notDir), error => error.code === 'ENOTDIR');
  const secret = Buffer.from('set rcon_password secret');
  await assert.rejects(writeLaunchFile(path.join(notDir, 'main'), secret), error => ['ENOTDIR', 'EEXIST'].includes(error.code));
  assert.ok(secret.every(byte => byte === 0), 'content wiped after a failed write');
  const main = path.join(dir, 'main');
  const name = await writeLaunchFile(main, Buffer.from('set a b'));
  await removeLaunchFile(main, '../file');
  assert.ok(fs.existsSync(notDir), 'a name outside the pattern is not removed');
  await removeLaunchFile(main, name);
  assert.equal(fs.existsSync(path.join(main, name)), false);
  let calls = 0;
  assert.equal(await waitExecuted(async () => { calls++; if (calls === 1) throw new Error('not yet'); return 'other'; }, name, { timeoutMs: 30, pollMs: 5 }), false);
  assert.ok(calls >= 2);
});

test('remote session pool: needs connect, drop and closeAll close sessions, a broken close is ignored', async () => {
  assert.throws(() => new RemoteSessionPool({}), TypeError);
  const closed = [];
  const pool = new RemoteSessionPool({ connect: async id => ({ session: { close() { closed.push(id); if (id === 'bad') throw new Error('already closed'); } } }), idleMs: 10_000 });
  await pool.use('a', async () => 1);
  await pool.use('bad', async () => 2);
  pool.drop('missing');
  pool.drop('a');
  assert.deepEqual(closed, ['a']);
  pool.closeAll();
  assert.deepEqual(closed, ['a', 'bad']);
  // An action error that is not a transport error keeps the session.
  let connects = 0;
  const kept = new RemoteSessionPool({ connect: async () => { connects++; return { session: { close() {} } }; } });
  await assert.rejects(kept.use('h', async () => { throw Object.assign(new Error('x'), { code: 'REMOTE_COMMAND_FAILED' }); }));
  await kept.use('h', async () => 0);
  assert.equal(connects, 1);
  kept.closeAll();
});

test('remote sessions: cap, empty tokens, revoke, roles and expired entries in the list', () => {
  let now = 1_000;
  const sessions = new RemoteSessions({ now: () => now, maxSessions: 2, idleMs: 100, maxMs: 1_000 });
  const first = sessions.create({ username: 'A', role: 'viewer' });
  sessions.create({ username: 'b', role: 'viewer' });
  const third = sessions.create({ username: 'a', role: 'viewer', mfa: 1 });
  assert.equal(sessions.get(first.token), null, 'oldest out at the cap');
  assert.equal(sessions.get(''), null);
  assert.equal(sessions.get('unknown'), null);
  assert.equal(sessions.destroy(''), false);
  assert.equal(sessions.revoke('nope'), false);
  sessions.setRole('A', 'operator');
  assert.equal(sessions.get(third.token).role, 'operator');
  assert.equal(sessions.get(third.token).mfa, true);
  now += 150;
  assert.deepEqual(sessions.list(), [], 'idle sessions are not listed');
  assert.equal(sessions.revokeUser(null), 0);
  assert.equal(sessions.revokeAll(), 2);
});

test('web push: endpoint, key and padding errors, VAPID checks, network and HTTP results', async () => {
  const ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys();
  const keys = { p256dh: ecdh.getPublicKey().toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') };
  const code = expected => error => error.code === expected;
  assert.throws(() => validatePushSubscription(null), code('PUSH_ENDPOINT_INVALID'));
  assert.throws(() => validatePushSubscription({ endpoint: 'not a url' }), code('PUSH_ENDPOINT_INVALID'));
  assert.throws(() => validatePushSubscription({ endpoint: 'https://user@fcm.googleapis.com/x', keys }), code('PUSH_ENDPOINT_INVALID'));
  assert.throws(() => validatePushSubscription({ endpoint: 'https://fcm.googleapis.com:8443/x', keys }), code('PUSH_ENDPOINT_INVALID'));
  assert.throws(() => validatePushSubscription({ endpoint: 'https://notify.windows.com/x', keys }), code('PUSH_SERVICE_NOT_ALLOWED'), 'bare suffix is not a host');
  const offCurve = Buffer.alloc(65, 1); offCurve[0] = 4;
  assert.throws(() => validatePushSubscription({ endpoint: 'https://fcm.googleapis.com/x', keys: { ...keys, p256dh: offCurve.toString('base64url') } }), code('PUSH_KEYS_INVALID'));
  const subscription = validatePushSubscription({ endpoint: 'https://x.notify.windows.com/p', keys });
  const body = encryptPushPayload(subscription, 'hello');
  assert.equal(decryptPushPayload(body, { privateKey: ecdh.getPrivateKey().toString('base64url'), auth: keys.auth }), 'hello');
  // A record of only zero padding (no delimiter) is refused.
  const salt = body.subarray(0, 16), sender = body.subarray(21, 86);
  const shared = ecdh.computeSecret(sender);
  const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();
  const authSecret = Buffer.from(keys.auth, 'base64url');
  const ikm = hmac(hmac(authSecret, shared), Buffer.concat([Buffer.from('WebPush: info\0'), ecdh.getPublicKey(), sender, Buffer.from([1])]));
  const prk = hmac(salt, ikm);
  const cipher = crypto.createCipheriv('aes-128-gcm', hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01')).subarray(0, 16), hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01')).subarray(0, 12));
  const sealed = Buffer.concat([cipher.update(Buffer.alloc(8)), cipher.final(), cipher.getAuthTag()]);
  assert.throws(() => decryptPushPayload(Buffer.concat([body.subarray(0, 86), sealed]), { privateKey: ecdh.getPrivateKey().toString('base64url'), auth: keys.auth }), code('PUSH_PADDING_INVALID'));
  const vapid = createVapidKeys();
  assert.deepEqual(validateVapidKeys(vapid), vapid);
  assert.throws(() => validateVapidKeys({ privateKey: 'AAAA', publicKey: vapid.publicKey }), code('VAPID_KEYS_INVALID'));
  assert.throws(() => validateVapidKeys({ privateKey: createVapidKeys().privateKey, publicKey: vapid.publicKey }), code('VAPID_KEYS_INVALID'));
  assert.throws(() => vapidAuthorization(subscription.endpoint, vapid, { subject: 'http://x' }), code('VAPID_SUBJECT_INVALID'));
  const send = fetchImpl => sendPush({ endpoint: subscription.endpoint, keys }, { a: 1 }, { keys: vapid, subject: 'mailto:a@example.org', fetchImpl });
  assert.deepEqual(await send(async () => { throw Object.assign(new Error('t'), { name: 'TimeoutError' }); }), { ok: false, gone: false, status: null, code: 'PUSH_TIMEOUT' });
  assert.deepEqual(await send(async () => { throw new Error('reset'); }), { ok: false, gone: false, status: null, code: 'PUSH_NETWORK' });
  assert.deepEqual(await send(async () => ({ status: 410, arrayBuffer: async () => { throw new Error('no body'); } })), { ok: false, gone: true, status: 410, code: 'PUSH_HTTP_410' });
  assert.deepEqual(await send(async () => ({ status: 500, arrayBuffer: async () => new ArrayBuffer(0) })), { ok: false, gone: false, status: 500, code: 'PUSH_HTTP_500' });
  assert.deepEqual(await send(async () => ({ status: 201, arrayBuffer: async () => new ArrayBuffer(0) })), { ok: true, status: 201 });
});

test('monitor store: relative folder refused, torn lines and foreign files skipped, long ranges from disk, failed write reported', async t => {
  assert.throws(() => new MonitorStore({ directory: 'relative' }), error => error.code === 'MONITOR_STORE_INVALID');
  const dir = tmp();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const now = Date.UTC(2026, 11, 1, 12);
  const day = t0 => new Date(t0).toISOString().slice(0, 10);
  const older = now - 3 * 86_400_000;
  fs.writeFileSync(path.join(dir, `samples-${day(older)}.jsonl`), `${JSON.stringify({ t: older, id: 's1', up: true, p: 5, ms: 20 })}\n${JSON.stringify({ t: older + 1, id: 's1', up: false })}\n{"torn`);
  fs.writeFileSync(path.join(dir, `samples-${day(now)}.jsonl`), `${JSON.stringify({ t: now - 1000, id: 's1', up: true })}\nnull\n${JSON.stringify({ t: 'x', id: 's1' })}\n`);
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'ignored');
  const store = new MonitorStore({ directory: dir, now: () => now });
  await store.load();
  assert.equal(store.latest('s1').t, now - 1000);
  assert.equal(store.latest('none'), null);
  const week = await store.history('s1', '7d');
  assert.equal(week.polls, 3, 'the 7-day range reads the day files');
  assert.equal(week.availability, 2 / 3);
  const point = week.points.find(entry => entry.players === 5);
  assert.equal(point.latencyMs, 20);
  assert.ok(week.points.some(entry => entry.players === 0 && entry.latencyMs === 0), 'an answered poll without players and latency counts as 0');
  const empty = await new MonitorStore({ directory: path.join(dir, 'absent'), now: () => now }).history('s1', '30d');
  assert.equal(empty.availability, null);
  assert.equal(await new MonitorStore({ directory: path.join(dir, 'absent2'), now: () => now }).prune(), 0);
  // A write into a folder that turned into a file is reported, not thrown.
  const blocked = path.join(dir, 'blocked');
  const broken = new MonitorStore({ directory: blocked, now: () => now });
  fs.writeFileSync(blocked, 'file');
  const errors = [];
  const original = console.error;
  console.error = message => errors.push(String(message));
  try { await broken.append({ t: now, id: 'x', up: true }); } finally { console.error = original; }
  // Linux reports a path below a file as ENOTDIR, Windows as ENOENT.
  assert.match(errors.join('\n'), /\[monitor\] samples not written: (?:ENOTDIR|ENOENT)/);
});

test('B3 plugin validation: bad byte input, path lines without option, XML edge cases, code as bytes', async () => {
  const { checkB3PluginText, unsafeB3PathLine, validateB3PluginXml, validateB3PluginCode } = await import('../lib/b3-plugin-validate.mjs');
  assert.throws(() => checkB3PluginText(42), error => error.code === 'B3_PLUGIN_CONFIG_INVALID');
  assert.throws(() => checkB3PluginText(new Uint8Array([0xff, 0xfe])), error => error.code === 'B3_PLUGIN_CONFIG_INVALID');
  assert.throws(() => checkB3PluginText(new Uint8Array(256 * 1024 + 1)), error => error.code === 'B3_PLUGIN_CONFIG_INVALID');
  assert.equal(unsafeB3PathLine('[s]\n/etc/passwd\n', 'ini'), 2, 'a line without "=" is judged as a value');
  assert.equal(unsafeB3PathLine('[DEFAULT]\nbase: b3\n[s]\nx: %(base)s/log\n', 'ini'), 4, 'a DEFAULT reference counts');
  assert.deepEqual(validateB3PluginXml('\uFEFF<configuration/>'), { ok: true }, 'byte order mark');
  assert.equal(validateB3PluginXml('<configuration><1/></configuration>').ok, false, 'tag name must start with a letter');
  assert.equal(validateB3PluginXml('<configuration a="1"').ok, false, 'unclosed start tag');
  assert.equal(validateB3PluginXml('<configuration a="x<y"/>').ok, false, '"<" inside an attribute');
  assert.equal(validateB3PluginXml('<configuration a="1/>').ok, false, 'unterminated attribute');
  const code = Buffer.from('from b3.plugin import Plugin\nclass ExamplePlugin(Plugin):\n    pass\n');
  assert.doesNotThrow(() => validateB3PluginCode('example', code), 'code as bytes');
});

// 2026-12-02 desktop run: the cold Windows core ran +exec after ~15 s; the old 15 s wait removed the
// file first ("couldn't exec launch-....cfg") and RCON stayed unset ("Transfer unknown").
test('launch file wait allows a slow core start and ends early on a failed exec or an exited core', async () => {
  const { LAUNCH_FILE_WAIT_MS } = await import('../lib/launch-secrets-file.mjs');
  assert.ok(LAUNCH_FILE_WAIT_MS >= 60_000, 'a cold core start can take longer than 15 s');
  const name = `launch-${crypto.randomUUID()}.cfg`;
  let started = Date.now();
  assert.equal(await waitExecuted(async () => `Logfile opened\ncouldn't exec ${name}\nexecing server.cfg`, name, { timeoutMs: 10_000, pollMs: 5 }), false);
  assert.ok(Date.now() - started < 2_000, 'a failed exec ends the wait at once');
  started = Date.now();
  assert.equal(await waitExecuted(async () => 'still loading', name, { timeoutMs: 10_000, pollMs: 5, running: async () => false }), false);
  assert.ok(Date.now() - started < 2_000, 'an exited core ends the wait at once');
  let polls = 0;
  assert.equal(await waitExecuted(async () => (++polls > 3 ? `execing ${name}` : 'loading iwd files'), name, { timeoutMs: 10_000, pollMs: 5 }), true);
});