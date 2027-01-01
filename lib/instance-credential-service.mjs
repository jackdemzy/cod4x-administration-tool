import { randomUUID, createHash } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import path from 'node:path';
import { CredentialVaultStorage } from './credential-vault-storage.mjs';
import { validDatabasePassword } from './b3-database.mjs';
import { validB3AuthPassword, validB3AuthLevel } from './b3-integration.mjs';

const KINDS = Object.freeze(['rcon', 'master', 'join', 'b3db', 'b3auth', 'iw4m', 'sourcebans', 'neho']);
// iw4m (Block 25) holds { clientId, password } of the IW4MAdmin Owner account and, like b3auth, is only
// changed through its own method (setIw4mAccount).
// b3auth holds a JSON object { "<B3 level>": "<!auth password>" } and is only
// changed through setB3AuthPassword, never through the generic set/remove path.
const GENERIC_KINDS = Object.freeze(['rcon', 'master', 'join', 'b3db', 'sourcebans', 'neho']);
// Block 17: a value held by two instances is reported, never blocked. The value
// itself is compared in memory only (it is shown to the operator anyway, so no
// constant-time compare); results carry instance IDs, nothing else.
const SHARED_WARNING = Object.freeze({ master: 'MASTER_TOKEN_SHARED', rcon: 'RCON_PASSWORD_SHARED' });
const sameValue = (a, b) => a === b;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
// Block 18: an SSH host is a vault subject of its own, `ssh_<hostId>`. Local instance IDs can never
// contain an underscore, so a local instance cannot be mistaken for a host (or the other way round).
const HOST_SUBJECT = /^ssh_[a-z][a-z0-9-]{0,39}$/;
// Block 18b: a remote instance is the subject `rmt_<id>` and holds the same kinds as a local one.
const INSTANCE_ID = /^(?:[a-z][a-z0-9-]{0,47}|ssh_[a-z][a-z0-9-]{0,39}|rmt_[a-z][a-z0-9-]{0,47})$/;
const isHostSubject = id => HOST_SUBJECT.test(id);
const PRIVATE_KEY = /^-----BEGIN (?:OPENSSH |RSA |EC |DSA |ENCRYPTED )?PRIVATE KEY-----\r?\n[A-Za-z0-9+/=\r\n:, .-]+\r?\n-----END (?:OPENSSH |RSA |EC |DSA |ENCRYPTED )?PRIVATE KEY-----\r?\n?$/;
const fail = code => { throw Object.assign(new Error(code), { code }); };
const keysAre = (value, names) => value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).sort().join(',') === names;

// CONTROL policy: printable single-token credentials, excluding config/command
// delimiters. Shape validation is not evidence that a Master token is accepted.
// SSH login for a host: { privateKey, passphrase? } as JSON text. The key is checked for shape only.
function validSshSecret(value) {
  let secret;
  try { secret = JSON.parse(value); } catch { fail('CREDENTIAL_INVALID'); }
  if (!secret || typeof secret !== 'object' || Array.isArray(secret) || Object.keys(secret).some(name => !['privateKey', 'passphrase'].includes(name))) fail('CREDENTIAL_INVALID');
  if (typeof secret.privateKey !== 'string' || secret.privateKey.length > 16384 || !PRIVATE_KEY.test(secret.privateKey)) fail('CREDENTIAL_INVALID');
  if (secret.passphrase !== undefined && (typeof secret.passphrase !== 'string' || !secret.passphrase.length || secret.passphrase.length > 256 || /[\u0000-\u001f\u007f]/.test(secret.passphrase))) fail('CREDENTIAL_INVALID');
}

// IW4MAdmin account: positive client ID, password 8-128 printable characters without spaces.
function validIw4mAccount(account) {
  if (!keysAre(account, 'clientId,password') || !Number.isSafeInteger(account.clientId) || account.clientId < 1 ||
      typeof account.password !== 'string' || !/^[\x21-\x7e]{8,128}$/.test(account.password)) fail('CREDENTIAL_INVALID');
}

// SourceBans / Neho plugin access: { url, key } as JSON text. Both end up quoted in the private launch
// file, so the command delimiters are refused.
function validPluginAccess(value) {
  let access;
  try { access = JSON.parse(value); } catch { fail('CREDENTIAL_INVALID'); }
  const text = (entry, max) => typeof entry === 'string' && entry.length <= max && /^[\x21-\x7e]+$/.test(entry) && !/[";\\]/.test(entry);
  if (!keysAre(access, 'key,url') || !text(access.url, 256) || !/^https?:\/\/[^/]/i.test(access.url) || !text(access.key, 128)) fail('CREDENTIAL_INVALID');
}

// The stored b3auth document: { "<B3 level>": "<!auth password>" }.
function validLevelMap(value) {
  let map;
  try { map = JSON.parse(value); } catch { fail('CREDENTIAL_INVALID'); }
  if (!map || typeof map !== 'object' || Array.isArray(map) || !Object.keys(map).length) fail('CREDENTIAL_INVALID');
  for (const [level, password] of Object.entries(map)) { validB3AuthLevel(/^\d{1,3}$/.test(level) ? Number(level) : NaN); validB3AuthPassword(password); }
}

function validSecret(kind, value) {
  if (kind === 'ssh') { if (typeof value !== 'string') fail('CREDENTIAL_INVALID'); return validSshSecret(value); }
  // B3 database password: must survive eBc-B3 splitDSN (no '@'), see b3-database.mjs.
  if (kind === 'b3db') return validDatabasePassword(value);
  if (kind === 'iw4m') {
    let account;
    try { account = JSON.parse(value); } catch { fail('CREDENTIAL_INVALID'); }
    validIw4mAccount(account);
    return;
  }
  if (kind === 'b3auth') return validLevelMap(value);
  if (kind === 'sourcebans' || kind === 'neho') return validPluginAccess(value);
  if (!KINDS.includes(kind) || typeof value !== 'string' || !/^[\x21-\x7e]+$/.test(value) || /[";\\]/.test(value) ||
      value.length < 8 || value.length > (kind === 'join' ? 64 : 128) ||
      (kind === 'master' && !/^[A-Za-z0-9]{32}$/.test(value))) fail('CREDENTIAL_INVALID');
}

function decodeDocument(bytes) {
  let doc;
  try { doc = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { fail('CREDENTIAL_DOCUMENT_INVALID'); }
  if (!keysAre(doc, 'credentials,version') || doc.version !== 1 || !Array.isArray(doc.credentials) || doc.credentials.length > 256) fail('CREDENTIAL_DOCUMENT_INVALID');
  const ids = new Set(), assignments = new Set();
  for (const record of doc.credentials) {
    if (!keysAre(record, 'id,instanceId,instanceKey,kind,updatedAt,value') || typeof record.id !== 'string' || !UUID.test(record.id) || typeof record.instanceId !== 'string' || !INSTANCE_ID.test(record.instanceId) ||
        typeof record.instanceKey !== 'string' || !/^[a-f0-9]{64}$/.test(record.instanceKey) ||
        typeof record.updatedAt !== 'string' || !Number.isFinite(Date.parse(record.updatedAt)) || new Date(record.updatedAt).toISOString() !== record.updatedAt ||
        ids.has(record.id) || assignments.has(record.instanceKey + ':' + record.kind) || (record.kind === 'ssh') !== isHostSubject(record.instanceId)) fail('CREDENTIAL_DOCUMENT_INVALID');
    try { validSecret(record.kind, record.value); }
    catch { fail('CREDENTIAL_DOCUMENT_INVALID'); }
    ids.add(record.id); assignments.add(record.instanceKey + ':' + record.kind);
  }
  return doc;
}

export class InstanceCredentialService {
  #storage;
  #resolveInstance;
  #mutating = false;
  #runtimeLease = null;
  // Block 17: runtime credential scopes take turns (one at a time, as before) instead
  // of the second caller failing at once. A mutation waits for its turn too (the player
  // tracker opens a scope every 5 s), but a second mutation fails at once: parallel unlock
  // guesses must not queue up behind the vault brake. Anything opened inside a scope would
  // wait for itself, so it keeps failing at once.
  #scopeTail = Promise.resolve();
  #inScope = new AsyncLocalStorage();
  #scopeWaitMs;
  // onLock (A4-6): told about every lock, after the runtime lease is revoked.
  constructor({ dataRoot, resolveInstance, scopeWaitMs = 20000, idleLockMs = 0, onLock = null }) {
    this.#scopeWaitMs = scopeWaitMs;
    if (typeof resolveInstance !== 'function' || (onLock !== null && typeof onLock !== 'function')) fail('CREDENTIAL_INVALID');
    this.#storage = new CredentialVaultStorage(dataRoot, { onLock: () => { this.#revokeRuntimeLease(); onLock?.(); }, idleLockMs });
    this.#resolveInstance = resolveInstance;
  }
  #revokeRuntimeLease() {
    if (!this.#runtimeLease) return;
    for (const value of Object.values(this.#runtimeLease.credentials)) value?.fill(0);
    this.#runtimeLease.controller.abort();
  }
  lock() { this.#storage.lock(); }
  async status() {
    try { return { initialized: true, ...await this.#storage.snapshot() }; }
    catch (error) { if (error.code !== 'ENOENT') throw error; return { initialized: false, locked: true, sha256: null }; }
  }
  async #exclusive(action) {
    if (this.#mutating) fail('VAULT_OPERATION_BUSY');
    this.#mutating = true;
    try { return await this.#turn(action); } finally { this.#mutating = false; }
  }
  async #turn(action) {
    if (this.#inScope.getStore()) fail('VAULT_OPERATION_BUSY');
    const previous = this.#scopeTail;
    let release;
    this.#scopeTail = previous.then(() => new Promise(resolve => { release = resolve; }));
    // Wait for the turns ahead, but not forever; a caller that gives up still passes its turn on.
    let timer;
    const turn = await Promise.race([previous.then(() => 'turn'), new Promise(resolve => { timer = setTimeout(resolve, this.#scopeWaitMs, 'timeout'); })]);
    clearTimeout(timer);
    if (turn === 'timeout') { previous.then(() => release?.()); fail('VAULT_OPERATION_BUSY'); }
    try { return await this.#inScope.run(true, action); }
    finally { release(); }
  }
  async initialize(passphrase) {
    return this.#exclusive(async () => {
      const bytes = Buffer.from(JSON.stringify({ version: 1, credentials: [] }));
      try { await this.#storage.initialize(bytes, passphrase); return await this.status(); }
      finally { bytes.fill(0); }
    });
  }
  async #document() {
    const bytes = await this.#storage.readVerifiedUnlocked();
    try { return decodeDocument(bytes); } finally { bytes.fill(0); }
  }
  async unlock(passphrase) {
    return this.#exclusive(async () => {
      await this.#storage.unlock(passphrase);
      try { await this.#document(); return await this.status(); }
      catch (error) { this.lock(); throw error; }
    });
  }
  // Issue #67 (A2-7): new vault passphrase; the current one is required again.
  async changePassphrase({ passphrase, newPassphrase, expectedSha256 }) {
    return this.#exclusive(async () => {
      const result = await this.#storage.changePassphrase(passphrase, newPassphrase, expectedSha256);
      return { ...await this.status(), backupsRemoved: result.backupsRemoved };
    });
  }
  #instance(id) {
    if (typeof id !== 'string' || !INSTANCE_ID.test(id)) fail('CREDENTIAL_INVALID');
    const instance = this.#resolveInstance(id); // Authoritative registry, not ID alone.
    if (!instance || instance.id !== id || typeof instance.homePath !== 'string' || !path.isAbsolute(instance.homePath) ||
        typeof instance.createdAt !== 'string' || !Number.isFinite(Date.parse(instance.createdAt)) || new Date(instance.createdAt).toISOString() !== instance.createdAt) fail('CREDENTIAL_INVALID');
    const home = process.platform === 'win32' ? path.resolve(instance.homePath).toLowerCase() : path.resolve(instance.homePath);
    return createHash('sha256').update(JSON.stringify([id, home, instance.createdAt])).digest('hex');
  }
  // IDs of other, still existing instances that hold the same value for this kind.
  // Records of archived or recreated instances (instance key no longer matches) are ignored.
  #sharedWith(credentials, id, kind, value) {
    const ids = [];
    for (const record of credentials) {
      if (record.kind !== kind || record.instanceId === id || !sameValue(record.value, value)) continue;
      try { if (this.#instance(record.instanceId) !== record.instanceKey) continue; } catch { continue; }
      if (!ids.includes(record.instanceId)) ids.push(record.instanceId);
    }
    return ids.sort();
  }
  async instanceStatus(id) {
    const instanceKey = this.#instance(id);
    const status = await this.status();
    const credentials = status.locked || !status.initialized ? null : (await this.#document()).credentials;
    const result = { locked: status.locked, initialized: status.initialized, sha256: status.sha256 };
    // Block 16: changes to this instance's records only (ids and change times,
    // never values), for the "restart needed" hints.
    const own = credentials?.filter(value => value.instanceId === id && value.instanceKey === instanceKey).map(value => [value.kind, value.id, value.updatedAt]).sort((a, b) => a[0].localeCompare(b[0]));
    result.digest = own ? createHash('sha256').update(JSON.stringify(own)).digest('hex') : null;
    for (const kind of isHostSubject(id) ? ['ssh'] : KINDS) {
      const record = credentials?.find(value => value.instanceId === id && value.instanceKey === instanceKey && value.kind === kind);
      result[kind] = { configured: credentials === null ? null : Boolean(record), referenceId: record?.id || null,
        state: credentials === null ? 'LOCKED' : record ? 'CONFIGURED' : 'NOT_CONFIGURED' };
      // Levels only, never the passwords.
      if (SHARED_WARNING[kind]) result[kind].sharedWith = credentials === null ? null : record ? this.#sharedWith(credentials, id, kind, record.value) : [];
      if (kind === 'iw4m') { const account = record && credentials !== null ? JSON.parse(record.value) : null; result[kind].set = credentials === null ? null : Boolean(account); result[kind].clientId = account?.clientId ?? null; }
      if (kind === 'b3auth') result[kind].levels = credentials === null ? null : record ? Object.keys(JSON.parse(record.value)).map(Number).sort((a, b) => a - b) : [];
    }
    return result;
  }
  // `shared` (set only): receives the other instances holding the new value, computed from the
  // document that is about to be stored, so nothing is read again after the commit.
  async #change(id, kind, input, remove, internal = false, shared = null) {
    const instanceKey = this.#instance(id);
    const allowed = isHostSubject(id) ? ['ssh'] : internal ? KINDS : GENERIC_KINDS;
    if (!allowed.includes(kind) || !keysAre(input, remove ? 'expectedSha256' : 'expectedSha256,value')) fail('CREDENTIAL_INVALID');
    if (!remove) validSecret(kind, input.value);
    // New RCON values must survive the CoD4x command line, which splits at '+'.
    // Not part of document decoding, so older stored values stay readable.
    if (!remove && kind === 'rcon' && input.value.includes('+')) fail('CREDENTIAL_INVALID');
    const doc = await this.#document();
    if (this.#instance(id) !== instanceKey) fail('VAULT_CONFLICT');
    const old = doc.credentials.find(record => record.instanceKey === instanceKey && record.kind === kind);
    doc.credentials = doc.credentials.filter(record => record.instanceKey !== instanceKey || record.kind !== kind);
    if (!remove) doc.credentials.push({ id: old?.id || randomUUID(), instanceId: id, instanceKey, kind, value: input.value,
      updatedAt: old?.value === input.value ? old.updatedAt : new Date().toISOString() });
    doc.credentials.sort((a, b) => (a.instanceKey + ':' + a.kind).localeCompare(b.instanceKey + ':' + b.kind));
    if (shared && !remove && SHARED_WARNING[kind]) shared.instances = this.#sharedWith(doc.credentials, id, kind, input.value);
    const bytes = Buffer.from(JSON.stringify(doc));
    try { decodeDocument(bytes); return await this.#storage.update(bytes, input.expectedSha256); }
    finally { bytes.fill(0); }
  }
  async set(id, kind, input) {
    return this.#exclusive(async () => {
      const shared = { instances: [] };
      const result = await this.#change(id, kind, input, false, false, shared);
      return shared.instances.length ? { ...result, warnings: [{ code: SHARED_WARNING[kind], instances: shared.instances }] } : result;
    });
  }
  async remove(id, kind, input) { return this.#exclusive(() => this.#change(id, kind, input, true)); }
  // One !auth password per B3 level; value null clears that level.
  async setB3AuthPassword(id, input) {
    if (!keysAre(input, 'expectedSha256,level,value')) fail('B3_AUTH_PASSWORD_INVALID');
    const { level, value, expectedSha256 } = input;
    validB3AuthLevel(level);
    const checkSecret = validB3AuthPassword;
    if (value !== null) checkSecret(value);
    return this.#exclusive(async () => {
      const instanceKey = this.#instance(id);
      const record = (await this.#document()).credentials.find(entry => entry.instanceKey === instanceKey && entry.kind === 'b3auth');
      // A Map, not an object: the level is a validated number, but no key can then ever reach a prototype.
      const map = new Map(record ? Object.entries(JSON.parse(record.value)) : []);
      if (value === null) map.delete(String(level)); else map.set(String(level), value);
      const remove = !map.size;
      await this.#change(id, 'b3auth', remove ? { expectedSha256 } : { expectedSha256, value: JSON.stringify(Object.fromEntries(map)) }, remove, true);
      return { level, set: value !== null };
    });
  }
  // Block 25: the IW4MAdmin account ({ clientId, password }) or null to remove it. The password is never returned.
  async setIw4mAccount(id, input) {
    if (!keysAre(input, 'account,expectedSha256')) fail('CREDENTIAL_INVALID');
    const { account, expectedSha256 } = input;
    if (account !== null) validIw4mAccount(account);
    return this.#exclusive(async () => {
      const remove = account === null;
      await this.#change(id, 'iw4m', remove ? { expectedSha256 } : { expectedSha256, value: JSON.stringify({ clientId: account.clientId, password: account.password }) }, remove, true);
      return { set: !remove, clientId: remove ? null : account.clientId };
    });
  }
  // Internal transfer scope, never an HTTP read API. Consumers must honor the
  // abort signal before irreversible work and own any further copies they make.
  async withRuntimeCredentials(id, action) {
    if (typeof action !== 'function') fail('CREDENTIAL_INVALID');
    return this.#turn(() => this.#runtimeScope(id, action));
  }
  async #runtimeScope(id, action) {
    const instanceKey = this.#instance(id);
    const doc = await this.#document();
    if (this.#instance(id) !== instanceKey) fail('VAULT_CONFLICT');
    if (this.#storage.locked) fail('VAULT_LOCKED');
    const find = kind => doc.credentials.find(value => value.instanceId === id && value.instanceKey === instanceKey && value.kind === kind);
    let credentials;
    if (isHostSubject(id)) {
      // An SSH host gets the key and the passphrase as separate buffers.
      const record = find('ssh');
      const secret = record ? JSON.parse(record.value) : null;
      credentials = { privateKey: secret ? Buffer.from(secret.privateKey) : null, passphrase: secret?.passphrase ? Buffer.from(secret.passphrase) : null };
    } else {
      credentials = Object.fromEntries(KINDS.map(kind => [kind, find(kind) ? Buffer.from(find(kind).value) : null]));
    }
    const controller = new AbortController();
    const lease = { credentials, controller };
    this.#runtimeLease = lease;
    try {
      const result = await action(Object.freeze(credentials), controller.signal);
      if (controller.signal.aborted || this.#storage.locked) fail('VAULT_LOCKED');
      const verified = await this.#storage.readVerifiedUnlocked();
      verified.fill(0);
      if (controller.signal.aborted || this.#storage.locked) fail('VAULT_LOCKED');
      if (this.#instance(id) !== instanceKey) fail('VAULT_CONFLICT');
      if (controller.signal.aborted || this.#storage.locked) fail('VAULT_LOCKED');
      return result;
    } finally {
      for (const value of Object.values(credentials)) value?.fill(0);
      this.#runtimeLease = null;
    }
  }
  // Internal runtime seam only: callers own/wipe the returned Buffer. Never
  // expose this through a read endpoint, diagnostics, logs or runtime history.
  async resolve(id, kind) {
    const instanceKey = this.#instance(id);
    if (!KINDS.includes(kind)) fail('CREDENTIAL_INVALID');
    const record = (await this.#document()).credentials.find(value => value.instanceId === id && value.instanceKey === instanceKey && value.kind === kind);
    if (this.#instance(id) !== instanceKey) fail('VAULT_CONFLICT');
    if (!record) fail('CREDENTIAL_NOT_CONFIGURED');
    return Buffer.from(record.value);
  }
}
