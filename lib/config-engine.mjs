import { bindAddresses } from './instance-network.mjs';
import { GAME_LOG_PATH } from './instance-config-validator.mjs';

// Managed assignment grammar, intentionally not the engine's scripting language.
const MAX_BYTES = 256 * 1024;
const NAME = /^[a-z_][a-z0-9_]*$/;
const FASTDL_URL = /^https?:\/\/[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:[0-9]{1,5})?(\/[a-zA-Z0-9._~-]+)*$/i;
const secretName = name => /password|token|secret|credential|apikey|api_key/i.test(name);
function invalid() { throw Object.assign(new Error('Invalid managed configuration syntax or duplicate setting.'), { code: 'CONFIG_PARSE_INVALID' }); }

// Core 21.2 registrations: src/sv_main.c, src/g_sv_main.c, src/sys_net.c.
// Limits below are CONTROL policy where narrower than the engine range.
const PROMOD_MODES = Object.freeze(['comp_public', 'comp_public_lan', 'comp_public_hc', 'comp_public_hc_lan', 'custom_public', 'custom_public_lan', 'strat', 'match_mr10', 'match_mr10_knife', 'knockout']);
const PROMOD_FIXED = /^(?:comp_public(?:_hc)?(?:_lan)?|custom_public(?:_lan)?|strat)$/;
const PROMOD_TAG = /^(?:mr[1-9][0-9]?|lan|hc|knife|1v1|2v2|pb|[0-9]{1,2}:[0-9]{1,2})$/;
const MOTD = /^(?![^]*["\\;])[ -~]{0,120}$/; // printable ASCII without quote, backslash, semicolon
// Like Promod: parts in any order, exactly one of "match"/"knockout", each tag at most once;
// lan/pb and 1v1/2v2 exclude each other, a score excludes knife.
export function validPromodMode(value) {
  if (PROMOD_FIXED.test(value)) return true;
  const parts = value.split('_');
  const isKind = part => part === 'match' || part === 'knockout';
  if (!parts.every(part => isKind(part) || PROMOD_TAG.test(part))) return false;
  const kinds = parts.map(part => (isKind(part) ? 'kind' : /^mr/.test(part) ? 'mr' : part.includes(':') ? 'score' : /^[12]v/.test(part) ? 'versus' : part));
  return kinds.includes('kind') && new Set(kinds).size === kinds.length
    && !(kinds.includes('lan') && kinds.includes('pb')) && !(kinds.includes('score') && kinds.includes('knife'));
}
const definition = (section, type, options = {}) => Object.freeze({ section, type, restartRequired: true, ...options });
export const CONFIG_SCHEMA = Object.freeze({
  sv_hostname: definition('identity', 'text', { maxBytes: 128 }),
  sv_maxclients: definition('identity', 'integer', { min: 1, max: 64 }),
  net_port: definition('network', 'integer', { min: 1024, max: 65535, managed: true }),
  // Must equal the instance binding (127.0.0.1 or, if explicitly public, 0.0.0.0).
  net_ip: definition('network', 'text', { managed: true, instanceBound: true }),
  dedicated: definition('network', 'integer', { min: 2, max: 2, managed: true }),
  g_gametype: definition('gameplay', 'enum', { values: Object.freeze(['war', 'dm', 'sd', 'sab', 'dom', 'koth']) }),
  g_inactivity: definition('gameplay', 'integer', { min: 0, max: 2147483647 }),
  sv_pure: definition('security', 'integer', { min: 0, max: 1 }),
  // FastDL: clients fetch .iwd/.ff files over HTTP from sv_wwwBaseURL (an external web server).
  sv_allowdownload: definition('network', 'integer', { min: 0, max: 1 }),
  sv_wwwdownload: definition('network', 'integer', { min: 0, max: 1 }),
  sv_wwwbaseurl: definition('network', 'url', { maxBytes: 256 }),
  sv_wwwdldisconnected: definition('network', 'integer', { min: 0, max: 1 }),
  g_log: definition('b3', 'log-path'),
  g_logsync: definition('b3', 'integer', { min: 0, max: 1 }),
  g_logtimestampinseconds: definition('b3', 'integer', { min: 0, max: 1 }),
  logfile: definition('security', 'integer', { min: 0, max: 2 }),
  sv_maprotation: definition('maps', 'rotation', { maxBytes: 2048 }),
  // Bot Warfare (mods/mp_bots) dvars; plain integers only.
  bots_manage_add: definition('gameplay', 'integer', { min: 0, max: 64 }),
  bots_manage_fill: definition('gameplay', 'integer', { min: 0, max: 64 }),
  bots_manage_fill_mode: definition('gameplay', 'integer', { min: 0, max: 4 }),
  bots_manage_fill_kick: definition('gameplay', 'integer', { min: 0, max: 1 }),
  bots_manage_fill_spec: definition('gameplay', 'integer', { min: 0, max: 1 }),
  bots_skill: definition('gameplay', 'integer', { min: 0, max: 9 }),
  bots_team_amount: definition('gameplay', 'integer', { min: 0, max: 64 }),
  bots_team_force: definition('gameplay', 'integer', { min: 0, max: 1 }),
  // Promod (README "PROMOD MODES", Promod LIVE 2.20): a fixed mode, or match/knockout plus tags. Other Promod builds may differ.
  promod_mode: definition('gameplay', 'promod-mode', { maxBytes: 64, suggestions: PROMOD_MODES }),
  // Promod MOTD; no quotes, semicolons or backslashes so the value stays one config token.
  scr_motd: definition('gameplay', 'motd', { maxBytes: 120 }),
});

// All roadmap Block 6 areas. Areas without schema settings are explicitly
// delegated (secrets live in the credential vault) or not yet managed; their
// CVARs stay rejected by validateConfigModel until the owning block lands.
const section = (id, label, managedBy, roadmapBlock = 6) => Object.freeze({ id, label, managedBy, roadmapBlock });
export const CONFIG_SECTIONS = Object.freeze([
  section('identity', 'Server Identity', 'schema'),
  section('network', 'Network', 'schema'),
  section('gameplay', 'Gameplay', 'schema'),
  section('rcon', 'RCON', 'credential-vault', 7),
  section('master', 'Master Server', 'credential-vault', 8),
  section('maps', 'Maps', 'schema'),
  section('mods', 'Mods', 'planned', 10),
  section('plugins', 'Plugins', 'planned', 10),
  section('security', 'Security', 'schema'),
  section('b3', 'B3', 'schema', 11),
]);

export function validateConfigModel(entries, instance) {
  writeConfigAssignments(entries);
  const fail = () => { throw Object.assign(new Error('Unknown, protected or invalid configuration setting.'), { code: 'CONFIG_SCHEMA_INVALID' }); };
  for (const { name, value } of entries) {
    const schema = Object.hasOwn(CONFIG_SCHEMA, name) ? CONFIG_SCHEMA[name] : null;
    // Credentials are intentionally not accepted in plain configuration edits.
    // RCON/master storage is integrated through its later dedicated workflow.
    if (!schema || secretName(name)) fail();
    if (schema.maxBytes && Buffer.byteLength(value, 'utf8') > schema.maxBytes) fail();
    if (schema.fixed !== undefined && value !== schema.fixed) fail();
    if (schema.type === 'integer' && (!/^(0|[1-9][0-9]*)$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < schema.min || Number(value) > schema.max)) fail();
    if (name === 'net_port' && (!Number.isInteger(instance?.port) || value !== String(instance.port))) fail();
    if (schema.instanceBound && value !== bindAddresses(instance?.network).ipv4) fail();
    if (schema.type === 'enum' && !schema.values.includes(value)) fail();
    // Empty clears it. Only plain http(s) host[:port]/path; no query or userinfo, no trailing slash (the engine appends "/").
    if (schema.type === 'url' && value && !FASTDL_URL.test(value)) fail();
    if (schema.type === 'promod-mode' && !validPromodMode(value)) fail();
    if (schema.type === 'motd' && !MOTD.test(value)) fail();
    if (schema.type === 'log-path' && !GAME_LOG_PATH.test(value)) fail();
    if (schema.type === 'rotation') {
      // Only direct map/gametype pairs; never engine command text.
      const words = value.trim() ? value.trim().split(/\s+/) : [];
      if (words.length % 2) fail();
      for (let index = 0; index < words.length; index += 2) {
        if (words[index] === 'map') { if (!/^mp_[a-z0-9_]{1,64}$/.test(words[index + 1])) fail(); }
        else if (words[index] === 'gametype') { if (!CONFIG_SCHEMA.g_gametype.values.includes(words[index + 1])) fail(); }
        else fail();
      }
    }
  }
  return { valid: true, settings: entries.length };
}

export function parseConfigAssignments(text) {
  if (typeof text !== 'string') throw Object.assign(new Error('Invalid managed configuration syntax or duplicate setting.'), { code: 'CONFIG_PARSE_INVALID' });
  if (!text.trim() || Buffer.byteLength(text, 'utf8') > MAX_BYTES || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\ud800-\udfff]/u.test(text)) invalid();
  const entries = [], names = new Set();
  let current = '', quoted = false, comment = false;
  function finish() {
    if (quoted) invalid();
    const command = current.trim(); current = '';
    if (!command) return;
    if (Buffer.byteLength(command, 'utf8') > 4096) invalid();
    const match = /^(set|seta|sets)\s+([a-z_][a-z0-9_]*)\s+("[^"\r\n]*"|[^\s"]+)\s*$/i.exec(command);
    if (!match) invalid();
    const name = match[2].toLowerCase();
    if (names.has(name)) invalid();
    names.add(name);
    entries.push({ command: match[1].toLowerCase(), name, value: match[3].startsWith('"') ? match[3].slice(1, -1) : match[3] });
  }
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (char === '\n' || char === '\r') { finish(); comment = false; continue; }
    if (comment) continue;
    if (!quoted && char === '/' && text[index + 1] === '/') { comment = true; index++; continue; }
    if (!quoted && char === '/' && text[index + 1] === '*') invalid();
    if (char === '"') quoted = !quoted;
    if (!quoted && char === ';') { finish(); continue; }
    current += char;
  }
  finish();
  if (!entries.length) invalid();
  return entries;
}

export function writeConfigAssignments(entries) {
  if (!Array.isArray(entries) || !entries.length) invalid();
  const text = entries.map(entry => {
    if (!entry || !['set', 'seta', 'sets'].includes(entry.command) || typeof entry.name !== 'string' || !NAME.test(entry.name) || typeof entry.value !== 'string' || /["\r\n]/.test(entry.value)) invalid();
    return `${entry.command} ${entry.name} "${entry.value}"`;
  }).join('\n') + '\n';
  parseConfigAssignments(text); // Also enforce duplicates, bytes and command limits.
  return text;
}

export function diffConfigAssignments(before, after) {
  // Validate supplied models independently of the parser call site.
  writeConfigAssignments(before); writeConfigAssignments(after);
  const previous = new Map(before.map(entry => [entry.name, entry]));
  const next = new Map(after.map(entry => [entry.name, entry]));
  const changes = [];
  for (const name of [...new Set([...previous.keys(), ...next.keys()])].sort()) {
    const a = previous.get(name), b = next.get(name);
    if (a && b && a.value === b.value && a.command === b.command) continue;
    const protect = entry => !entry ? null : secretName(name) ? '[REDACTED]' : entry.value;
    changes.push({ name, change: !a ? 'added' : !b ? 'removed' : 'modified', before: protect(a), after: protect(b), beforeCommand: a?.command || null, afterCommand: b?.command || null });
  }
  return changes;
}
