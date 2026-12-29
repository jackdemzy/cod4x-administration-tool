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
const clean = (value, max) => String(value ?? '').replace(/[\\;"\r\n]/g, ' ').slice(0, max); // info strings cannot hold \ ; "
const parse = line => { const parts = line.split('\\'); const out = {}; for (let i = 1; i + 1 < parts.length; i += 2) out[parts[i]] = parts[i + 1]; return out; };

export const banPlayerId = ban => (/^[1-9]\d{0,19}$/.test(ban?.playerId ?? '') ? ban.playerId : null);

function line(ban) {
  const seconds = ms => String(Math.floor(ms / 1000));
  const fields = [['create', seconds(ban.createdAt)], ['exp', ban.expiresAt === null ? '-1' : seconds(ban.expiresAt)], ['rsn', clean(ban.reason, 127)],
    ['nick', clean(ban.name, 32)], ['asteamid', '0'], ['playerid', banPlayerId(ban)]];
  if (/^[0-9a-fA-F.:]{3,45}$/.test(ban.address ?? '')) fields.unshift(['netadr', ban.address]);
  return `${fields.map(([key, value]) => `\\${key}\\${value}`).join('')}\\`;
}

// Makes the file hold exactly the active, playerid-based bans of `bans` plus any line CONTROL did not write
// (other plugins' or hand-made entries stay). Returns { written, unsupported }: unsupported = active bans without a playerid.
export async function syncBanlist(homePath, bans, now = Date.now()) {
  const file = path.join(homePath, BANLIST_FILE);
  let existing = [];
  try { existing = (await readRegular(file, { maxBytes: MAX_BYTES })).toString('utf8').split(/\r?\n/).filter(Boolean); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const ours = new Set(bans.map(banPlayerId).filter(Boolean)); // every ban CONTROL knows, also revoked ones: those lines are replaced or dropped
  const kept = existing.filter(text => text.startsWith('/') || !ours.has(parse(text).playerid));
  const active = bans.filter(ban => ban.revokedAt === null && (ban.expiresAt === null || ban.expiresAt > now));
  const written = active.filter(banPlayerId);
  const lines = [...kept, ...written.map(line)];
  if (lines.join('\n') !== existing.join('\n')) {
    const temp = `${file}.${process.pid}.tmp`;
    await fs.writeFile(temp, `${lines.join('\n')}\n`, { mode: 0o600 });
    await renameWithRetry(temp, file);
  }
  return { written: written.length, unsupported: active.length - written.length };
}
