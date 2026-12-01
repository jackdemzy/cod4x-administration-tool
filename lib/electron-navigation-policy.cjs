'use strict';
const { fileURLToPath } = require('url');
const path = require('path');

// Security audit 4.18.26 (A6-1): what an Electron window of COD4X CONTROL may show, open and
// send. Pure functions so the rules are tested without Electron.

// True only for the app's own file:// page (any #fragment or ?query of it).
function isAppPage(url, appIndexPath) {
  if (typeof url !== 'string' || !url.startsWith('file:')) return false;
  try {
    const parsed = new URL(url);
    parsed.hash = ''; parsed.search = '';
    return path.resolve(fileURLToPath(parsed.href)) === path.resolve(appIndexPath);
  } catch { return false; }
}

// Links leave the app only as https, and only to the system browser.
function externalUrlAllowed(url) {
  try { return new URL(String(url)).protocol === 'https:'; } catch { return false; }
}

// The per-launch desktop header only for requests of the main window's top frame showing the
// app page; never for another window, a child frame or a page the window navigated to.
function desktopHeaderAllowed(details, mainWebContentsId, appIndexPath) {
  if (!details || typeof details.webContentsId !== 'number' || details.webContentsId !== mainWebContentsId) return false;
  const frame = details.frame;
  if (!frame) return false;
  return !frame.parent && isAppPage(frame.url, appIndexPath);
}

// Security audit 4.18.26 (A6-3): Electron grants web permissions unless a handler says no.
// The app needs only clipboard writes (copy buttons), and only on its own page in the
// main window; every other permission and every other page is refused.
const ALLOWED_PERMISSIONS = Object.freeze(['clipboard-sanitized-write']);
function permissionAllowed({ permission, webContentsId, url }, mainWebContentsId, appIndexPath) {
  return ALLOWED_PERMISSIONS.includes(permission) && typeof webContentsId === 'number' && webContentsId === mainWebContentsId && isAppPage(url, appIndexPath);
}

// Security audit 4.18.26 (A6-4): on Linux without a keyring safeStorage falls back to a
// fixed key ('basic_text'); a login is then not remembered at all.
function rememberedLoginBackendAllowed(platform, backend) {
  return platform !== 'linux' || (typeof backend === 'string' && backend !== 'basic_text' && backend !== 'unknown');
}

// Block 24 phase F: every IPC channel has a fixed argument schema, checked in electron-main's
// handle() before the listener runs. A channel without a schema is refused. Limits follow the
// backend: usernames 3-32 characters, passwords at most 256 (with room for what a user types).
const text = max => ({ type: 'string', max });
const IPC_SCHEMAS = Object.freeze({
  'select-runtime-folder': [],
  'select-runtime-executable': [],
  'get-remembered-login': [],
  'save-remembered-login': [{ type: 'object', keys: { username: text(64), password: text(512) } }],
  'clear-remembered-login': [],
});
function valueAllowed(schema, value) {
  if (schema.type === 'string') return typeof value === 'string' && value.length <= schema.max;
  if (schema.type !== 'object' || value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return false;
  const keys = Object.keys(value), wanted = Object.keys(schema.keys);
  return keys.length === wanted.length && Object.getOwnPropertySymbols(value).length === 0 && wanted.every(key => Object.hasOwn(value, key) && valueAllowed(schema.keys[key], value[key]));
}
function ipcArgsAllowed(channel, args) {
  if (typeof channel !== 'string' || !Object.hasOwn(IPC_SCHEMAS, channel) || !Array.isArray(args)) return false;
  const schema = IPC_SCHEMAS[channel];
  return args.length === schema.length && schema.every((entry, index) => valueAllowed(entry, args[index]));
}

module.exports = { isAppPage, externalUrlAllowed, desktopHeaderAllowed, permissionAllowed, rememberedLoginBackendAllowed, IPC_SCHEMAS, ipcArgsAllowed };
