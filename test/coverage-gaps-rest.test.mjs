// Block 24 follow-up: failure paths of the three files that stayed below 86 % branch coverage
// (pidfd-signal, credential-vault-storage, archive-install). Each case checks the documented
// refusal; none of them changes product code.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { createRequire } from 'node:module';
import { openPidfdSignaler } from '../lib/pidfd-signal.mjs';
import { CredentialVaultStorage, VAULT_BACKUP_KEEP, takeOverStaleLock, renameWithRetry } from '../lib/credential-vault-storage.mjs';
import { installArtifacts, listArchiveEntries, restoreFilesPoint } from '../lib/archive-install.mjs';
import { RestorePointStore } from '../lib/restore-points.mjs';

const require = createRequire(import.meta.url);
const AdmZip = require('adm-zip');
const tar = require('tar');
const linux = process.platform === 'linux';

async function tempDir(t, prefix) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  return dir;
}

// ---- pidfd-signal: a scripted helper process instead of python3 ----

// answers: what the helper prints first, then after the signal line ('' = prints nothing).
function fakeSpawn({ first, second = '', closeAfterFirst = false }) {
  const calls = { killed: [], stdin: '' };
  const spawn = () => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stdin = new PassThrough();
    child.stdin.on('data', chunk => { calls.stdin += chunk; });
    child.stdin.on('finish', () => { if (second) child.stdout.write(`${second}\n`); });
    child.kill = signal => { calls.killed.push(signal); return true; };
    setImmediate(() => {
      if (first) child.stdout.write(first);
      if (closeAfterFirst) setImmediate(() => child.emit('close', 0));
    });
    return child;
  };
  return { spawn, calls };
}

test('pidfd: invalid PIDs are refused before anything is started', async () => {
  for (const pid of [1, 0, -5, 2.5, '42', null]) await assert.rejects(openPidfdSignaler(pid, { spawn: () => assert.fail('started') }), /Invalid PID/);
});

test('pidfd: a spawn that throws is reported as unsupported with its code', async () => {
  const result = await openPidfdSignaler(4242, { spawn: () => { throw Object.assign(new Error('no such file'), { code: 'ENOENT' }); } });
  assert.deepEqual(result, { state: 'unsupported', reason: 'ENOENT' });
  const plain = await openPidfdSignaler(4242, { spawn: () => { throw new Error('denied'); } });
  assert.deepEqual(plain, { state: 'unsupported', reason: 'denied' });
});

test('pidfd: gone, unsupported and an ended helper before the first line', async () => {
  assert.deepEqual(await openPidfdSignaler(4242, { spawn: fakeSpawn({ first: 'gone\n' }).spawn }), { state: 'gone' });
  const unsupported = fakeSpawn({ first: 'unsupported\n' });
  assert.deepEqual(await openPidfdSignaler(4242, { spawn: unsupported.spawn }), { state: 'unsupported', reason: 'unsupported' });
  assert.deepEqual(unsupported.calls.killed, ['SIGKILL']);
  const ended = fakeSpawn({ first: '', closeAfterFirst: true });
  assert.deepEqual(await openPidfdSignaler(4242, { spawn: ended.spawn }), { state: 'unsupported', reason: 'ended' });
});

test('pidfd: a helper that answers in pieces is read line by line', async () => {
  const { spawn } = fakeSpawn({ first: 're' });
  // the rest follows the first piece (a fixed timer could overtake it on a busy Windows PC)
  const pending = openPidfdSignaler(4242, { spawn: (...args) => { const child = spawn(...args); child.stdout.once('data', () => setImmediate(() => child.stdout.write('ady\n'))); return child; } });
  const signaler = await pending;
  assert.equal(signaler.state, 'ready');
  signaler.close();
});

test('pidfd: a silent helper times out and is killed', async () => {
  const { spawn, calls } = fakeSpawn({ first: '' });
  const result = await openPidfdSignaler(4242, { spawn, timeoutMs: 20 });
  assert.deepEqual(result, { state: 'unsupported', reason: 'timeout' });
  assert.ok(calls.killed.includes('SIGKILL'));
});

test('pidfd: sent, gone and error answers after the signal; one use only; unknown signals refused', async () => {
  const sent = fakeSpawn({ first: 'ready\n', second: 'sent' });
  const signaler = await openPidfdSignaler(4242, { spawn: sent.spawn });
  assert.equal(await signaler.send('SIGKILL'), true);
  assert.equal(sent.calls.stdin, 'KILL\n');
  await assert.rejects(signaler.send('SIGTERM'), /already used/);
  signaler.close(); // after use: nothing more is killed
  assert.deepEqual(sent.calls.killed, []);

  const gone = await openPidfdSignaler(4242, { spawn: fakeSpawn({ first: 'ready\n', second: 'gone' }).spawn });
  assert.equal(await gone.send('SIGTERM'), false);

  const error = await openPidfdSignaler(4242, { spawn: fakeSpawn({ first: 'ready\n', second: 'error' }).spawn });
  await assert.rejects(error.send('SIGTERM'), { code: 'RUNTIME_PIDFD_SIGNAL_FAILED', message: /\(error\)/ });

  const bad = fakeSpawn({ first: 'ready\n' });
  const wrong = await openPidfdSignaler(4242, { spawn: bad.spawn });
  await assert.rejects(wrong.send('SIGHUP'), /Unsupported runtime signal/);
  assert.deepEqual(bad.calls.killed, ['SIGKILL']);

  const unused = fakeSpawn({ first: 'ready\n' });
  const idle = await openPidfdSignaler(4242, { spawn: unused.spawn });
  idle.close();
  idle.close();
  assert.deepEqual(unused.calls.killed, ['SIGKILL']);
});

// ---- credential-vault-storage ----

const password = 'Disposable coverage test passphrase!';
async function vaultFixture(t, options) {
  const root = await tempDir(t, 'cod4x-vault-gap-');
  const vault = new CredentialVaultStorage(root, options);
  t.after(() => vault.lock());
  return { root, vault, dir: path.join(root, 'credential-vault') };
}
async function readyVault(t, options) {
  const fixture = await vaultFixture(t, options);
  await fixture.vault.initialize(Buffer.from('first-secret'), password);
  await fixture.vault.unlock(password);
  return { ...fixture, sha: (await fixture.vault.snapshot()).sha256 };
}

test('vault: constructor refuses a relative root, a bad onLock and a bad idle time', () => {
  assert.throws(() => new CredentialVaultStorage('relative/root'), { code: 'VAULT_FILE_INVALID' });
  assert.throws(() => new CredentialVaultStorage(path.resolve('x'), { onLock: 'no' }), { code: 'VAULT_FILE_INVALID' });
  assert.throws(() => new CredentialVaultStorage(path.resolve('x'), { idleLockMs: -1 }), { code: 'VAULT_FILE_INVALID' });
  assert.throws(() => new CredentialVaultStorage(path.resolve('x'), { idleLockMs: 1.5 }), { code: 'VAULT_FILE_INVALID' });
});

test('vault: a root that is a file, a link or (Linux) group-writable is refused', async t => {
  const base = await tempDir(t, 'cod4x-vault-root-');
  const file = path.join(base, 'file');
  await fs.writeFile(file, 'x');
  await assert.rejects(new CredentialVaultStorage(file).initialize(Buffer.from('a'), password), { code: 'VAULT_FILE_INVALID' });
  if (process.platform !== 'win32') {
    const real = path.join(base, 'real');
    await fs.mkdir(real, { mode: 0o700 });
    await fs.symlink(real, path.join(base, 'link'));
    await assert.rejects(new CredentialVaultStorage(path.join(base, 'link')).initialize(Buffer.from('a'), password), { code: 'VAULT_FILE_INVALID' });
  }
  if (linux) {
    const open = path.join(base, 'open');
    await fs.mkdir(open);
    await fs.chmod(open, 0o775);
    await assert.rejects(new CredentialVaultStorage(open).initialize(Buffer.from('a'), password), { code: 'VAULT_FILE_INVALID' });
  }
});

test('vault: a vault file that is not JSON or not UTF-8 is VAULT_INVALID', async t => {
  const { vault, dir } = await vaultFixture(t);
  await vault.initialize(Buffer.from('secret'), password);
  await fs.writeFile(path.join(dir, 'vault.json'), 'not json', { mode: 0o600 });
  await assert.rejects(vault.snapshot(), { code: 'VAULT_INVALID' });
  // valid JSON apart from one byte that is not UTF-8: only the fatal decoder refuses it
  await fs.writeFile(path.join(dir, 'vault.json'), Buffer.concat([Buffer.from('{"a":"'), Buffer.from([0xff]), Buffer.from('"}')]), { mode: 0o600 });
  await assert.rejects(vault.unlock(password), { code: 'VAULT_INVALID' });
});

test('vault: an existing vault is not initialized twice', async t => {
  const { vault } = await vaultFixture(t);
  await vault.initialize(Buffer.from('secret'), password);
  await assert.rejects(vault.initialize(Buffer.from('other'), password), { code: 'VAULT_EXISTS' });
});

test('vault: a lock during a verified read refuses the read', async t => {
  const { vault } = await readyVault(t);
  const pending = vault.readVerifiedUnlocked();
  vault.lock();
  await assert.rejects(pending, { code: 'VAULT_LOCKED' });
  await assert.rejects(vault.readVerifiedUnlocked(), { code: 'VAULT_LOCKED' });
});

test('vault: update refuses bad input and works only unlocked with the current hash', async t => {
  const { vault, sha } = await readyVault(t);
  for (const bad of ['text', Buffer.alloc(0), Buffer.alloc(65537)]) await assert.rejects(vault.update(bad, sha), { code: 'VAULT_INVALID' });
  await assert.rejects(vault.update(Buffer.from('x'), 42), { code: 'VAULT_CONFLICT' });
  const same = await vault.update(Buffer.from('first-secret'), sha);
  assert.deepEqual(same, { changed: false, verified: true, sha256: sha, backupId: null });
  const pending = vault.update(Buffer.from('second'), sha);
  vault.lock();
  await assert.rejects(pending, { code: 'VAULT_LOCKED' });
});

test('vault: two operations at once are refused as busy', async t => {
  const { vault, sha } = await readyVault(t);
  const first = vault.update(Buffer.from('second'), sha);
  await assert.rejects(vault.update(Buffer.from('third'), sha), { code: 'VAULT_OPERATION_BUSY' });
  await first;
});

test('vault: restore refuses a bad id, a locked vault and a missing backup', async t => {
  const { vault, sha } = await readyVault(t);
  await assert.rejects(vault.restore('../x', sha), { code: 'VAULT_FILE_INVALID' });
  await assert.rejects(vault.restore(42, sha), { code: 'VAULT_FILE_INVALID' });
  await assert.rejects(vault.restore('00000000-0000-4000-8000-000000000000', sha), { code: 'ENOENT' });
  vault.lock();
  await assert.rejects(vault.restore('00000000-0000-4000-8000-000000000000', sha), { code: 'VAULT_LOCKED' });
});

test('vault: changing the passphrase refuses a locked vault, the same passphrase, a stale hash and a wrong passphrase', async t => {
  const { vault, sha } = await readyVault(t);
  await assert.rejects(vault.changePassphrase(password, password, sha), { code: 'VAULT_PASSPHRASE_UNCHANGED' });
  await assert.rejects(vault.changePassphrase(password, 42, sha), { code: 'VAULT_PASSPHRASE_UNCHANGED' });
  await assert.rejects(vault.changePassphrase(password, 'A new disposable passphrase!', 'stale'), { code: 'VAULT_CONFLICT' });
  await assert.rejects(vault.changePassphrase('Wrong disposable passphrase!!', 'A new disposable passphrase!', sha), { code: 'VAULT_UNLOCK_FAILED' });
  assert.equal(vault.locked, false);
  vault.lock();
  await assert.rejects(vault.changePassphrase(password, 'A new disposable passphrase!', sha), { code: 'VAULT_LOCKED' });
});

test('vault: a directory named like a backup survives the passphrase change; the files go', async t => {
  const { vault, dir, sha } = await readyVault(t);
  const changed = await vault.update(Buffer.from('second'), sha);
  const odd = path.join(dir, 'backup-11111111-1111-4111-8111-111111111111.json');
  await fs.mkdir(odd);
  await fs.writeFile(path.join(dir, 'unrelated.txt'), 'x', { mode: 0o600 });
  const result = await vault.changePassphrase(password, 'A new disposable passphrase!', changed.sha256);
  assert.equal(result.backupsRemoved, 2, 'the update backup and the copy made before the change');
  assert.ok((await fs.stat(odd)).isDirectory());
  assert.deepEqual((await fs.readdir(dir)).filter(name => name.startsWith('backup-')), [path.basename(odd)]);
  assert.equal(await fs.readFile(path.join(dir, 'unrelated.txt'), 'utf8'), 'x');
});

test('vault: pruning keeps the newest backups and ignores directories with a backup name', async t => {
  const { vault, dir } = await readyVault(t);
  const odd = path.join(dir, 'backup-22222222-2222-4222-8222-222222222222.json');
  await fs.mkdir(odd);
  let sha = (await vault.snapshot()).sha256;
  const ids = [];
  const start = Date.now() / 1000 - 3600;
  for (let index = 0; index < VAULT_BACKUP_KEEP + 2; index++) {
    const result = await vault.update(Buffer.from(`secret-${index}`), sha);
    sha = result.sha256;
    ids.push(result.backupId);
    // distinct times, oldest first (fast updates can share one mtime)
    await fs.utimes(path.join(dir, `backup-${result.backupId}.json`), start + index, start + index);
  }
  const files = (await fs.readdir(dir)).filter(name => /^backup-/.test(name) && name !== path.basename(odd));
  // the last update pruned after writing its own backup with the newest time: the two oldest go
  assert.deepEqual(files.sort(), ids.slice(2).map(id => `backup-${id}.json`).sort());
  assert.ok((await fs.stat(odd)).isDirectory());
});

test('vault: the idle timer waits while an operation is running', async t => {
  const idle = 80;
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const { vault, sha } = await readyVault(t, { idleLockMs: idle });
  // hold the update inside its rename until the test lets it go
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const realRename = fs.rename;
  const spy = mock.method(fs, 'rename', async (from, to) => { await gate; return realRename(from, to); });
  t.after(() => spy.mock.restore());
  vault.readUnlocked(); // restarts the idle clock
  const pending = vault.update(Buffer.from('second'), sha);
  await sleep(idle * 3);
  assert.equal(vault.locked, false, 'a running operation keeps the vault open past the idle time');
  release();
  assert.equal((await pending).changed, true);
  spy.mock.restore();
  await sleep(idle * 4);
  assert.equal(vault.locked, true, 'idle after the operation: locked');
});

test('vault: a stale lock that vanished meanwhile counts as taken over; a different lock is put back', async t => {
  const dir = await tempDir(t, 'cod4x-lock-');
  const lockFile = path.join(dir, '.operation.lock');
  assert.equal(await takeOverStaleLock(lockFile, { dev: 0, ino: 0 }, 99999), true);
  await fs.writeFile(lockFile, String(process.pid));
  const stat = await fs.stat(lockFile);
  assert.equal(await takeOverStaleLock(lockFile, stat, 12345), false, 'the owner differs: not the judged lock');
  assert.equal(await fs.readFile(lockFile, 'utf8'), String(process.pid));
  assert.deepEqual((await fs.readdir(dir)).filter(name => name.includes('.stale-')), []);
});

test('vault: an empty or own-PID operation lock means busy, a dead owner is taken over', async t => {
  const { vault, dir, sha } = await readyVault(t);
  const lockFile = path.join(dir, '.operation.lock');
  await fs.writeFile(lockFile, '', { mode: 0o600 });
  await assert.rejects(vault.update(Buffer.from('second'), sha), { code: 'VAULT_OPERATION_BUSY' });
  await fs.writeFile(lockFile, String(process.pid), { mode: 0o600 });
  await assert.rejects(vault.update(Buffer.from('second'), sha), { code: 'VAULT_OPERATION_BUSY' });
  await fs.writeFile(lockFile, '2147483646', { mode: 0o600 });
  assert.equal((await vault.update(Buffer.from('second'), sha)).changed, true);
});

// ---- archive-install ----

async function archiveFixture(t) {
  const root = await tempDir(t, 'cod4x-ai-gap-');
  const target = path.join(root, 'server');
  await fs.mkdir(path.join(target, 'main'), { recursive: true });
  await fs.writeFile(path.join(target, 'main', 'server.cfg'), 'old cfg');
  const store = new RestorePointStore({ root: path.join(root, 'points') });
  return { root, target, store };
}
const point = (refs, files = [], file = () => Buffer.from('x')) => ({ manifest: { refs: { files: refs }, files }, file });

test('archive: a plain file is copied as it is', async t => {
  const { root, target, store } = await archiveFixture(t);
  const file = path.join(root, 'z_extra.iwd');
  await fs.writeFile(file, 'plain');
  const result = await installArtifacts({ artifacts: [file], target, store });
  assert.equal(result.files, 1);
  assert.equal(await fs.readFile(path.join(target, 'z_extra.iwd'), 'utf8'), 'plain');
});

test('archive: a tar with directories lists them and plain tar is accepted', async t => {
  const { root } = await archiveFixture(t);
  const source = path.join(root, 'src');
  await fs.mkdir(path.join(source, 'main', 'sub'), { recursive: true });
  await fs.writeFile(path.join(source, 'main', 'sub', 'a.cfg'), 'a');
  const file = path.join(root, 'a.tar');
  await tar.c({ file, cwd: source }, ['main']);
  const entries = await listArchiveEntries(file);
  assert.deepEqual(entries.map(entry => [entry.name, entry.directory]), [['main', true], ['main/sub', true], ['main/sub/a.cfg', false]]);
});

test('archive: a file where the target has a directory, or a directory where it has a file, is refused', async t => {
  const { root, target, store } = await archiveFixture(t);
  const zip = new AdmZip();
  zip.addFile('main/', Buffer.alloc(0));
  zip.addFile('main/server.cfg/', Buffer.alloc(0));
  zip.writeZip(path.join(root, 'dir.zip'));
  await assert.rejects(installArtifacts({ artifacts: [path.join(root, 'dir.zip')], target, store }), { code: 'INSTALL_TARGET_INVALID' });
  const other = new AdmZip();
  other.addFile('main', Buffer.from('file over a directory'));
  other.writeZip(path.join(root, 'file.zip'));
  await assert.rejects(installArtifacts({ artifacts: [path.join(root, 'file.zip')], target, store }), { code: 'INSTALL_TARGET_INVALID' });
  assert.equal(await fs.readFile(path.join(target, 'main', 'server.cfg'), 'utf8'), 'old cfg');
});

test('archive: a file on the way to a target name is refused', async t => {
  const { root, target, store } = await archiveFixture(t);
  const zip = new AdmZip();
  zip.addFile('main/server.cfg/inner.txt', Buffer.from('below a file'));
  zip.writeZip(path.join(root, 'a.zip'));
  await assert.rejects(installArtifacts({ artifacts: [path.join(root, 'a.zip')], target, store }), { code: 'INSTALL_TARGET_INVALID' });
});

test('archive: a FIFO in the target is refused', { skip: process.platform === 'win32' && 'no FIFOs on Windows' }, async t => {
  const { root, target, store } = await archiveFixture(t);
  const { spawnSync } = await import('node:child_process');
  if (spawnSync('mkfifo', [path.join(target, 'main', 'pipe')]).status !== 0) return t.skip('mkfifo is missing');
  const zip = new AdmZip();
  zip.addFile('main/pipe', Buffer.from('x'));
  zip.writeZip(path.join(root, 'a.zip'));
  await assert.rejects(installArtifacts({ artifacts: [path.join(root, 'a.zip')], target, store }), { code: 'INSTALL_TARGET_INVALID' });
});

test('archive: restore refuses a malformed point before any write', async t => {
  const { target } = await archiveFixture(t);
  const before = await fs.readFile(path.join(target, 'main', 'server.cfg'), 'utf8');
  for (const bad of [
    point(undefined),
    point({ created: 'x', modes: {} }),
    point({ created: [], modes: null }),
    point({ created: [], modes: {}, target: '/somewhere/else' }),
    point({ created: [42], modes: {} }),
    point({ created: ['../outside'], modes: {} }),
    point({ created: [], modes: {} }, [{ part: 'files', name: '../escape' }]),
  ]) await assert.rejects(restoreFilesPoint(target, bad), { code: 'RESTORE_POINT_INVALID' });
  // a captured file whose place is a directory now
  await assert.rejects(restoreFilesPoint(target, point({ created: [], modes: {} }, [{ part: 'files', name: 'main' }])), { code: 'RESTORE_POINT_INVALID' });
  assert.equal(await fs.readFile(path.join(target, 'main', 'server.cfg'), 'utf8'), before);
});

test('archive: restore writes a missing file with the default mode and keeps a directory that is no longer empty', async t => {
  const { target } = await archiveFixture(t);
  await fs.mkdir(path.join(target, 'mods', 'pml'), { recursive: true });
  await fs.writeFile(path.join(target, 'mods', 'pml', 'user.iwd'), 'user');
  const result = await restoreFilesPoint(target, point({ created: ['mods', 'mods/pml', 'gone.txt'], modes: { 'new/a.cfg': 'bad' } }, [{ part: 'files', name: 'new/a.cfg' }], () => Buffer.from('restored')));
  assert.deepEqual(result, { restored: 1, removed: 3 });
  assert.equal(await fs.readFile(path.join(target, 'new', 'a.cfg'), 'utf8'), 'restored');
  if (process.platform !== 'win32') assert.equal((await fs.stat(path.join(target, 'new', 'a.cfg'))).mode & 0o777, 0o644);
  assert.equal(await fs.readFile(path.join(target, 'mods', 'pml', 'user.iwd'), 'utf8'), 'user');
});

test('vault: a verified read after an outside change locks the vault with VAULT_CONFLICT', async t => {
  const { root, vault, sha } = await readyVault(t);
  const other = new CredentialVaultStorage(root);
  await other.unlock(password);
  await other.update(Buffer.from('changed elsewhere'), sha);
  other.lock();
  await assert.rejects(vault.readVerifiedUnlocked(), { code: 'VAULT_CONFLICT' });
  assert.equal(vault.locked, true);
});

// Failures injected into node:fs/promises (the module object the vault uses) for the paths a real
// disk reaches only when full or failing.
test('vault: a failing write of the backup removes the half-written file and changes nothing', async t => {
  const { vault, dir, sha } = await readyVault(t);
  const realOpen = fs.open;
  const spy = mock.method(fs, 'open', async (file, flags, mode) => {
    const handle = await realOpen(file, flags, mode);
    if (flags === 'wx' && path.basename(String(file)).startsWith('backup-')) handle.sync = async () => { throw Object.assign(new Error('disk full'), { code: 'ENOSPC' }); };
    return handle;
  });
  t.after(() => spy.mock.restore());
  await assert.rejects(vault.update(Buffer.from('second'), sha), { code: 'ENOSPC' });
  spy.mock.restore();
  assert.deepEqual((await fs.readdir(dir)).filter(name => name.startsWith('backup-')), []);
  assert.equal((await vault.snapshot()).sha256, sha);
  assert.equal(vault.locked, false);
});

for (const [label, run] of [
  ['update', (vault, sha) => vault.update(Buffer.from('second'), sha)],
  ['passphrase change', (vault, sha) => vault.changePassphrase(password, 'A new disposable passphrase!', sha)],
]) {
  test(`vault: a ${label} whose renamed file does not verify locks the vault and keeps the backup`, async t => {
    const { vault, dir, sha } = await readyVault(t);
    const realRename = fs.rename;
    const spy = mock.method(fs, 'rename', async (from, to) => { await realRename(from, to); await fs.writeFile(to, 'garbage', { mode: 0o600 }); });
    t.after(() => spy.mock.restore());
    await assert.rejects(run(vault, sha), { code: 'VAULT_INVALID' });
    spy.mock.restore();
    assert.equal(vault.locked, true, 'fail closed after the rename');
    assert.equal((await fs.readdir(dir)).filter(name => name.startsWith('backup-')).length, 1);
  });
}

test('vault: on Windows a briefly held file is renamed after a retry; other errors and other systems fail at once', async () => {
  const busy = code => Object.assign(new Error(code), { code });
  const waits = [];
  const wait = async ms => { waits.push(ms); };
  let calls = 0;
  const flaky = async () => { if (++calls < 3) throw busy('EPERM'); return 'moved'; };
  assert.equal(await renameWithRetry('a', 'b', { platform: 'win32', rename: flaky, wait }), 'moved');
  assert.equal(calls, 3);
  assert.deepEqual(waits, [25, 50]);
  for (const code of ['EACCES', 'EBUSY']) {
    let count = 0;
    await renameWithRetry('a', 'b', { platform: 'win32', rename: async () => { if (++count < 2) throw busy(code); }, wait });
    assert.equal(count, 2, code);
  }
  let held = 0;
  await assert.rejects(renameWithRetry('a', 'b', { platform: 'win32', rename: async () => { held++; throw busy('EPERM'); }, wait, attempts: 4 }), { code: 'EPERM' });
  assert.equal(held, 4, 'gives up after the last attempt');
  let other = 0;
  await assert.rejects(renameWithRetry('a', 'b', { platform: 'win32', rename: async () => { other++; throw busy('ENOENT'); }, wait }), { code: 'ENOENT' });
  assert.equal(other, 1);
  let linux = 0;
  await assert.rejects(renameWithRetry('a', 'b', { platform: 'linux', rename: async () => { linux++; throw busy('EPERM'); }, wait }), { code: 'EPERM' });
  assert.equal(linux, 1);
});
