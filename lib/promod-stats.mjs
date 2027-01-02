// Player statistics from the game log lines Promod LIVE writes (README 2.15+):
//   P_A;guid;entity;name;shots;hits;damage done;damage taken;friendly damage done;friendly damage taken
//   P_P / P_D / P_F / P_HQC / P_HQD;guid;entity;name
// Read only: the tail of the instance's g_log; nothing is stored.
import fs from 'node:fs/promises';
import path from 'node:path';
import { openRegular } from './safe-file.mjs';
import { gameLogPath } from './b3-config.mjs';
import { readValidatedInstanceConfig } from './instance-config-validator.mjs';
import { parseConfigAssignments } from './config-engine.mjs';

export const PROMOD_LOG_TAIL_BYTES = 8 * 1024 * 1024;
export const PROMOD_MAX_PLAYERS = 200;
const LINE = /^\s*(?:\d+(?::\d+)*\s+)?(P_A|P_P|P_D|P_F|P_HQC|P_HQD);([^\r\n]*)/;
const EVENTS = { P_P: 'plants', P_D: 'defuses', P_F: 'captures', P_HQC: 'hqCaptures', P_HQD: 'hqDestroys' };
const COUNTERS = ['shots', 'hits', 'damage', 'taken', 'friendlyDamage', 'friendlyTaken'];
const blank = () => ({ shots: 0, hits: 0, damage: 0, taken: 0, friendlyDamage: 0, friendlyTaken: 0, plants: 0, defuses: 0, captures: 0, hqCaptures: 0, hqDestroys: 0 });

export function parsePromodStats(text) {
  const players = new Map();
  for (const line of String(text).split('\n')) {
    const match = LINE.exec(line);
    if (!match) continue;
    const [, tag, rest] = match, fields = rest.split(';');
    let numbers = [];
    if (tag === 'P_A') {
      numbers = fields.slice(-6).map(Number);
      if (fields.length < 9 || !numbers.every(value => Number.isSafeInteger(value) && value >= 0)) continue;
    }
    // Names may contain ";", so the name is everything between the entity number and the counters.
    const name = fields.slice(2, tag === 'P_A' ? -6 : undefined).join(';').replace(/\^\d/g, '').slice(0, 64);
    const guid = fields[0].trim().slice(0, 40);
    if (!name && !guid) continue;
    const key = guid && guid !== '0' ? guid : `name:${name}`; // bots and LAN players share id 0
    const player = players.get(key) ?? { guid, name, ...blank() };
    player.name = name || player.name;
    if (tag === 'P_A') COUNTERS.forEach((counter, index) => { player[counter] += numbers[index]; });
    else player[EVENTS[tag]] += 1;
    players.set(key, player);
  }
  return [...players.values()]
    .map(player => ({ ...player, accuracy: player.shots ? Math.round(1000 * Math.min(player.hits, player.shots) / player.shots) / 10 : null }))
    .sort((a, b) => b.damage - a.damage || a.name.localeCompare(b.name))
    .slice(0, PROMOD_MAX_PLAYERS);
}

// Not ConfigEngineStorage.read(): it rejects dvars outside the editor schema, which Promod configs have.
export async function readPromodEntries(instance) {
  return parseConfigAssignments((await readValidatedInstanceConfig(instance)).text);
}

// { configured: false } when the managed config has no usable g_log; an absent log file is an empty list.
// A Promod mod may set g_log to "games_mp.log" itself (fps_promod_276 does), so from the first map change on the
// server writes there instead of the configured file. With a mod, both files are read; a line is only in one of them.
export async function readPromodStats(instance, entries, { tailBytes = PROMOD_LOG_TAIL_BYTES } = {}) {
  let files;
  try {
    files = [gameLogPath(instance, entries.find(entry => entry.name === 'g_log')?.value)];
    if (instance.fsGame) files.push(gameLogPath(instance, 'games_mp.log'));
  } catch { return { configured: false, players: [] }; }
  const logs = (await Promise.all([...new Set(files)].map(file => readTail(instance.homePath, file, tailBytes)))).filter(Boolean)
    .sort((a, b) => a.mtimeMs - b.mtimeMs); // oldest first, so the latest name of a player wins
  if (!logs.length) return { configured: true, players: [] };
  return { configured: true, truncated: logs.some(log => log.truncated), players: parsePromodStats(logs.map(log => log.text).join('\n')) };
}

// openRegular() only checks the file itself; a linked folder below the home (main/logs) would lead outside.
// The identity check catches a folder that was a link at open time and has been swapped for a real one.
export async function assertInside(home, file, opened) {
  const expected = path.join(await fs.realpath(home), path.relative(home, file)), actual = await fs.realpath(file);
  const same = process.platform === 'win32' ? expected.toLowerCase() === actual.toLowerCase() : expected === actual;
  const named = await fs.lstat(file);
  if (!same || named.dev !== opened.dev || named.ino !== opened.ino || (await fs.lstat(home)).isSymbolicLink()) throw Object.assign(new Error('UNSAFE_FILE'), { code: 'UNSAFE_FILE' });
}

async function readTail(home, file, tailBytes) {
  let held;
  try { held = await openRegular(file, { singleLink: true }); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  try {
    const { handle, stats } = held, start = Math.max(0, stats.size - tailBytes);
    // One byte before the tail tells whether its first line is cut.
    const from = Math.max(0, start - 1), buffer = Buffer.alloc(stats.size - from);
    await assertInside(home, file, stats);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, from);
    await assertInside(home, file, stats);
    let text = buffer.toString('utf8', 0, bytesRead);
    if (start) text = text.includes('\n') ? text.slice(text.indexOf('\n') + 1) : '';
    return { text, truncated: start > 0, mtimeMs: stats.mtimeMs };
  } finally { await held.handle.close().catch(() => {}); }
}
