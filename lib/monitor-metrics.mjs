import crypto from 'node:crypto';

// Prometheus text exposition (format 0.0.4) of the live monitoring overview.
// Off unless COD4X_METRICS_TOKEN is set (at least 32 characters); scrapers send it as a Bearer token.
const escape = value => String(value).replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/"/g, '\\"');
const labels = object => `{${Object.entries(object).map(([key, value]) => `${key}="${escape(value)}"`).join(',')}}`;
const number = value => (Number.isFinite(value) ? String(value) : null);

export function metricsTokenValid(configured, header) {
  if (typeof configured !== 'string' || configured.length < 32) return false;
  const given = String(header || '').startsWith('Bearer ') ? String(header).slice(7).trim() : '';
  const a = crypto.createHash('sha256').update(given).digest(), b = crypto.createHash('sha256').update(configured).digest();
  return crypto.timingSafeEqual(a, b);
}

export function renderMetrics(overview) {
  const out = [];
  const family = (name, help, samples) => {
    const lines = samples.filter(([, value]) => number(value) !== null);
    if (!lines.length) return;
    out.push(`# HELP ${name} ${help}`, `# TYPE ${name} gauge`, ...lines.map(([label, value]) => `${name}${label ? labels(label) : ''} ${value}`));
  };
  const instances = overview?.instances || [];
  const per = pick => instances.map(item => [{ instance: item.id, name: item.name }, pick(item)]);
  family('cod4x_server_up', '1 if the server answered the last poll.', per(item => (item.up ? 1 : 0)));
  family('cod4x_server_players', 'Players on the server at the last poll.', per(item => (item.up ? (item.players || []).length : null)));
  family('cod4x_server_max_clients', 'Client slots of the server.', per(item => item.maxClients));
  family('cod4x_server_latency_ms', 'Query round trip of the last poll in milliseconds.', per(item => item.latencyMs));
  const host = overview?.host;
  family('cod4x_host_cpu_percent', 'Host CPU busy share in percent.', [[null, host?.cpuPercent]]);
  family('cod4x_host_memory_used_percent', 'Host memory in use in percent.', [[null, host?.memory?.usedPercent]]);
  family('cod4x_host_disk_free_bytes', 'Free bytes of the volume holding an instance home.', (host?.disks || []).map(disk => [{ path: disk.path }, disk.freeBytes]));
  return `${out.join('\n')}\n`;
}
