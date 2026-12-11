import { maskIp, maskGuid, maskPlayerData } from './b3-admin.mjs';

// Block 25: client for IW4MAdmin's webfront API (wiki page "API", spike docs/IW4MADMIN-SPIKE.md). Fixed
// operations with a parameter schema, requests only to 127.0.0.1:<port>, a cookie login with the machine
// account from the vault, one re-login on 401, and CONTROL's own normalized shapes (unknown fields dropped).
const fail = code => { throw Object.assign(new Error(code), { code }); };
const PRINTABLE = /^[\x20-\x7e -\uffff]+$/;
const page = { offset: { min: 0, max: 1_000_000, default: 0 }, limit: { min: 1, max: 100, default: 50 } };
export const IW4M_API_OPERATIONS = Object.freeze({
  servers: {},
  players: { search: { text: [1, 32] }, ...page },
  player: { clientId: { min: 1, max: 2 ** 31 - 1 } },
  privileged: {},
  bans: { ...page },
  penalties: { ...page },
  unban: { clientId: { min: 1, max: 2 ** 31 - 1 }, reason: { text: [1, 255] } },
});

export function validateIw4mQuery(name, params = {}) {
  const schema = Object.hasOwn(IW4M_API_OPERATIONS, name) ? IW4M_API_OPERATIONS[name] : fail('IW4M_INPUT_INVALID');
  if (!params || typeof params !== 'object' || Array.isArray(params) || Object.keys(params).some(key => !Object.hasOwn(schema, key))) fail('IW4M_INPUT_INVALID');
  const result = {};
  for (const [key, rule] of Object.entries(schema)) {
    const value = params[key] ?? rule.default;
    if (rule.text) {
      if (typeof value !== 'string' || value.length < rule.text[0] || value.length > rule.text[1] || !PRINTABLE.test(value)) fail('IW4M_INPUT_INVALID');
    } else if (!Number.isInteger(value) || value < rule.min || value > rule.max) fail('IW4M_INPUT_INVALID');
    result[key] = value;
  }
  return result;
}

// networkId is a signed 64-bit integer, often beyond Number.MAX_SAFE_INTEGER: kept as the exact decimal text.
const BIG_ID = new Set(['networkId', 'offenderNetworkId', 'punisherNetworkId']);
export function parseIw4mJson(text) {
  return JSON.parse(text, (key, value, context) => BIG_ID.has(key) && typeof value === 'number' ? (context?.source ?? String(value)) : value);
}

const text = value => typeof value === 'string' ? value : null;
const id = value => value === null || value === undefined || value === 0 || value === '0' ? null : String(value);
const player = (raw, level = null) => ({
  clientId: raw.clientId ?? null,
  name: text(raw.name ?? raw.currentClientName ?? raw.clientName),
  level: text(raw.level ?? raw.clientLevel) ?? level,
  guid: id(raw.networkId),
  ip: text(raw.ipAddress ?? raw.currentClientIp) || null,
  lastSeen: text(raw.lastConnection),
  online: typeof raw.online === 'boolean' ? raw.online : null,
});
const penalty = raw => ({
  penaltyId: raw.id ?? null, clientId: raw.offenderId ?? null, clientName: text(raw.offenderName), type: text(raw.penaltyTypeText),
  reason: text(raw.offense), issuedAt: text(raw.timePunished), expiresAt: text(raw.expires), active: raw.expired === false,
});
const list = value => Array.isArray(value) ? value : Array.isArray(value?.results) ? value.results : fail('IW4M_API_FAILED');
const NORMALIZE = {
  servers: body => list(body).map(raw => ({ id: raw.id ?? null, hostname: text(raw.name), map: text(raw.map), players: raw.clientCount ?? null, maxPlayers: raw.maxClients ?? null })),
  players: body => list(body).map(raw => player(raw)),
  player: body => player(body && typeof body === 'object' ? body : fail('IW4M_API_FAILED')),
  privileged: body => Object.entries(body && typeof body === 'object' && !Array.isArray(body) ? body : fail('IW4M_API_FAILED')).flatMap(([level, entries]) => list(entries).map(raw => player(raw, level))),
  bans: body => list(body).map(penalty),
  penalties: body => list(body).map(penalty),
  unban: () => ({ unbanned: true }),
};

// full false (no config.manage): IPs, GUIDs and player data in free text are masked.
export function maskIw4mResult(name, result, full) {
  if (full) return result;
  const one = entry => ({
    ...entry,
    ...('ip' in entry ? { ip: entry.ip ? maskIp(entry.ip) : null } : {}),
    ...('guid' in entry ? { guid: entry.guid ? maskGuid(entry.guid) : null } : {}),
    ...('reason' in entry ? { reason: maskPlayerData(entry.reason) } : {}),
  });
  return Array.isArray(result) ? result.map(one) : result && typeof result === 'object' ? one(result) : result;
}

export class Iw4mApiClient {
  #cookie = null;
  constructor({ port, account, fetchImpl = fetch, timeoutMs = 10_000, maxBytes = 1024 ** 2 }) {
    if (!Number.isInteger(port) || port < 1 || port > 65535) fail('IW4M_SETTINGS_INVALID');
    Object.assign(this, { base: `http://127.0.0.1:${port}`, account, fetchImpl, timeoutMs, maxBytes });
  }
  async #request(method, path, body) {
    let response;
    try {
      response = await this.fetchImpl(`${this.base}${path}`, {
        method, redirect: 'manual', signal: AbortSignal.timeout(this.timeoutMs),
        headers: { accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}), ...(this.#cookie ? { cookie: this.#cookie } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    } catch { fail('IW4M_NOT_RUNNING'); }
    // Bounded read; nothing of the body ever goes into an error.
    const reader = response.body?.getReader();
    const chunks = [];
    let size = 0;
    for (;;) {
      const { done, value } = reader ? await reader.read() : { done: true };
      if (done) break;
      size += value.length;
      if (size > this.maxBytes) { await reader.cancel().catch(() => {}); fail('IW4M_API_FAILED'); }
      chunks.push(value);
    }
    return { status: response.status, headers: response.headers, text: Buffer.concat(chunks).toString('utf8') };
  }
  async #login() {
    const account = await this.account();
    if (!account?.clientId || !account.password) fail('IW4M_ACCOUNT_MISSING');
    this.#cookie = null;
    const response = await this.#request('POST', `/api/client/${account.clientId}/login`, { password: account.password });
    const cookie = (response.headers.getSetCookie?.() || []).map(value => value.split(';')[0]).find(value => value.startsWith('.AspNetCore.Cookies='));
    if (response.status !== 200 || !cookie) fail('IW4M_LOGIN_FAILED');
    this.#cookie = cookie;
  }
  async #call(method, path, body) {
    if (!this.#cookie) await this.#login();
    let response = await this.#request(method, path, body);
    if (response.status === 401) { await this.#login(); response = await this.#request(method, path, body); }
    if (response.status === 401) { this.#cookie = null; fail('IW4M_LOGIN_FAILED'); }
    if (response.status === 403) fail('IW4M_PERMISSION_DENIED');
    if (response.status !== 200 || !/^application\/json\b/i.test(response.headers.get('content-type') || '')) fail('IW4M_API_FAILED');
    try { return parseIw4mJson(response.text); } catch { fail('IW4M_API_FAILED'); }
  }
  async query(name, params = {}) {
    const input = validateIw4mQuery(name, params);
    const paging = `offset=${input.offset}&count=${input.limit}`;
    const routes = {
      servers: () => ['GET', '/api/server'],
      players: () => ['GET', `/api/client/search?clientName=${encodeURIComponent(input.search)}&${paging}`],
      player: () => ['GET', `/api/client/${input.clientId}`],
      privileged: () => ['GET', '/api/client/privileged'],
      // /api/admin/bans lists nothing without a client filter (spike); the penalty list does.
      bans: () => ['GET', `/api/penalty?showOnly=Ban&${paging}`],
      penalties: () => ['GET', `/api/penalty?${paging}`],
      unban: () => ['POST', `/api/penalty/unban/${input.clientId}`, { reason: input.reason }],
    };
    return NORMALIZE[name](await this.#call(...routes[name]()));
  }
}
