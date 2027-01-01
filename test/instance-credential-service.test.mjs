import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { InstanceCredentialService } from '../lib/instance-credential-service.mjs';

const passphrase = 'Disposable service passphrase!';

test('runtime credential scope isolates one instance and wipes supplied buffers on completion', () => fixture(async service => {
  await service.initialize(passphrase); await service.unlock(passphrase);
  let snapshot = await service.status();
  snapshot = await service.set('server-a', 'rcon', { value: 'Scoped-Rcon-123!', expectedSha256: snapshot.sha256 });
  snapshot = await service.set('server-a', 'join', { value: 'Scoped-Join-123!', expectedSha256: snapshot.sha256 });
  await service.set('server-b', 'master', { value: 'A'.repeat(32), expectedSha256: snapshot.sha256 });
  let supplied;
  assert.equal(await service.withRuntimeCredentials('server-a', async (credentials, signal) => {
    supplied = credentials;
    assert.equal(signal.aborted, false);
    assert.equal(credentials.rcon.toString(), 'Scoped-Rcon-123!');
    assert.equal(credentials.join.toString(), 'Scoped-Join-123!');
    assert.equal(credentials.master, null);
    return 'completed';
  }), 'completed');
  assert.ok(supplied.rcon.every(value => value === 0));
  assert.ok(supplied.join.every(value => value === 0));
  service.lock();
}));

test('lock aborts an active runtime credential scope and wipes it before returning', () => fixture(async service => {
  await service.initialize(passphrase); await service.unlock(passphrase);
  await service.set('server-a', 'join', { value: 'Scoped-Join-123!', expectedSha256: (await service.status()).sha256 });
  await assert.rejects(service.withRuntimeCredentials('server-a', async (credentials, signal) => {
    signal.addEventListener('abort', () => assert.ok(credentials.join.every(value => value === 0)), { once: true });
    service.lock();
    assert.equal(signal.aborted, true);
    assert.ok(credentials.join.every(value => value === 0));
    return 'must-not-succeed';
  }), { code: 'VAULT_LOCKED' });
  await assert.rejects(service.withRuntimeCredentials('server-a', () => assert.fail('Locked scope must not call consumer')), { code: 'VAULT_LOCKED' });
}));

test('runtime scope wipes buffers on consumer failure and refuses concurrent vault mutations', () => fixture(async service => {
  await service.initialize(passphrase); await service.unlock(passphrase);
  const current = await service.set('server-a', 'rcon', { value: 'Scoped-Rcon-123!', expectedSha256: (await service.status()).sha256 });
  let supplied;
  await assert.rejects(service.withRuntimeCredentials('server-a', async credentials => {
    supplied = credentials.rcon;
    await assert.rejects(service.remove('server-a', 'rcon', { expectedSha256: current.sha256 }), { code: 'VAULT_OPERATION_BUSY' });
    throw Object.assign(new Error('CONTROLLED_CONSUMER_FAILURE'), { code: 'CONTROLLED_CONSUMER_FAILURE' });
  }), { code: 'CONTROLLED_CONSUMER_FAILURE' });
  assert.ok(supplied.every(value => value === 0));
  assert.equal((await service.instanceStatus('server-a')).rcon.configured, true);
  service.lock();
}));

test('runtime scope detects identity replacement during consumption and releases buffers', () => fixture(async (service, root, resolveInstance, births) => {
  await service.initialize(passphrase); await service.unlock(passphrase);
  await service.set('server-a', 'rcon', { value: 'Scoped-Rcon-123!', expectedSha256: (await service.status()).sha256 });
  let supplied;
  await assert.rejects(service.withRuntimeCredentials('server-a', async credentials => {
    supplied = credentials.rcon;
    births.set('server-a', '2026-10-15T10:00:00.000Z');
  }), { code: 'VAULT_CONFLICT' });
  assert.ok(supplied.every(value => value === 0));
  service.lock();
}));

test('runtime scope rejects an externally replaced vault before reporting successful transfer', () => fixture(async (service, root) => {
  await service.initialize(passphrase); await service.unlock(passphrase);
  await service.set('server-a', 'rcon', { value: 'Scoped-Rcon-123!', expectedSha256: (await service.status()).sha256 });
  let supplied;
  const file = path.join(root, 'credential-vault', 'vault.json');
  await assert.rejects(service.withRuntimeCredentials('server-a', async credentials => {
    supplied = credentials.rcon;
    // Valid envelope bytes with a changed file snapshot must still conflict.
    await fs.appendFile(file, '\n');
  }), { code: 'VAULT_CONFLICT' });
  assert.ok(supplied.every(value => value === 0));
  assert.equal((await service.status()).locked, true);
}));
test('conflict self-lock from a concurrent reader aborts and wipes the active runtime scope immediately', () => fixture(async (service, root) => {
  await service.initialize(passphrase); await service.unlock(passphrase);
  await service.set('server-a', 'rcon', { value: 'Scoped-Rcon-123!', expectedSha256: (await service.status()).sha256 });
  const file = path.join(root, 'credential-vault', 'vault.json');
  let supplied, abortedBeforeReturn = false, wipedBeforeReturn = false;
  await assert.rejects(service.withRuntimeCredentials('server-a', async (credentials, signal) => {
    supplied = credentials.rcon;
    await fs.appendFile(file, '\n');
    // A metadata reader outside the exclusive scope detects the replaced vault.
    await assert.rejects(service.instanceStatus('server-a'), { code: 'VAULT_CONFLICT' });
    abortedBeforeReturn = signal.aborted;
    wipedBeforeReturn = credentials.rcon.every(value => value === 0);
    return 'must-not-succeed';
  }), { code: 'VAULT_LOCKED' });
  assert.equal(abortedBeforeReturn, true);
  assert.equal(wipedBeforeReturn, true);
  assert.ok(supplied.every(value => value === 0));
  assert.equal((await service.status()).locked, true);
}));

async function fixture(action) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cod4x-credential-service-'));
  const births = new Map([['server-a', '2026-10-04T10:00:00.000Z'], ['server-b', '2026-10-04T10:00:01.000Z']]);
  const resolveInstance = id => {
    if (!['server-a', 'server-b'].includes(id)) throw Object.assign(new Error('Missing test instance'), { code: 'INSTANCE_NOT_FOUND' });
    return { id, homePath: path.join(root, 'servers', id), createdAt: births.get(id) };
  };
  try { await action(new InstanceCredentialService({ dataRoot: root, resolveInstance }), root, resolveInstance, births); }
  finally { await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
}

test('credential service isolates instances and returns only metadata, survives encrypted restart and removal', () => fixture(async (service, root, resolveInstance) => {
  assert.deepEqual(await service.status(), { initialized: false, locked: true, sha256: null });
  await service.initialize(passphrase);
  assert.equal((await service.instanceStatus('server-a')).rcon.configured, null);
  await service.unlock(passphrase);
  const before = await service.status();
  const secret = 'Disposable-Rcon-123!';
  const applied = await service.set('server-a', 'rcon', { value: secret, expectedSha256: before.sha256 });
  assert.equal(applied.verified, true);
  const metadata = await service.instanceStatus('server-a');
  assert.equal(metadata.rcon.configured, true);
  assert.equal(metadata.master.configured, false);
  assert.ok(!JSON.stringify(metadata).includes(secret));
  assert.equal((await service.instanceStatus('server-b')).rcon.configured, false);
  const resolved = await service.resolve('server-a', 'rcon');
  assert.equal(resolved.toString(), secret); resolved.fill(0);
  await assert.rejects(service.resolve('server-b', 'rcon'), { code: 'CREDENTIAL_NOT_CONFIGURED' });
  const stored = await fs.readFile(path.join(root, 'credential-vault', 'vault.json'), 'utf8');
  assert.ok(!stored.includes(secret));
  const restarted = new InstanceCredentialService({ dataRoot: root, resolveInstance });
  assert.equal((await restarted.status()).locked, true);
  await assert.rejects(restarted.resolve('server-a', 'rcon'), { code: 'VAULT_LOCKED' });
  await restarted.unlock(passphrase);
  assert.equal((await restarted.instanceStatus('server-a')).rcon.referenceId, metadata.rcon.referenceId);
  const removed = await restarted.remove('server-a', 'rcon', { expectedSha256: applied.sha256 });
  assert.equal(removed.verified, true);
  assert.equal((await restarted.instanceStatus('server-a')).rcon.configured, false);
  restarted.lock(); service.lock();
}));

test('recreated instance with a reused display ID cannot inherit archived credentials', () => fixture(async (service, root, resolveInstance, births) => {
  await service.initialize(passphrase); await service.unlock(passphrase);
  const before = await service.status();
  await service.set('server-a', 'rcon', { value: 'Archived-Secret-123!', expectedSha256: before.sha256 });
  births.set('server-a', '2026-10-04T11:00:00.000Z');
  assert.equal((await service.instanceStatus('server-a')).rcon.configured, false);
  await assert.rejects(service.resolve('server-a', 'rcon'), { code: 'CREDENTIAL_NOT_CONFIGURED' });
  service.lock();
}));

test('credential mutations reject unsupported kinds, invalid values, unknown instances and stale snapshots', () => fixture(async service => {
  await service.initialize(passphrase); await service.unlock(passphrase);
  const before = await service.status();
  for (const [kind, value] of [['unknown', 'private-value'], ['rcon', 'short'], ['rcon', 'secret;quit'], ['master', 'not-a-32-character-token']]) {
    await assert.rejects(service.set('server-a', kind, { value, expectedSha256: before.sha256 }), error => {
      assert.equal(error.code, 'CREDENTIAL_INVALID'); assert.ok(!error.message.includes(value)); return true;
    });
  }
  await assert.rejects(service.set('missing', 'rcon', { value: 'Disposable-123!', expectedSha256: before.sha256 }), { code: 'INSTANCE_NOT_FOUND' });
  const applied = await service.set('server-a', 'rcon', { value: 'Disposable-123!', expectedSha256: before.sha256 });
  await assert.rejects(service.set('server-b', 'rcon', { value: 'Disposable-456!', expectedSha256: before.sha256 }), { code: 'VAULT_CONFLICT' });
  assert.equal((await service.status()).sha256, applied.sha256);
  assert.equal((await service.instanceStatus('server-b')).rcon.configured, false);
  service.lock();
}));

test('b3db accepts a DB password and rejects @', () => fixture(async service => {
  await service.initialize(passphrase); await service.unlock(passphrase);
  let snapshot = await service.status();
  for (const value of ['pass@word1', 'pass word1', 'short']) {
    await assert.rejects(service.set('server-a', 'b3db', { value, expectedSha256: snapshot.sha256 }), error => {
      assert.equal(error.code, 'CREDENTIAL_INVALID'); assert.ok(!error.message.includes(value)); return true;
    });
  }
  await service.set('server-a', 'b3db', { value: 'Db-Pass:/x+1', expectedSha256: snapshot.sha256 });
  const status = await service.instanceStatus('server-a');
  assert.equal(status.b3db.configured, true);
  assert.ok(!JSON.stringify(status).includes('Db-Pass'));
  service.lock();
}));

test('b3db is returned in the runtime credential scope and wiped afterwards', () => fixture(async service => {
  await service.initialize(passphrase); await service.unlock(passphrase);
  await service.set('server-a', 'b3db', { value: 'Db-Pass-123!', expectedSha256: (await service.status()).sha256 });
  let supplied;
  await service.withRuntimeCredentials('server-a', async credentials => { supplied = credentials; assert.equal(credentials.b3db.toString(), 'Db-Pass-123!'); });
  assert.ok(supplied.b3db.every(value => value === 0));
  await service.withRuntimeCredentials('server-b', async credentials => assert.equal(credentials.b3db, null));
  service.lock();
}));

test('decoding an existing vault without b3db still works', () => fixture(async (service, root, resolveInstance) => {
  await service.initialize(passphrase); await service.unlock(passphrase);
  await service.set('server-a', 'rcon', { value: 'Old-Rcon-123!', expectedSha256: (await service.status()).sha256 });
  const restarted = new InstanceCredentialService({ dataRoot: root, resolveInstance });
  await restarted.unlock(passphrase);
  const status = await restarted.instanceStatus('server-a');
  assert.deepEqual([status.rcon.configured, status.b3db.configured], [true, false]);
  restarted.lock(); service.lock();
}));

test('b3auth passwords are set and cleared per level and listed without values', () => fixture(async service => {
  await service.initialize(passphrase); await service.unlock(passphrase);
  await service.setB3AuthPassword('server-a', { level: 100, value: 'hunter22', expectedSha256: (await service.status()).sha256 });
  await service.setB3AuthPassword('server-a', { level: 20, value: 'mod-pass', expectedSha256: (await service.status()).sha256 });
  let status = await service.instanceStatus('server-a');
  assert.deepEqual(status.b3auth.levels, [20, 100]);
  assert.ok(!JSON.stringify(status).includes('hunter22'));
  await service.setB3AuthPassword('server-a', { level: 100, value: null, expectedSha256: (await service.status()).sha256 });
  status = await service.instanceStatus('server-a');
  assert.deepEqual(status.b3auth.levels, [20]);
  await service.withRuntimeCredentials('server-a', async credentials => assert.deepEqual(JSON.parse(credentials.b3auth.toString()), { 20: 'mod-pass' }));
  await service.withRuntimeCredentials('server-b', async credentials => assert.equal(credentials.b3auth, null));
  service.lock();
}));

test('b3auth rejects invalid passwords and levels, the generic path and a locked vault', () => fixture(async service => {
  await service.initialize(passphrase); await service.unlock(passphrase);
  const snapshot = await service.status();
  for (const value of ['abc', 'x'.repeat(65), 'a b c d', 'pa"ss', 'pa;ss', 'pa\\ss', '<pass>', 'pa&ss']) {
    await assert.rejects(service.setB3AuthPassword('server-a', { level: 100, value, expectedSha256: snapshot.sha256 }), error => {
      assert.equal(error.code, 'B3_AUTH_PASSWORD_INVALID'); assert.ok(!error.message.includes(value)); return true;
    });
  }
  await assert.rejects(service.setB3AuthPassword('server-a', { level: 21, value: 'goodpass', expectedSha256: snapshot.sha256 }), { code: 'B3_AUTH_PASSWORD_INVALID' });
  await assert.rejects(service.set('server-a', 'b3auth', { value: '{"100":"goodpass"}', expectedSha256: snapshot.sha256 }), { code: 'CREDENTIAL_INVALID' });
  service.lock();
  await assert.rejects(service.setB3AuthPassword('server-a', { level: 100, value: 'goodpass', expectedSha256: snapshot.sha256 }), { code: 'VAULT_LOCKED' });
}));

test('I5: the per-instance credential digest follows only that instance and carries no value', () => fixture(async service => {
  await service.initialize(passphrase); await service.unlock(passphrase);
  const a0 = (await service.instanceStatus('server-a')).digest, b0 = (await service.instanceStatus('server-b')).digest;
  assert.match(a0, /^[0-9a-f]{64}$/);
  await service.set('server-a', 'rcon', { value: 'Digest-Rcon-1', expectedSha256: (await service.status()).sha256 });
  const a1 = (await service.instanceStatus('server-a')).digest;
  assert.notEqual(a1, a0);
  assert.equal((await service.instanceStatus('server-b')).digest, b0, 'another instance is not affected');
  assert.equal((await service.instanceStatus('server-a')).digest, a1, 'stable without a change');
  service.lock();
  assert.equal((await service.instanceStatus('server-a')).digest, null);
}));

// Security audit 4.18.26 (A4-6): every vault lock is announced, so pooled SSH sessions end with it.
test('the onLock hook runs on every lock', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cod4x-credential-service-'));
  try {
    let locks = 0;
    const service = new InstanceCredentialService({ dataRoot: root, resolveInstance: () => { throw new Error('unused'); }, onLock: () => { locks++; } });
    await service.initialize(passphrase);
    await service.unlock(passphrase);
    const before = locks;
    service.lock();
    assert.equal(locks, before + 1);
    assert.throws(() => new InstanceCredentialService({ dataRoot: root, resolveInstance: () => {}, onLock: 'x' }), { code: 'CREDENTIAL_INVALID' });
  } finally { await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});

test('Block 25: the iw4m account is set, reported without its password, handed to the runtime and removed', () => fixture(async service => {
  await service.initialize(passphrase); await service.unlock(passphrase);
  let status = await service.instanceStatus('server-a');
  assert.deepEqual([status.iw4m.set, status.iw4m.clientId, status.iw4m.state], [false, null, 'NOT_CONFIGURED']);
  assert.deepEqual(await service.setIw4mAccount('server-a', { account: { clientId: 5, password: 'Iw4m-Owner-pass!' }, expectedSha256: (await service.status()).sha256 }), { set: true, clientId: 5 });
  status = await service.instanceStatus('server-a');
  assert.deepEqual([status.iw4m.set, status.iw4m.clientId, status.iw4m.configured], [true, 5, true]);
  assert.ok(!JSON.stringify(status).includes('Iw4m-Owner-pass!'));
  let supplied;
  await service.withRuntimeCredentials('server-a', async credentials => { supplied = credentials.iw4m; assert.deepEqual(JSON.parse(credentials.iw4m.toString()), { clientId: 5, password: 'Iw4m-Owner-pass!' }); });
  assert.ok(supplied.every(value => value === 0), 'the account buffer is wiped after the scope');
  await service.withRuntimeCredentials('server-b', async credentials => assert.equal(credentials.iw4m, null));
  assert.deepEqual(await service.setIw4mAccount('server-a', { account: null, expectedSha256: (await service.status()).sha256 }), { set: false, clientId: null });
  assert.equal((await service.instanceStatus('server-a')).iw4m.set, false);
  service.lock();
  assert.equal((await service.instanceStatus('server-a')).iw4m.set, null);
}));

test('Block 25: invalid iw4m accounts, the generic path and a locked vault are refused', () => fixture(async service => {
  await service.initialize(passphrase); await service.unlock(passphrase);
  const expectedSha256 = (await service.status()).sha256;
  for (const account of [{ clientId: 0, password: 'goodpass1' }, { clientId: -1, password: 'goodpass1' }, { clientId: 1.5, password: 'goodpass1' }, { clientId: '5', password: 'goodpass1' },
    { clientId: 5, password: 'short' }, { clientId: 5, password: 'has space1' }, { clientId: 5, password: 'x'.repeat(129) }, { clientId: 5, password: 'goodpass1', extra: 1 }, { clientId: 5 }, []]) {
    await assert.rejects(service.setIw4mAccount('server-a', { account, expectedSha256 }), error => {
      assert.equal(error.code, 'CREDENTIAL_INVALID');
      assert.ok(!error.message.includes('goodpass1'));
      return true;
    }, JSON.stringify(account));
  }
  await assert.rejects(service.setIw4mAccount('server-a', { account: { clientId: 5, password: 'goodpass1' } }), { code: 'CREDENTIAL_INVALID' });
  await assert.rejects(service.set('server-a', 'iw4m', { value: '{"clientId":5,"password":"goodpass1"}', expectedSha256 }), { code: 'CREDENTIAL_INVALID' });
  service.lock();
  await assert.rejects(service.setIw4mAccount('server-a', { account: { clientId: 5, password: 'goodpass1' }, expectedSha256 }), { code: 'VAULT_LOCKED' });
}));

test('SourceBans and Neho access are stored as address plus key and refused when they would break the launch file', () => fixture(async service => {
  await service.initialize(passphrase); await service.unlock(passphrase);
  const save = async (kind, access) => service.set('server-a', kind, { value: JSON.stringify(access), expectedSha256: (await service.status()).sha256 });
  for (const access of [{ url: 'ftp://bans.example', key: 'k' }, { url: 'https://bans.example/"x', key: 'k' }, { url: 'https://bans.example', key: 'a;quit' },
    { url: 'https://bans.example', key: 'a\\b' }, { url: 'https://bans.example', key: 'a\nquit' }, { url: 'https://bans.example' }, { url: 'https://bans.example', key: '' }, { url: 'https://', key: 'k' }]) {
    await assert.rejects(save('sourcebans', access), { code: 'CREDENTIAL_INVALID' }, JSON.stringify(access));
  }
  await save('sourcebans', { url: 'https://bans.example/api', key: 'Key-1234' });
  await save('neho', { url: 'http://shots.example/up.php', key: 'Shot-1234' });
  const status = await service.instanceStatus('server-a');
  assert.deepEqual([status.sourcebans.configured, status.neho.configured], [true, true]);
  assert.ok(!JSON.stringify(status).includes('Key-1234'));
  await service.remove('server-a', 'neho', { expectedSha256: (await service.status()).sha256 });
  assert.equal((await service.instanceStatus('server-a')).neho.configured, false);
}));
