import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { sealVault, openVault, openVaultSession } from './credential-vault-codec.mjs';

const LIMIT = 100000;
const samePath = (a, b) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
const fail = code => { throw Object.assign(new Error(code), { code }); };
const sameFile = (a, b) => a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeMs === b.mtimeMs;
const hash = data => createHash('sha256').update(data).digest('hex');
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const BACKUP = /^backup-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\.json$/;
// Security audit 4.18.26 (A2-5): older backups are pruned after a verified change.
export const VAULT_BACKUP_KEEP = 20;

// Phase J (native Windows run): a virus scanner or the indexer can hold the fresh vault file for a
// moment, and the atomic rename then fails with EPERM/EACCES/EBUSY. Windows only, a few short
// retries; the rename itself stays atomic, and any other error (or one that lasts) is thrown.
const RENAME_BUSY = new Set(['EPERM', 'EACCES', 'EBUSY']);
export async function renameWithRetry(from, to, { platform = process.platform, rename = (a, b) => fs.rename(a, b), wait = ms => new Promise(resolve => setTimeout(resolve, ms)), attempts = 8 } = {}) {
  for (let attempt = 1; ; attempt++) {
    try { return await rename(from, to); }
    catch (error) {
      if (platform !== 'win32' || !RENAME_BUSY.has(error.code) || attempt >= attempts) throw error;
      await wait(25 * attempt);
    }
  }
}

// Audit 4.18.31 (S-6): the operation lock names its owner's PID. A lock left by a process that is gone
// (crash, power loss between create and delete) is taken over once instead of blocking every later
// vault change for good; a lock of a live process still means busy.
const processAlive = pid => {
  try { process.kill(pid, 0); return true; }
  catch (error) { return error.code === 'EPERM'; }
};
// Codex review: two processes may judge the same lock stale at once. The lock is moved aside
// atomically and removed only if the moved file is the one judged stale; a live replacement that was
// moved by mistake is linked back (link never overwrites), so a live lock is never lost.
export async function takeOverStaleLock(lockFile, stale, staleOwner) {
  const aside = `${lockFile}.stale-${randomUUID()}`;
  try { await fs.rename(lockFile, aside); }
  catch (error) { if (error.code === 'ENOENT') return true; throw error; }
  // Inode numbers are reused at once, so the owner named in the file must match too: a replacement
  // names its own live PID or is still empty.
  const moved = await readLockOwner(aside);
  if (moved && moved.stat.dev === stale.dev && moved.stat.ino === stale.ino && moved.owner === staleOwner) { await fs.unlink(aside).catch(() => {}); return true; }
  await fs.link(aside, lockFile).catch(() => {});
  await fs.unlink(aside).catch(() => {});
  return false;
}
async function readLockOwner(lockFile) {
  const handle = await fs.open(lockFile, 'r').catch(() => null);
  if (!handle) return null;
  try { const stat = await handle.stat(); return { stat, owner: Number.parseInt(await handle.readFile('utf8'), 10) }; }
  finally { await handle.close(); }
}
async function openOperationLock(lockFile) {
  for (let attempt = 0; ; attempt++) {
    try {
      const handle = await fs.open(lockFile, 'wx', 0o600);
      await handle.writeFile(String(process.pid));
      return handle;
    } catch (error) {
      if (error.code !== 'EEXIST' || attempt > 1) throw error;
      const current = await readLockOwner(lockFile);
      if (!current) continue; // released meanwhile: try again
      const { owner, stat } = current;
      // An empty lock may be one being written right now: only a named, dead owner is stale.
      if (!Number.isInteger(owner) || owner <= 0 || owner === process.pid || processAlive(owner)) throw error;
      if (!(await takeOverStaleLock(lockFile, stat, owner))) throw error;
    }
  }
}

export class CredentialVaultStorage {
  #plaintext = null;
  #busy = false;
  #generation = 0;
  #session = null;
  #snapshot = null;
  #onLock;
  #idleLockMs;
  #idleTimer = null;
  // Security audit 4.18.26 (A2-4): idleLockMs > 0 locks an unlocked vault that was not
  // used for that long; 0 (default) keeps it unlocked until someone locks it.
  constructor(dataRoot, { onLock = null, idleLockMs = 0 } = {}) {
    if (typeof dataRoot !== 'string' || !path.isAbsolute(dataRoot) || (onLock !== null && typeof onLock !== 'function') || !Number.isSafeInteger(idleLockMs) || idleLockMs < 0) fail('VAULT_FILE_INVALID');
    this.#onLock = onLock;
    this.#idleLockMs = idleLockMs;
    this.root = path.resolve(dataRoot);
    this.directory = path.join(this.root, 'credential-vault');
    this.file = path.join(this.directory, 'vault.json');
  }
  get locked() { return this.#plaintext === null; }
  #touch() {
    if (!this.#idleLockMs || this.locked) return;
    clearTimeout(this.#idleTimer);
    this.#idleTimer = setTimeout(() => { if (!this.locked && !this.#busy) this.lock(); else this.#touch(); }, this.#idleLockMs);
    this.#idleTimer.unref?.();
  }
  lock() {
    clearTimeout(this.#idleTimer);
    this.#idleTimer = null;
    ++this.#generation;
    this.#plaintext?.fill(0);
    this.#plaintext = null;
    this.#session?.destroy();
    this.#session = null;
    this.#snapshot = null;
    // Every lock path, including self-locks on conflicts detected by concurrent
    // readers, must revoke dependent plaintext scopes synchronously.
    this.#onLock?.();
  }
  readUnlocked() {
    if (this.locked) fail('VAULT_LOCKED');
    this.#touch();
    return Buffer.from(this.#plaintext);
  }
  async readVerifiedUnlocked() {
    if (this.locked) fail('VAULT_LOCKED');
    const generation = this.#generation;
    const current = await this.#read();
    if (generation !== this.#generation || this.locked) fail('VAULT_LOCKED');
    if (hash(current.data) !== this.#snapshot) {
      this.lock();
      fail('VAULT_CONFLICT');
    }
    return this.readUnlocked();
  }
  async #exclusive(action) {
    if (this.#busy) fail('VAULT_OPERATION_BUSY');
    this.#busy = true;
    try { return await action(); } finally { this.#busy = false; }
  }
  async #directory(create = false) {
    const root = await fs.lstat(this.root);
    if (!root.isDirectory() || root.isSymbolicLink() || !samePath(await fs.realpath(this.root), this.root)) fail('VAULT_FILE_INVALID');
    if (process.platform === 'linux' && (root.uid !== process.getuid() || (root.mode & 0o022))) fail('VAULT_FILE_INVALID');
    if (create) {
      try { await fs.mkdir(this.directory, { mode: 0o700 }); }
      catch (error) { if (error.code !== 'EEXIST') throw error; }
    }
    const stat = await fs.lstat(this.directory);
    if (!stat.isDirectory() || stat.isSymbolicLink() || !samePath(await fs.realpath(this.directory), this.directory) ||
        (process.platform === 'linux' && (stat.uid !== process.getuid() || (stat.mode & 0o077)))) fail('VAULT_FILE_INVALID');
    return stat;
  }
  async #read(file = this.file) {
    await this.#directory();
    const before = await fs.lstat(file);
    if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1 || before.size < 1 || before.size > LIMIT ||
        (process.platform === 'linux' && (before.uid !== process.getuid() || (before.mode & 0o077)))) fail('VAULT_FILE_INVALID');
    const handle = await fs.open(file, 'r');
    let data;
    try {
      if (!sameFile(before, await handle.stat())) fail('VAULT_FILE_INVALID');
      const buffer = Buffer.alloc(LIMIT + 1);
      let count = 0;
      while (count < buffer.length) {
        const result = await handle.read(buffer, count, buffer.length - count, null);
        if (!result.bytesRead) break;
        count += result.bytesRead;
      }
      if (count !== before.size || count > LIMIT || !sameFile(before, await handle.stat())) fail('VAULT_FILE_INVALID');
      data = buffer.subarray(0, count);
    } finally { await handle.close(); }
    if (!sameFile(before, await fs.lstat(file))) fail('VAULT_FILE_INVALID');
    await this.#directory();
    let envelope;
    try { envelope = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data)); }
    catch { fail('VAULT_INVALID'); }
    return { envelope, data };
  }
  async initialize(plaintext, passphrase) {
    return this.#exclusive(async () => {
      await this.#directory(true);
      try { await fs.lstat(this.file); fail('VAULT_EXISTS'); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      const envelope = await sealVault(plaintext, passphrase);
      const temporary = path.join(this.directory, '.vault-' + randomUUID());
      let created = false;
      try {
        const handle = await fs.open(temporary, 'wx', 0o600);
        created = true;
        try { await handle.writeFile(JSON.stringify(envelope) + '\n'); await handle.sync(); }
        finally { await handle.close(); }
        await this.#directory();
        // Link is exclusive: unlike rename, it cannot overwrite an existing vault.
        try { await fs.link(temporary, this.file); }
        catch (error) { if (error.code === 'EEXIST') fail('VAULT_EXISTS'); throw error; }
      } finally { if (created) await fs.unlink(temporary); }
      const persisted = await this.#read();
      const verified = await openVault(persisted.envelope, passphrase);
      try { if (!verified.equals(plaintext)) fail('VAULT_FILE_INVALID'); }
      finally { verified.fill(0); }
      return { initialized: true, locked: this.locked };
    });
  }
  async unlock(passphrase) {
    return this.#exclusive(async () => {
      this.lock();
      const generation = this.#generation;
      const before = await this.#read();
      const session = await openVaultSession(before.envelope, passphrase);
      let adopted = false;
      const plaintext = session.open(before.envelope);
      try {
        const after = await this.#read();
        if (!before.data.equals(after.data)) fail('VAULT_FILE_INVALID');
        if (generation !== this.#generation) fail('VAULT_LOCKED');
        this.#plaintext = Buffer.from(plaintext);
        this.#session = session;
        this.#snapshot = hash(before.data);
        adopted = true;
        this.#touch();
        return { unlocked: true };
      } finally { plaintext.fill(0); if (!adopted) session.destroy(); }
    });
  }
  async snapshot() {
    const current = await this.#read();
    return { sha256: hash(current.data), locked: this.locked };
  }
  async #writeExclusive(file, data) {
    const handle = await fs.open(file, 'wx', 0o600);
    try { await handle.writeFile(data); await handle.sync(); }
    catch (error) {
      await handle.close();
      await fs.unlink(file);
      throw error;
    }
    finally { await handle.close(); }
  }
  async #change(plaintext, expectedSha256) {
    if (this.locked || !this.#session) fail('VAULT_LOCKED');
    const generation = this.#generation;
    const session = this.#session;
    // Encrypt first, validating bounded input before making any backup.
    const candidate = session.seal(plaintext);
    const before = await this.#read();
    if (generation !== this.#generation || this.locked) fail('VAULT_LOCKED');
    if (typeof expectedSha256 !== 'string' || expectedSha256 !== this.#snapshot || hash(before.data) !== expectedSha256) fail('VAULT_CONFLICT');
    if (this.#plaintext.equals(plaintext)) return { changed: false, verified: true, sha256: expectedSha256, backupId: null };
    const backupId = randomUUID();
    const backup = path.join(this.directory, 'backup-' + backupId + '.json');
    await this.#writeExclusive(backup, before.data);
    const saved = await this.#read(backup);
    if (!saved.data.equals(before.data)) fail('VAULT_FILE_INVALID');
    const original = session.open(saved.envelope);
    try { if (!original.equals(this.#plaintext)) fail('VAULT_FILE_INVALID'); }
    finally { original.fill(0); }
    const temporary = path.join(this.directory, '.vault-' + randomUUID());
    let created = false;
    let renamed = false;
    try {
      await this.#writeExclusive(temporary, Buffer.from(JSON.stringify(candidate) + '\n'));
      created = true;
      const current = await this.#read();
      if (hash(current.data) !== expectedSha256) fail('VAULT_CONFLICT');
      if (generation !== this.#generation || this.locked) fail('VAULT_LOCKED');
      await renameWithRetry(temporary, this.file);
      renamed = true;
      const persisted = await this.#read();
      const verified = session.open(persisted.envelope);
      try {
        if (!verified.equals(plaintext)) fail('VAULT_FILE_INVALID');
        if (generation !== this.#generation || this.locked) fail('VAULT_LOCKED');
        this.#plaintext.fill(0);
        this.#plaintext = Buffer.from(verified);
        this.#snapshot = hash(persisted.data);
      } finally { verified.fill(0); }
      await this.#pruneBackups(backup).catch(() => {});
      this.#touch();
      return { changed: true, verified: true, sha256: this.#snapshot, backupId };
    } catch (error) {
      // Once rename happened, preserve the backup and fail closed; do not claim
      // an unverified rollback or leave stale credentials usable in memory.
      if (renamed) this.lock();
      throw error;
    } finally { if (created && !renamed) await fs.unlink(temporary); }
  }
  // Keeps the newest VAULT_BACKUP_KEEP regular backup files; never the one just written.
  async #pruneBackups(keep) {
    const entries = [];
    for (const name of await fs.readdir(this.directory)) {
      if (!BACKUP.test(name)) continue;
      const file = path.join(this.directory, name);
      const stat = await fs.lstat(file).catch(() => null);
      if (stat?.isFile()) entries.push({ file, mtimeMs: stat.mtimeMs });
    }
    entries.sort((a, b) => b.mtimeMs - a.mtimeMs || (a.file === keep ? -1 : b.file === keep ? 1 : 0));
    for (const { file } of entries.slice(VAULT_BACKUP_KEEP)) if (!samePath(file, keep)) await fs.unlink(file).catch(() => {});
  }
  async #mutation(action) {
    return this.#exclusive(async () => {
      await this.#directory();
      const lockFile = path.join(this.directory, '.operation.lock');
      let handle;
      try { handle = await openOperationLock(lockFile); }
      catch (error) { if (error.code === 'EEXIST') fail('VAULT_OPERATION_BUSY'); throw error; }
      try { return await action(); }
      finally { await handle.close(); await fs.unlink(lockFile); }
    });
  }
  async update(plaintext, expectedSha256) {
    // Own the input across asynchronous boundaries, never retain caller data.
    if (!Buffer.isBuffer(plaintext) || plaintext.length < 1 || plaintext.length > 65536) fail('VAULT_INVALID');
    const copy = Buffer.from(plaintext);
    try { return await this.#mutation(() => this.#change(copy, expectedSha256)); }
    finally { copy.fill(0); }
  }
  // Issue #67 (A2-7): a new passphrase re-encrypts the vault under a fresh salt and key. The current
  // passphrase is proven again (an unlocked session is not enough). Every backup was sealed with the old
  // key and may still hold removed secrets, so all of them are deleted once the new vault is verified;
  // the copy of the old vault made first stays only if the change fails after the rename.
  async changePassphrase(currentPassphrase, newPassphrase, expectedSha256) {
    return this.#mutation(async () => {
      if (this.locked || !this.#session) fail('VAULT_LOCKED');
      if (typeof newPassphrase !== 'string' || newPassphrase === currentPassphrase) fail('VAULT_PASSPHRASE_UNCHANGED');
      const generation = this.#generation;
      const before = await this.#read();
      if (typeof expectedSha256 !== 'string' || expectedSha256 !== this.#snapshot || hash(before.data) !== expectedSha256) fail('VAULT_CONFLICT');
      const proven = await openVault(before.envelope, currentPassphrase);
      let candidate, session;
      try {
        if (generation !== this.#generation || this.locked) fail('VAULT_LOCKED');
        if (!proven.equals(this.#plaintext)) fail('VAULT_CONFLICT');
        candidate = await sealVault(proven, newPassphrase);
        session = await openVaultSession(candidate, newPassphrase);
      } finally { proven.fill(0); }
      let adopted = false, renamed = false, created = false;
      const backup = path.join(this.directory, 'backup-' + randomUUID() + '.json');
      const temporary = path.join(this.directory, '.vault-' + randomUUID());
      try {
        await this.#writeExclusive(backup, before.data);
        if (!(await this.#read(backup)).data.equals(before.data)) fail('VAULT_FILE_INVALID');
        await this.#writeExclusive(temporary, Buffer.from(JSON.stringify(candidate) + '\n'));
        created = true;
        if (hash((await this.#read()).data) !== expectedSha256) fail('VAULT_CONFLICT');
        if (generation !== this.#generation || this.locked) fail('VAULT_LOCKED');
        await renameWithRetry(temporary, this.file);
        renamed = true;
        const persisted = await this.#read();
        const verified = session.open(persisted.envelope);
        try {
          if (!verified.equals(this.#plaintext)) fail('VAULT_FILE_INVALID');
          if (generation !== this.#generation || this.locked) fail('VAULT_LOCKED');
          this.#session.destroy();
          this.#session = session;
          adopted = true;
          this.#snapshot = hash(persisted.data);
        } finally { verified.fill(0); }
        const backupsRemoved = await this.#removeAllBackups();
        this.#touch();
        return { changed: true, verified: true, sha256: this.#snapshot, backupsRemoved };
      } catch (error) {
        if (renamed) this.lock();
        throw error;
      } finally {
        if (created && !renamed) await fs.unlink(temporary).catch(() => {});
        if (!renamed) await fs.unlink(backup).catch(() => {});
        if (!adopted) session.destroy();
      }
    });
  }
  async #removeAllBackups() {
    let removed = 0;
    for (const name of await fs.readdir(this.directory)) {
      if (!BACKUP.test(name)) continue;
      const file = path.join(this.directory, name);
      const stat = await fs.lstat(file).catch(() => null);
      if (!stat?.isFile()) continue;
      await fs.unlink(file);
      removed++;
    }
    return removed;
  }
  async restore(backupId, expectedSha256) {
    if (typeof backupId !== 'string' || !UUID.test(backupId)) fail('VAULT_FILE_INVALID');
    return this.#mutation(async () => {
      if (this.locked || !this.#session) fail('VAULT_LOCKED');
      const session = this.#session;
      const generation = this.#generation;
      const backup = await this.#read(path.join(this.directory, 'backup-' + backupId + '.json'));
      if (generation !== this.#generation || this.locked) fail('VAULT_LOCKED');
      const plaintext = session.open(backup.envelope);
      try { return await this.#change(plaintext, expectedSha256); }
      finally { plaintext.fill(0); }
    });
  }
}
