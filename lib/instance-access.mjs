// Rights per server: a user may carry a list of server ids (`instances`). Missing/null = all servers,
// an array = only these ones (an EMPTY array means none, never "all"). Admins always see everything.
const ID = /^[A-Za-z0-9_.-]{1,64}$/;
const SAFE_WRITE = /^\/(?:auth|sessions)\//i; // all path checks are case-insensitive: Express routes ignore case
// Data that spans all servers (player history, bans with scope all servers): not for a restricted user.
const ALL_SERVERS = /^\/(?:players|bans)(?:\/|$)/i;
const LISTS = [[/^\/instances\/?$/i, ''], [/^\/remote-instances\/?$/i, 'rmt_'], [/^\/monitor\/overview\/?$/i, '']];

// null = unrestricted; otherwise the allowed ids. Invalid stored data stays restricted (fail closed).
export function allowedInstances(user) {
  if (!user) return [];
  if (user.role === 'admin' || user.instances === undefined || user.instances === null) return null;
  return Array.isArray(user.instances) ? user.instances : [];
}

// Input from the API: null (all) or an array of valid ids; anything else is rejected with `undefined`.
export function parseInstances(value) {
  if (value === null) return null;
  if (!Array.isArray(value) || value.length > 100 || !value.every(id => typeof id === 'string' && ID.test(id))) return undefined;
  return [...new Set(value)];
}
// Stored data: keep an array as an array (fail closed), drop entries that are not ids.
export const storedInstances = value => Array.isArray(value) ? [...new Set(value.filter(id => typeof id === 'string' && ID.test(id)))].slice(0, 100) : null;

// Express middleware (mount before the routes). `session(req)` -> {username}|null, `user(username)` -> account.
// `globalWrites: false` also lets restricted users change things that belong to no server (admin API only).
export function createInstanceScope({ session, user, onDeny, globalWrites = true }) {
  return (req, res, next) => {
    const current = session(req);
    if (!current) return next(); // the route's own login check answers
    const allowed = allowedInstances(user(current.username));
    if (allowed === null) return next();
    const path = req.path;
    const match = /^\/(?:monitor\/)?instances\/([^/]+)/i.exec(path) || /^\/(remote)-instances\/([^/]+)/i.exec(path);
    if (match) {
      let id = match[2] === undefined ? match[1] : `rmt_${match[2]}`;
      try { id = decodeURIComponent(id); } catch { /* stays raw, will not match */ }
      return allowed.includes(id) ? next() : onDeny(req, res, id);
    }
    const list = ['GET', 'HEAD'].includes(req.method) ? LISTS.find(([re]) => re.test(path)) : null;
    if (list) {
      const json = res.json.bind(res);
      const keep = rows => rows.filter(item => allowed.includes(`${list[1]}${item?.id}`));
      // the monitor overview nests its servers under `monitor`
      res.json = body => json(!body ? body : Array.isArray(body.instances) ? { ...body, instances: keep(body.instances) } : Array.isArray(body.monitor?.instances) ? { ...body, monitor: { ...body.monitor, instances: keep(body.monitor.instances) } } : body);
      return next();
    }
    if (ALL_SERVERS.test(path)) return onDeny(req, res, null);
    if (globalWrites && !['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !SAFE_WRITE.test(path)) return onDeny(req, res, null);
    next();
  };
}
