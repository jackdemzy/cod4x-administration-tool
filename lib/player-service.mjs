import { validKickReason } from './kick-reason.mjs';
import { playerId } from './player-store.mjs';
import { maskIp, maskGuid } from './b3-admin.mjs';

const fail = code => Object.assign(new Error(code), { code });
const MAX_MINUTES = 525_600;
const PAGE = query => ({ offset: Number.isInteger(query?.offset) && query.offset >= 0 ? query.offset : 0, limit: Number.isInteger(query?.limit) && query.limit > 0 ? Math.min(query.limit, 100) : 25 });

const maskedId = (record, full) => (record.playerId && !full ? { playerId: maskGuid(record.playerId) } : {});

// Native player history and bans. Full ids and addresses only with `full` (config.manage); audit carries ids and counts, never names, IPs or reasons.
export class PlayerService {
  #syncing = Promise.resolve();
  // banlistSync(bans) -> { written, unsupported, instances, failed } | null: copies bans into the simplebanlist file of servers that use the plugin.
  constructor({ store, tracker, audit = () => {}, banlistSync = async () => null }) { Object.assign(this, { store, tracker, audit, banlistSync }); }
  // One at a time: with two in parallel the older list could be written last.
  syncBanlist() { return (this.#syncing = this.#syncing.then(() => this.#sync())); }
  async #sync() {
    let result;
    try { result = await this.banlistSync(this.store.allBans()); } catch { result = { instances: 0, written: 0, unsupported: 0, failed: 1 }; }
    if (result?.failed) this.audit('warn', 'players.banlist_sync_failed', { code: 'BANLIST_SYNC_FAILED', failed: result.failed });
    return result;
  }
  #player(player, full) { return { ...player, ...maskedId(player, full), id: playerId(player.key), key: full ? player.key : maskGuid(player.key), addresses: full ? player.addresses : player.addresses.map(maskIp) }; }
  #ban(ban, full) { return { ...ban, ...maskedId(ban, full), key: ban.key && !full ? maskGuid(ban.key) : ban.key, address: ban.address && !full ? maskIp(ban.address) : ban.address }; }
  list(query, full) {
    const { total, players } = this.store.find({ search: typeof query?.search === 'string' ? query.search.slice(0, 64) : '', full, ...PAGE(query) });
    return { total, players: players.map(player => this.#player(player, full)) };
  }
  get(id, full) {
    const player = typeof id === 'string' ? this.store.getById(id) : null;
    if (!player) throw fail('PLAYER_NOT_FOUND');
    return this.#player(player, full);
  }
  bans(query, full) { const { total, bans } = this.store.listBans(PAGE(query)); return { total, bans: bans.map(ban => this.#ban(ban, full)) }; }
  async ban(input, actor) {
    const body = input && typeof input === 'object' ? input : {};
    const known = typeof body.playerId === 'string' ? this.store.getById(body.playerId) : null;
    if (body.playerId !== undefined && !known) throw fail('PLAYER_NOT_FOUND');
    const key = known ? known.key : body.key === undefined || body.key === null ? null : body.key, address = body.address === undefined || body.address === null ? null : body.address;
    if ((key !== null && !(typeof key === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(key))) || (address !== null && !(typeof address === 'string' && /^[0-9a-fA-F.:]{3,45}$/.test(address)))) throw fail('PLAYER_INVALID');
    const minutes = body.durationMinutes ?? null;
    if (minutes !== null && !(Number.isInteger(minutes) && minutes >= 1 && minutes <= MAX_MINUTES)) throw fail('PLAYER_INVALID');
    let reason;
    try { reason = validKickReason(body.reason ?? ''); } catch { throw fail('PLAYER_INVALID'); }
    const ban = this.store.addBan({ key, address, reason, durationMinutes: minutes, actor });
    await this.store.flush();
    this.audit('info', 'players.ban', { banId: ban.id, actor, permanent: minutes === null });
    const banlist = await this.syncBanlist();
    await this.tracker.enforceNow().catch(() => {});
    return { ban: this.#ban(ban, false), enforcement: 'while-control-runs', banlist };
  }
  async revoke(id, actor) {
    const ban = this.store.revokeBan(String(id), actor);
    await this.store.flush();
    this.audit('info', 'players.unban', { banId: ban.id, actor });
    return { ban: this.#ban(ban, false), banlist: await this.syncBanlist() };
  }
}
