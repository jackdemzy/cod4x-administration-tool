import crypto from 'node:crypto';
import net from 'node:net';
import os from 'node:os';

// Security audit 4.18.26 (A5-1, A5-2): which browser pages may talk to the admin API on
// 127.0.0.1:8787. Requests without an Origin header come from scripts, tests and
// Electron's main process and are judged by the bearer token as before. A browser page
// is allowed only when it is one of ours:
//  - the desktop renderer (file://, so Origin "null") together with the per-launch
//    secret header Electron's main process adds; a sandboxed iframe of a foreign page
//    also sends Origin "null" but cannot know the secret,
//  - the Vite dev server,
//  - pages the backend serves itself (its own origin).
// Everything else, including a DNS-rebound page, is refused before any route runs.

export const DESKTOP_CLIENT_HEADER = 'x-cod4x-desktop';
export const DEV_ORIGINS = Object.freeze(['http://localhost:5173', 'http://127.0.0.1:5173']);

const TOKEN = /^[0-9a-f]{64}$/;

export function validDesktopToken(value) {
  return typeof value === 'string' && TOKEN.test(value);
}

// True when a request header carries this launch's desktop secret (timing-safe).
export function desktopSecretMatches(header, token) { return sameSecret(String(header || ''), token); }

function sameSecret(a, b) {
  if (!validDesktopToken(a) || !validDesktopToken(b)) return false;
  return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

// Returns { allowed, allowOrigin }: allowOrigin is the value for
// Access-Control-Allow-Origin, or null when no CORS grant is given.
export function localOriginDecision({ origin, desktopHeader, desktopToken, ownOrigins = [], preflight = false }) {
  if (origin === undefined || origin === null || origin === '') return { allowed: true, allowOrigin: null };
  const value = String(origin);
  if (DEV_ORIGINS.includes(value) || ownOrigins.includes(value)) return { allowed: true, allowOrigin: value };
  if (value === 'null') {
    // A CORS preflight never carries the secret; the actual request is checked below.
    if (preflight) return { allowed: validDesktopToken(desktopToken), allowOrigin: validDesktopToken(desktopToken) ? 'null' : null };
    const allowed = sameSecret(String(desktopHeader || ''), desktopToken);
    return { allowed, allowOrigin: allowed ? 'null' : null };
  }
  return { allowed: false, allowOrigin: null };
}

// Native security check 2026-12-07 (low finding 2) and Codex review of #117: who may create the first
// administrator. The desktop app: only its window (per-launch secret). Else, with COD4X_SETUP_TOKEN set
// (a backend behind a reverse proxy or in a container): only a client that sends that token. Else only a
// direct loopback client: a loopback peer that names a loopback host and carries no forwarding header,
// because a reverse proxy on the same machine makes every remote request look like a loopback peer.
export const SETUP_TOKEN_HEADER = 'x-cod4x-setup-token';
// Every X-Forwarded-* and X-Original-* header and the usual client-address headers of proxies and CDNs
// (Codex review of #117: a fixed list missed X-Forwarded-Port).
const FORWARDING_HEADERS = new Set(['forwarded', 'via', 'x-real-ip', 'x-client-ip', 'x-cluster-client-ip', 'client-ip', 'true-client-ip', 'cf-connecting-ip', 'fastly-client-ip', 'x-proxyuser-ip']);
const forwardingHeader = name => FORWARDING_HEADERS.has(name) || /^x-(?:forwarded|original)-/.test(name);
const loopbackHost = host => {
  const name = String(host || '').trim().toLowerCase().replace(/^\[(.*)\](?::\d+)?$/, '$1').replace(/^([^:]*):\d+$/, '$1');
  // Every octet is checked (Codex review of #117: 127.999.999.999 is no address).
  return name === 'localhost' || name === '::1' || (net.isIPv4(name) && name.startsWith('127.'));
};
const sameText = (a, b) => crypto.timingSafeEqual(crypto.createHash('sha256').update(String(a)).digest(), crypto.createHash('sha256').update(String(b)).digest());
export function firstRunRefusal({ desktopToken, setupToken, headers = {}, peer }) {
  if (desktopToken) return desktopSecretMatches(headers[DESKTOP_CLIENT_HEADER], desktopToken) ? null : 'INIT_DESKTOP_REQUIRED';
  if (setupToken) {
    const sent = headers[SETUP_TOKEN_HEADER];
    return String(setupToken).length >= 16 && typeof sent === 'string' && sameText(sent, setupToken) ? null : 'INIT_SETUP_TOKEN_REQUIRED';
  }
  if (peer !== 'loopback' || !loopbackHost(headers.host)) return 'INIT_LOCAL_ONLY';
  return Object.keys(headers).some(name => forwardingHeader(name.toLowerCase())) ? 'INIT_LOCAL_ONLY' : null;
}

// Security/debug check 2026-12-08 (N-9): DNS rebinding. True for a direct loopback request (no forwarding
// header) whose Host is a DNS name other than localhost and not explicitly allowed. The machine's own name
// (Debian maps it to 127.0.1.1) and *.localhost are allowed as well (review of #120).
export function rebindingHostRefused({ host, peer, headers = {}, allowedHosts = new Set(), hostname = os.hostname() }) {
  if (peer !== 'loopback') return false;
  if (Object.keys(headers).some(name => forwardingHeader(String(name).toLowerCase()))) return false;
  const name = String(host || '').trim().toLowerCase().replace(/^\[(.*)\](?::\d+)?$/, '$1').replace(/^([^:]*):\d+$/, '$1').replace(/\.$/, '');
  if (!name || name === 'localhost' || name.endsWith('.localhost') || net.isIP(name)) return false;
  const own = String(hostname || '').trim().toLowerCase().replace(/\.$/, '');
  if (own && (name === own || name === own.split('.')[0])) return false;
  return !allowedHosts.has(name);
}
