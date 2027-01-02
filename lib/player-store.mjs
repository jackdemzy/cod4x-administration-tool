import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { readRegular } from './safe-file.mjs';
import { renameWithRetry } from './atomic-rename.mjs';

// Native player history and ban list (no B3). One JSON file; shortcut: O(n) per write, move to SQLite only if the caps below are reached in practice.
export const LIMITS = Object.freeze({ players: 50_000, perPlayer: 20, bans: 5_000, fileBytes: 32 * 1024 * 1024, sessionGapMs: 60_000, keepInactiveBansMs: 30 * 24 * 3_600_000 });
const fail = code => Object.assign(new Error(code), { code });
export const playerId = key => crypto.createHash('sha256').update(String(key)).digest('hex').slice(0, 16);
// "1.2.3.4:28960" and "[::1]:28960" lose their port; a bare IPv6 address keeps all its groups.
const host = address => {
  const text = String(address || ''), bracket = /^\[([^\]]+)\](?::\d+)?$/.exec(text);
  return bracket ? bracket[1] : text.split(':').length === 2 ? text.replace(/:\d+$/, '') : text;
};
const pushCapped = (list, value) => { const at = list.indexOf(value); if (at !== -1) list.splice(at, 1); list.push(value); if (list.length > LIMITS.perPlayer) list.shift(); };

export class PlayerStore {
  #players = new Map(); #bans = []; #dirty = false; #lastFlush = 0; #flushing = Promise.resolve(); #unreadable = false;
  constructor({ file, now = Date.now }) { this.file = file; this.now = now; }
  async load() {
    let data;
    try { data = JSON.parse((await readRegular(this.file, { maxBytes: LIMITS.fileBytes })).toString('utf8')); }
    catch (error) {
      if (error.code === 'ENOENT') return;
      // Only broken JSON counts as corrupt. A file that cannot be read (locked, no permission, too large)
      // must never be overwritten by an empty list: history and bans stay untouched until the next start.
      this.#unreadable = true;
      if (!(error instanceof SyntaxError)) throw error;
      await fs.copyFile(this.file, `${this.file}.corrupt`);
      this.#unreadable = false;
      return { corrupt: true };
    }
    for (const player of Array.isArray(data?.players) ? data.players : []) if (typeof player?.key === 'string') this.#players.set(player.key, player);
    this.#bans = Array.isArray(data?.bans) ? data.bans.filter(ban => typeof ban?.id === 'string') : [];
  }
  recordSighting({ key, name, address, instanceId, playerId = null }) {
    const at = this.now();
    let player = this.#players.get(key);
    if (!player) {
      if (this.#players.size >= LIMITS.players) { // drop the longest unseen player
        const oldest = [...this.#players.values()].sort((a, b) => a.lastSeen - b.lastSeen)[0];
        this.#players.delete(oldest.key);
      }
      player = { key, names: [], addresses: [], instances: [], firstSeen: at, lastSeen: at, sessions: 0 };
      this.#players.set(key, player);
    }
    if (at - player.lastSeen > LIMITS.sessionGapMs || player.sessions === 0) player.sessions++;
    player.lastSeen = at;
    if (name) pushCapped(player.names, name);
    if (address && address !== 'bot') pushCapped(player.addresses, host(address));
    if (/^[1-9]\d{0,19}$/.test(playerId ?? '')) player.playerId = playerId; // the id the simplebanlist plugin matches on
    if (instanceId && !player.instances.includes(instanceId)) player.instances.push(instanceId);
    this.#dirty = true;
  }
  #readable() { if (this.#unreadable) throw fail('PLAYERS_STORE_UNREADABLE'); }
  // full=false: hidden keys and addresses are not searchable either, otherwise a search reveals them.
  find({ search = '', offset = 0, limit = 50, full = true } = {}) {
    this.#readable();
    const needle = String(search).toLowerCase();
    const all = [...this.#players.values()].filter(p => !needle || p.names.some(n => n.toLowerCase().includes(needle))
      || (full && (p.key.toLowerCase().includes(needle) || p.addresses.some(a => a.includes(needle)))))
      .sort((a, b) => b.lastSeen - a.lastSeen);
    return { total: all.length, players: all.slice(offset, offset + Math.min(limit, 200)) };
  }
  get(key) { return this.#players.get(key) ?? null; }
  getById(id) { for (const player of this.#players.values()) if (playerId(player.key) === id) return player; return null; }
  addBan({ key = null, address = null, reason = '', durationMinutes = null, actor = null } = {}) {
    this.#readable();
    if (!key && !address) throw fail('BAN_TARGET_REQUIRED');
    const at = this.now();
    // Expired and revoked bans only count against the limit for 30 days.
    this.#bans = this.#bans.filter(ban => this.#active(ban) || at - (ban.revokedAt ?? ban.expiresAt) < LIMITS.keepInactiveBansMs);
    if (this.#bans.length >= LIMITS.bans) throw fail('BAN_LIMIT');
    const ban = { id: crypto.randomUUID(), key, address: address ? host(address) : null, name: key ? (this.#players.get(key)?.names.at(-1) ?? null) : null, playerId: key ? (this.#players.get(key)?.playerId ?? null) : null,
      reason, actor, createdAt: at, expiresAt: durationMinutes == null ? null : at + durationMinutes * 60_000, revokedAt: null };
    this.#bans.push(ban); this.#dirty = true;
    return ban;
  }
  revokeBan(id, actor = null) {
    this.#readable();
    const ban = this.#bans.find(b => b.id === id && b.revokedAt === null);
    if (!ban) throw fail('BAN_NOT_FOUND');
    ban.revokedAt = this.now(); ban.revokedBy = actor; this.#dirty = true;
    return ban;
  }
  #active(ban) { return ban.revokedAt === null && (ban.expiresAt === null || ban.expiresAt > this.now()); }
  activeBanFor({ key, address } = {}) {
    return this.#bans.find(ban => this.#active(ban) && ((key && ban.key === key) || (address && ban.address === host(address)))) ?? null;
  }
  // Bans from before CONTROL stored the playerid get it once the player has been seen again.
  allBans() { return this.#bans.map(ban => (ban.playerId || !ban.key ? ban : { ...ban, playerId: this.#players.get(ban.key)?.playerId ?? null })); }
  listBans({ offset = 0, limit = 50 } = {}) {
    this.#readable();
    const all = [...this.#bans].reverse().map(ban => ({ ...ban, active: this.#active(ban) }));
    return { total: all.length, bans: all.slice(offset, offset + Math.min(limit, 200)) };
  }
  // minIntervalMs: the poll loop writes at most this often; bans and unbans flush at once.
  // One at a time: two writers would share the temp file.
  flush(options) { return (this.#flushing = this.#flushing.catch(() => {}).then(() => this.#write(options))); }
  async #write({ minIntervalMs = 0 } = {}) {
    if (this.#unreadable || !this.#dirty || this.now() - this.#lastFlush < minIntervalMs) return;
    this.#dirty = false; this.#lastFlush = this.now();
    const temp = `${this.file}.${process.pid}.tmp`;
    await fs.mkdir(path.dirname(this.file), { recursive: true, mode: 0o700 });
    try {
      await fs.writeFile(temp, JSON.stringify({ version: 1, players: [...this.#players.values()], bans: this.#bans }), { mode: 0o600 });
      await renameWithRetry(temp, this.file);
    } catch (error) { this.#dirty = true; throw error; }
  }
}
