import net from 'node:net';
import { IW4M_CONSTANTS } from './iw4m-release.mjs';

// Block 25: per-instance IW4MAdmin settings kept in the instance registry (no secrets here;
// the IW4MAdmin account lives in the vault as kind `iw4m`).
export const IW4M_SETTINGS_DEFAULTS = Object.freeze({ enabled: false, port: IW4M_CONSTANTS.defaultWebfrontPort, whitelist: Object.freeze([]) });
export const IW4M_WHITELIST_MAX = 32;
const fail = () => { throw Object.assign(new Error('IW4M_SETTINGS_INVALID'), { code: 'IW4M_SETTINGS_INVALID' }); };

// An address or a CIDR range such as 192.168.1.0/24 (IW4MAdmin wiki, Webfront: ConnectionWhitelist).
function validWhitelistEntry(entry) {
  if (entry.length > 49) return false;
  const [address, prefix, extra] = entry.split('/');
  const family = net.isIP(address);
  if (!family || extra !== undefined) return false;
  return prefix === undefined || (/^\d{1,3}$/.test(prefix) && Number(prefix) <= (family === 4 ? 32 : 128));
}
export function normalizeIw4mSettings(input) {
  if (input === undefined || input === null) return { enabled: false, port: IW4M_SETTINGS_DEFAULTS.port, whitelist: [] };
  if (typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !['enabled', 'port', 'whitelist'].includes(key))) fail();
  const enabled = input.enabled === undefined ? false : input.enabled;
  if (typeof enabled !== 'boolean') fail();
  const port = input.port === undefined ? IW4M_SETTINGS_DEFAULTS.port : input.port;
  if (!Number.isInteger(port) || port < 1024 || port > 65535) fail();
  const list = input.whitelist === undefined ? [] : input.whitelist;
  if (!Array.isArray(list) || list.length > IW4M_WHITELIST_MAX) fail();
  const whitelist = [];
  for (const entry of list) {
    if (typeof entry !== 'string' || !validWhitelistEntry(entry)) fail();
    if (!whitelist.includes(entry)) whitelist.push(entry);
  }
  return { enabled, port, whitelist };
}

// The tag CONTROL installed for this instance (null = not installed).
export function normalizeIw4mInstalledTag(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' || !/^[0-9A-Za-z][0-9A-Za-z.-]{0,63}$/.test(value)) fail();
  return value;
}
