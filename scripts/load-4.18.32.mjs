#!/usr/bin/env node
// Block 24 phase E: load and leak gate for the monitoring.
//   node --expose-gc scripts/load-4.18.32.mjs [--servers 25] [--players 64] [--minutes 10] [--no-backend]
// Exit 1 when a limit is broken. See scripts/load-lib.mjs for what runs.
import { e2eBackend } from '../test/support/e2e-backend.mjs';
import { handlesGrow, loadRun } from './load-lib.mjs';
import { FORGET_AFTER_TICKS } from '../lib/monitor-alerts.mjs';

// Limits. Measured 2026-12-01 on Linux (cloud container, Node 22, 25 servers x 64 players,
// 10 min, one poll = 15 min of monitoring time, slope fitted from the minute the window is full):
// 5.02 MiB/h = 41 bytes per server poll, the heap levelling off (10.1 -> 10.6 -> 10.7 MiB).
// Earlier runs at 5 min per poll: 4.67 and 4.45 MiB/h. Limit = highest x 2 (about 80 bytes per
// server poll); a smaller leak needs the long native run.
export const MAX_HEAP_SLOPE_BYTES_PER_HOUR = 10 * 2 ** 20;
export const MAX_P95_MS = 500;

const args = process.argv.slice(2);
const option = (name, fallback) => { const index = args.indexOf(`--${name}`); return index >= 0 ? Number(args[index + 1]) : fallback; };
const servers = Math.min(100, Math.max(1, option('servers', 25)));
const players = option('players', 64);
const minutes = option('minutes', 10);

const cleanups = [];
let backend = null;
if (!args.includes('--no-backend')) {
  const handle = await e2eBackend({ after: fn => cleanups.push(fn) });
  backend = { request: handle.request, routes: ['/api/auth/status', '/api/monitor/overview', '/api/instances'] };
}
let failed = false;
try {
  const result = await loadRun({ servers, players, minutes, sampleMs: 30e3, backend, log: line => console.log(line) });
  const mib = bytes => (bytes / 2 ** 20).toFixed(2);
  const check = (ok, text) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${text}`); if (!ok) failed = true; };
  console.log(`${servers} servers x ${players} players, ${minutes} min, ${result.rounds} polls (${result.simulatedHours.toFixed(1)} h monitoring time), ${result.replaced} instances replaced, ${result.alerts} alerts`);
  check(result.slope !== null, `live window filled after ${result.saturatedAt === null ? '-' : Math.round(result.saturatedAt / 1000)} s (run longer if not)`);
  if (result.slope !== null) check(result.slope <= MAX_HEAP_SLOPE_BYTES_PER_HOUR, `heap slope after the window filled: ${mib(result.slope)} MiB/h = ${result.bytesPerServerPoll.toFixed(1)} bytes per server poll (limit ${mib(MAX_HEAP_SLOPE_BYTES_PER_HOUR)} MiB/h)`);
  check(!handlesGrow(result.handles), `open handles ${result.handles.join(',')}`);
  check(result.store.samples <= result.storeLimit, `live window ${result.store.samples} samples, ${result.store.ids} ids, ${result.store.events} events (limit ${result.storeLimit} samples, 2000 events)`);
  check(result.store.ids <= result.idsLimit, `live window holds ${result.store.ids} ids (limit ${result.idsLimit}: live ones plus those replaced within 30 h, before the prune)`);
  check(result.store.events <= 2000, 'event list within its cap');
  check(result.alertsTracked <= servers + 1, `alert state held for ${result.alertsTracked} instances (live ${servers}; a replaced one is dropped after ${FORGET_AFTER_TICKS} polls)`);
  check(result.tick.p95 < MAX_P95_MS, `poll of all servers p50 ${result.tick.p50.toFixed(1)} ms, p95 ${result.tick.p95.toFixed(1)} ms`);
  if (result.http) check(result.http.p95 < MAX_P95_MS, `HTTP (${backend.routes.join(', ')}) p50 ${result.http.p50.toFixed(1)} ms, p95 ${result.http.p95.toFixed(1)} ms`);
} finally {
  for (const fn of cleanups.reverse()) await fn();
}
console.log(failed ? 'FAIL load gate' : 'PASS load gate');
process.exitCode = failed ? 1 : 0;
