// Block 24b: login brake. After maxFailures failed logins for one client and
// user inside windowMs the pair is locked for lockMs; a success clears it. Used
// by the local login and the remote gateway. Bounded so a flood of random user
// names cannot grow memory without limit.
import crypto from 'node:crypto';

export const LOGIN_MAX_FAILURES = 10;
const KEY_MAX = 200;
export const LOGIN_WINDOW_MS = 15 * 60e3;
export const LOGIN_LOCK_MS = 15 * 60e3;

// Native security check 2026-12-07 (low finding 4): onChange runs after every change, so the owner can
// store snapshot() and hand it back to restore() after a restart; a restart no longer lifts a lock.
export class LoginThrottle {
  #entries = new Map(); #maxFailures; #windowMs; #lockMs; #now; #maxEntries; #onChange;
  constructor({ maxFailures = LOGIN_MAX_FAILURES, windowMs = LOGIN_WINDOW_MS, lockMs = LOGIN_LOCK_MS, now = Date.now, maxEntries = 10_000, onChange = null } = {}) {
    this.#maxFailures = maxFailures; this.#windowMs = windowMs; this.#lockMs = lockMs; this.#now = now; this.#maxEntries = maxEntries; this.#onChange = onChange;
  }
  #changed() { try { this.#onChange?.(); } catch {} }
  // Only live entries: failures inside the window and locks that have not run out.
  snapshot() {
    const entries = [];
    for (const key of [...this.#entries.keys()]) {
      const entry = this.#entry(key);
      if (entry && key.length <= KEY_MAX) entries.push([key, { failures: [...entry.failures], lockedUntil: entry.lockedUntil }]);
    }
    return entries;
  }
  // Takes a snapshot() back; anything malformed is skipped, never trusted beyond the configured lock.
  restore(entries) {
    if (!Array.isArray(entries)) return 0;
    const now = this.#now();
    let count = 0;
    for (const item of entries.slice(-this.#maxEntries)) {
      if (!Array.isArray(item) || typeof item[0] !== 'string' || item[0].length > KEY_MAX || !item[1] || typeof item[1] !== 'object') continue;
      const failures = Array.isArray(item[1].failures) ? item[1].failures.filter(t => Number.isFinite(t) && t > now - this.#windowMs && t <= now).slice(-this.#maxFailures) : [];
      const lockedUntil = Number.isFinite(item[1].lockedUntil) ? Math.min(item[1].lockedUntil, now + this.#lockMs) : 0;
      if (!failures.length && lockedUntil <= now) continue;
      this.#entries.set(item[0], { failures, lockedUntil: lockedUntil > now ? lockedUntil : 0 });
      count++;
    }
    return count;
  }
  // Codex review of #117: a key longer than KEY_MAX (a huge user name or forwarded client) is replaced by
  // its SHA-256, so it still counts per value but cannot grow the memory or the stored state.
  static key(client, username) {
    const key = `${String(client || 'unknown')}|${String(username || '').trim().toLowerCase()}`;
    return key.length <= KEY_MAX ? key : `sha256:${crypto.createHash('sha256').update(key).digest('hex')}`;
  }
  #entry(key) {
    const entry = this.#entries.get(key);
    if (!entry) return null;
    const now = this.#now();
    if (entry.lockedUntil && entry.lockedUntil <= now) { this.#entries.delete(key); return null; }
    entry.failures = entry.failures.filter(t => t > now - this.#windowMs);
    if (!entry.failures.length && !entry.lockedUntil) { this.#entries.delete(key); return null; }
    return entry;
  }
  check(key) {
    const entry = this.#entry(key);
    const retryAfterMs = entry?.lockedUntil ? entry.lockedUntil - this.#now() : 0;
    return { locked: retryAfterMs > 0, retryAfterMs };
  }
  // Returns true when this failure locked the pair.
  fail(key) {
    const now = this.#now();
    const entry = this.#entry(key) || { failures: [], lockedUntil: 0 };
    entry.failures.push(now);
    if (entry.failures.length >= this.#maxFailures) entry.lockedUntil = now + this.#lockMs;
    this.#entries.delete(key); this.#entries.set(key, entry);
    while (this.#entries.size > this.#maxEntries) this.#entries.delete(this.#entries.keys().next().value);
    this.#changed();
    return entry.lockedUntil > now;
  }
  // Returns true when it cleared an entry (only then is there anything to store).
  succeed(key) { if (!this.#entries.delete(key)) return false; this.#changed(); return true; }
  get size() { return this.#entries.size; }
}

// Security audit 4.18.26 (A5-3): every loopback address (all of 127.0.0.0/8 and ::1) is
// the same local client, so a local caller cannot pick a fresh address per attempt.
export function loginClient(address) {
  const value = String(address || '');
  if (value === '::1' || /^(?:::ffff:)?127\./i.test(value)) return 'loopback';
  return value || 'unknown';
}
