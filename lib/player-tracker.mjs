// Polls `status` of every running local instance, feeds the PlayerStore and kicks actively banned players (verified kick path).
// This enforcement only exists while CONTROL runs; servers with the simplebanlist plugin also get a ban file (banlist-file.mjs).
export function playerKey(player) {
  const steam = String(player.steamid ?? '');
  if (steam && steam !== '0') return steam;
  const id = String(player.playerid ?? '');
  return id && id !== '0' ? id : null;
}

export class PlayerTracker {
  #timer = null; #running = null;
  constructor({ store, rcon, listInstances, isRunning, audit = () => {}, intervalMs = 5000 }) { Object.assign(this, { store, rcon, listInstances, isRunning, audit, intervalMs }); }
  start() { if (!this.#timer) this.#timer = setInterval(() => { this.pollOnce().catch(() => {}); }, this.intervalMs).unref(); }
  stop() { clearInterval(this.#timer); this.#timer = null; }
  pollOnce() { return this.#running ??= this.#scan({ record: true }).finally(() => { this.#running = null; }); }
  enforceNow() { return this.#scan({ record: false }); }
  async #scan({ record }) {
    let instances = [];
    try { instances = this.listInstances(); } catch { return; }
    for (const { id } of instances) {
      try {
        if (!(await this.isRunning(id))) continue;
        const { players } = await this.rcon.online(id, { full: true, steamid: true });
        for (const player of players) {
          if (player.bot || ['CNCT', 'ZMBI'].includes(player.ping)) continue;
          const key = playerKey(player);
          if (!key) continue;
          if (record) this.store.recordSighting({ key, name: player.name, address: player.address, instanceId: id, playerId: String(player.playerid ?? '') });
          const ban = this.store.activeBanFor({ key, address: player.address });
          if (ban) await this.#kick(id, player, ban);
        }
      } catch { /* one unreachable instance must not stop the others */ }
    }
    if (record) await this.store.flush({ minIntervalMs: 60_000 }).catch(() => {});
  }
  async #kick(id, player, ban) {
    let ok = true;
    try { await this.rcon.kick(id, { slot: player.slot, playerid: player.playerid, name: player.name, reason: ban.reason || '' }, 'player-ban'); }
    catch { ok = false; }
    this.audit(ok ? 'info' : 'warn', 'players.ban_enforced', { instanceId: id, banId: ban.id, ok });
  }
}
