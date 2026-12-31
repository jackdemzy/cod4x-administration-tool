import fs from 'node:fs/promises';
import path from 'node:path';
import { readRegular } from './safe-file.mjs';
import { renameWithRetry } from './atomic-rename.mjs';

// Ban file of the CoD4x plugin "simplebanlist" (CoD4x_Server plugins/simplebanlist/main.c):
// <home>/banlist_v2.dat, one info string per line: \netadr\<ip>\create\<unix>\exp\<unix|-1>\rsn\..\nick\..\asteamid\0\playerid\<digits>\
// The plugin matches on playerid ONLY (an entry without one is rejected), reads the file at start and again
// before every ban it adds itself, and keeps the list in memory while it runs. So a line written here
// counts after the next server start; CONTROL's own kick still covers a running server.
export const BANLIST_FILE = 'banlist_v2.dat';
const MAX_BYTES = 8 * 1024 * 1024;
// The plugin reads with fgets into char[256]: a longer line is split and the ban is lost. 254 bytes + newline, minus 6
// because its own rewrite can turn the admin id "0" into "[I:0:0]".
const MAX_LINE_BYTES = 248;
const clean = value => String(value ?? '').replace(/[\\;"\r\n]/g, ' '); // info strings cannot hold \ ; "
const cut = (text, bytes) => Buffer.from(text).subarray(0, bytes).toString().replace(/\uFFFD$/, ''); // never half a UTF-8 character
const parse = line => { const parts = line.split('\\'); const out = {}; for (let i = 1; i + 1 < parts.length; i += 2) out[parts[i]] = parts[i + 1]; return out; };

// Same check as ParseSteam64ID (src/sapi.c): the server drops an id with another universe or account type.
function validId(id) {
  const value = BigInt(id), universe = value >> 56n, type = (value >> 52n) & 15n;
  return value < 1n << 64n && ((universe >= 1n && universe <= 4n) || (universe >= 32n && universe < 40n)) && type >= 1n && type <= 10n;
}
export const banPlayerId = ban => (/^[1-9]\d{0,19}$/.test(ban?.playerId ?? '') && validId(ban.playerId) ? ban.playerId : null);

// With sv_usesteam64id 0 the plugin rewrites every id as [U:<universe>:<account>] (SV_SApiSteamIDTo3IDString).
function linePlayerId(text) {
  const id = parse(text).playerid, short = /^\[U:(\d{1,3}):(\d{1,10})\]$/.exec(id ?? '');
  return short ? String((BigInt(short[1]) << 56n) | (1n << 52n) | (1n << 32n) | BigInt(short[2])) : id;
}

const endOf = ban => Math.min(ban.revokedAt ?? Infinity, ban.expiresAt ?? Infinity);
const seconds = ms => String(Math.floor(ms / 1000));
const expiry = ban => (ban.expiresAt === null ? '-1' : seconds(ban.expiresAt));

function line(ban) {
  const address = /^[0-9a-fA-F.:]{3,45}$/.test(ban.address ?? '') ? ban.address : null;
  const build = reason => `${[...(address ? [['netadr', address]] : []), ['create', seconds(ban.createdAt)], ['exp', expiry(ban)],
    ['rsn', reason], ['nick', cut(clean(ban.name), 32)], ['asteamid', '0'], ['playerid', banPlayerId(ban)]].map(([key, value]) => `\\${key}\\${value}`).join('')}\\`;
  // The plugin may write a short IPv6 address back in full (up to 41 characters).
  const spare = address?.includes(':') ? Math.max(0, 41 - address.length) : 0;
  return build(cut(clean(ban.reason), Math.min(127, MAX_LINE_BYTES - spare - Buffer.byteLength(build('')))));
}

// Makes the file hold exactly the active, playerid-based bans of `bans` plus any line CONTROL did not write
// (other plugins' or hand-made entries stay). A ban the server itself set on a player CONTROL knows stays while it
// ends later than CONTROL's own, until that player is unbanned in CONTROL.
// Returns { written, unsupported }: written = lines of CONTROL (one per player), unsupported = active bans without a playerid the server accepts.
export async function syncBanlist(homePath, bans, now = Date.now()) {
  const file = path.join(homePath, BANLIST_FILE);
  let existing = [];
  // latin1 keeps every byte: player names in the server's own lines need not be UTF-8.
  try { existing = (await readRegular(file, { maxBytes: MAX_BYTES })).toString('latin1').split(/\r?\n/).filter(Boolean); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const players = new Map(); // per playerid: `ban` = the active ban that ends last (the plugin takes one line per id), `own` = lines CONTROL wrote
  for (const ban of bans) {
    const id = banPlayerId(ban);
    if (!id) continue;
    if (!players.has(id)) players.set(id, { ban: null, own: new Set(), revokedAt: -Infinity });
    const player = players.get(id);
    player.own.add(`${seconds(ban.createdAt)}/${expiry(ban)}`);
    player.revokedAt = Math.max(player.revokedAt, ban.revokedAt ?? -Infinity);
    if (endOf(ban) > now && !(player.ban && endOf(player.ban) >= endOf(ban))) player.ban = ban;
  }
  const kept = existing.filter(text => {
    const player = text.startsWith('/') ? null : players.get(linePlayerId(text));
    if (!player) return true;
    const { create, exp } = parse(text);
    // The plugin stamps a ban it sets or changes with a new create time, so any other line is the server's own.
    if (player.own.has(`${create}/${exp}`) || (Number(create) || 0) * 1000 <= player.revokedAt) return false;
    if (player.ban && !((exp === '-1' ? Infinity : Number(exp) * 1000) > endOf(player.ban))) return false;
    player.ban = null; // the server's ban outlasts CONTROL's: one line per id
    return true;
  });
  const supported = [...players.values()].map(player => player.ban).filter(Boolean);
  const active = bans.filter(ban => ban.revokedAt === null && endOf(ban) > now);
  const lines = [...kept, ...supported.map(ban => Buffer.from(line(ban)).toString('latin1'))];
  if (lines.join('\n') !== existing.join('\n')) {
    const temp = `${file}.${process.pid}.tmp`;
    await fs.writeFile(temp, `${lines.join('\n')}\n`, { mode: 0o600, encoding: 'latin1' });
    await renameWithRetry(temp, file);
  }
  return { written: supported.length, unsupported: active.filter(ban => !banPlayerId(ban)).length };
}

// One server whose folder or file is unusable must not keep the bans from the others.
export async function syncBanlists(homePaths, bans, now = Date.now()) {
  const result = { instances: 0, written: 0, unsupported: 0, failed: 0 };
  for (const homePath of homePaths) {
    try { Object.assign(result, await syncBanlist(homePath, bans, now)); result.instances++; } catch { result.failed++; }
  }
  return result;
}
