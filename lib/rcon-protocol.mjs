// CoD4x Dedicated RCON wire format, checked against callofduty4x/CoD4x_Server
// (src/sv_main.c SV_ConnectionlessPacket / SVC_RemoteCommand / SV_FlushRedirect):
// request  = 0xFFFFFFFF "rcon <rcon_password> <command>"
// response = one or more 0xFFFFFFFF "print\n<chunk>" packets (1024 byte redirect buffer)
// bad password -> "Bad rcon" (only one deny answer per 100 ms, otherwise silence)
// server password shorter than 8 characters -> "No rconpassword set on server ..."
// health   = 0xFFFFFFFF "getinfo <challenge>" -> "infoResponse\n\\...\\challenge\\<challenge>"
// status   = 0xFFFFFFFF "getstatus <challenge>" -> "statusResponse\n\\<cvars>\n<score> <ping> \"<name>\"\n..."
//            (no password; names, scores and pings only, never ids or addresses)
import { validKickReason, validSayText } from './kick-reason.mjs';
export { validKickReason, validSayText };
const OOB = Buffer.from([0xff, 0xff, 0xff, 0xff]);
const MAP_NAME = /^[A-Za-z0-9_]{1,64}$/;
const PLUGIN_NAME = /^[A-Za-z0-9_]{1,40}$/;
const fail = code => { throw Object.assign(new Error(code), { code }); };

// Controlled admin commands only. Everything else (rcon_password, exec, quit,
// killserver, kick/ban, devmap, cvar writes ...) is rejected before any I/O.
const BOT_DVARS = new Set(['bots_manage_add', 'bots_manage_fill', 'bots_manage_fill_mode', 'bots_manage_fill_kick', 'bots_manage_fill_spec', 'bots_skill', 'bots_team_amount', 'bots_team_force']);
export const RCON_COMMANDS = Object.freeze([
  Object.freeze({ name: 'status', usage: 'status', description: 'Map, players, ping, addresses' }),
  Object.freeze({ name: 'serverinfo', usage: 'serverinfo', description: 'Server info cvars' }),
  Object.freeze({ name: 'systeminfo', usage: 'systeminfo', description: 'System info cvars' }),
  Object.freeze({ name: 'map_rotate', usage: 'map_rotate', description: 'Load the next map of the rotation' }),
  Object.freeze({ name: 'map', usage: 'map <mapname>', description: 'Change map (e.g. mp_crash)' }),
  // Read-only plugin handler commands (src/plugin_handler.c PHandler_Init).
  Object.freeze({ name: 'set', usage: 'set bots_manage_add <n>', description: 'Bot Warfare only: set a bots_* setting (bots_manage_add, bots_manage_fill, bots_skill ...)' }),
  Object.freeze({ name: 'plugins', usage: 'plugins', description: 'Show loaded plugins' }),
  Object.freeze({ name: 'plugininfo', usage: 'pluginInfo <name>', description: 'Version/description of a loaded plugin' }),
]);

export function normalizeRconCommand(input) {
  if (typeof input !== 'string' || input.length > 96 || /[^\x20-\x7e]/.test(input)) fail('RCON_COMMAND_BLOCKED');
  const parts = input.trim().split(/ +/);
  const name = parts[0]?.toLowerCase();
  if (['status', 'serverinfo', 'systeminfo', 'map_rotate', 'plugins'].includes(name) && parts.length === 1) return name;
  if (name === 'plugininfo' && parts.length === 2 && PLUGIN_NAME.test(parts[1])) return `pluginInfo ${parts[1]}`;
  if (name === 'map' && parts.length === 2 && MAP_NAME.test(parts[1])) return `map ${parts[1].toLowerCase()}`;
  // Bot Warfare dvars: "set <bots_dvar> <whole number>" and nothing else (no other cvar can be written).
  if (name === 'set' && parts.length === 3 && BOT_DVARS.has(parts[1].toLowerCase()) && /^(0|[1-9][0-9]{0,2})$/.test(parts[2])) return `set ${parts[1].toLowerCase()} ${parts[2]}`;
  fail('RCON_COMMAND_BLOCKED');
}

export function checkPassword(password) {
  if (!Buffer.isBuffer(password) || password.length < 8 || password.length > 128) fail('RCON_PASSWORD_INVALID');
  for (const byte of password) if (byte < 0x21 || byte > 0x7e || byte === 0x22 || byte === 0x3b || byte === 0x5c) fail('RCON_PASSWORD_INVALID');
}

// Password stays a Buffer; the caller wipes the returned packet after sending.
export function buildRconPacket(password, command) {
  checkPassword(password);
  const normalized = normalizeRconCommand(command);
  return Buffer.concat([OOB, Buffer.from('rcon ', 'ascii'), password, Buffer.from(` ${normalized}`, 'ascii')]);
}

// Block 15b: the only kick CONTROL sends, outside the console allowlist.
// CoD4x resolves a digits-only handle as a slot and anything else as a (partial)
// player name, and knows "kick all" (src/sv_cmds.c SV_GetPlayerByHandleInternal),
// so only a numeric slot 0-63 is ever sent. Reason rule from Cmd_KickPlayer_f.
// CONTROL's own stop of a Windows core, outside the console allowlist: never from user input.
export function buildQuitPacket(password) {
  checkPassword(password);
  return Buffer.concat([OOB, Buffer.from('rcon ', 'ascii'), password, Buffer.from(' quit', 'ascii')]);
}

// Block 24d: a chat line from the phone, outside the console allowlist like the kick.
export function buildSayPacket(password, text) {
  const line = validSayText(text);
  checkPassword(password);
  return Buffer.concat([OOB, Buffer.from('rcon ', 'ascii'), password, Buffer.from(` say ${line}`, 'ascii')]);
}

export function buildKickPacket(password, slot, reason = '') {
  if (!Number.isInteger(slot) || slot < 0 || slot > 63) fail('RCON_KICK_INVALID');
  const text = validKickReason(reason);
  checkPassword(password);
  return Buffer.concat([OOB, Buffer.from('rcon ', 'ascii'), password, Buffer.from(` clientkick ${slot}${text ? ` ${text}` : ''}`, 'ascii')]);
}

export function buildInfoPacket(challenge) {
  if (!/^[A-Za-z0-9]{8,32}$/.test(challenge)) fail('RCON_CHALLENGE_INVALID');
  return Buffer.concat([OOB, Buffer.from(`getinfo ${challenge}`, 'ascii')]);
}

export function buildStatusPacket(challenge) {
  if (!/^[A-Za-z0-9]{8,32}$/.test(challenge)) fail('RCON_CHALLENGE_INVALID');
  return Buffer.concat([OOB, Buffer.from(`getstatus ${challenge}`, 'ascii')]);
}

export function parsePacket(message) {
  if (!Buffer.isBuffer(message) || message.length < 5 || !message.subarray(0, 4).equals(OOB)) return null;
  const text = message.subarray(4).toString('latin1');
  const newline = text.indexOf('\n');
  const type = newline < 0 ? text : text.slice(0, newline);
  return { type, body: newline < 0 ? '' : text.slice(newline + 1) };
}

export function classifyRconResponse(text) {
  const trimmed = text.trim();
  if (trimmed === 'Bad rcon') return 'RCON_AUTH_FAILED';
  if (trimmed.startsWith('No rconpassword set on server')) return 'RCON_PASSWORD_NOT_ACTIVE';
  return null;
}

export function parseInfoResponse(body) {
  const fields = {};
  const parts = body.replace(/\n$/, '').split('\\');
  for (let index = 1; index + 1 < parts.length; index += 2) fields[parts[index]] = parts[index + 1];
  return fields;
}

// Block 24: getstatus parser, adapted from cod4-monitor internal/query/query.go
// (Parse; Copyright (c) 2026 Florian Martinez, AGPL-3.0, commit 71aaf32).
const STATUS_PLAYER = /^(-?\d+)\s+(-?\d+)\s+"(.*)"$/;
export const stripColorCodes = value => String(value ?? '').replace(/\^[0-9]/g, '');
export function parseStatusResponse(body) {
  const lines = String(body).replace(/[\n\0]+$/, '').split('\n');
  const vars = parseInfoResponse(lines[0] || '');
  const players = [];
  for (const line of lines.slice(1)) {
    const match = STATUS_PLAYER.exec(line.trim());
    if (!match) continue; // truncated or garbage line
    const name = stripColorCodes(match[3]).trim();
    players.push({ name, ...(name !== match[3] ? { rawName: match[3] } : {}), score: Number(match[1]), ping: Number(match[2]) });
  }
  players.sort((a, b) => b.score - a.score);
  const number = value => Number.isFinite(Number(value)) && value !== '' && value !== undefined ? Number(value) : null;
  return { vars, players, hostname: stripColorCodes(vars.sv_hostname || '').trim() || null, hostnameRaw: vars.sv_hostname || null, mapname: vars.mapname || null, gametype: vars.g_gametype || null, maxClients: number(vars.sv_maxclients) };
}
