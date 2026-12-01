// Block 24 phase E: load and leak test of the monitoring (collector, store, alerts).
// The real MonitorCollector, MonitorStore and MonitorAlerts poll N fake CoD4x servers over UDP
// (getstatus with 64 players whose names change every round). Monitoring time runs faster than
// the wall clock (one poll = `stepMs` of monitoring time, default 5 min), so a 10-minute run
// covers more than two days: the 24 h live window fills, day files roll over and pruning runs.
// Optionally a real backend (installer-server.mjs) answers HTTP requests during the run.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { MonitorStore } from '../lib/monitor-store.mjs';
import { MonitorCollector } from '../lib/monitor-collector.mjs';
import { MonitorAlerts, ALERT_DEFAULTS } from '../lib/monitor-alerts.mjs';
import { RconClient } from '../lib/rcon-client.mjs';
import { startFakeCod4xServer } from '../test/support/fake-cod4x-udp.mjs';

const DAY_MS = 864e5;
const HOUR_MS = 36e5;
// The live window is full after 24 h of monitoring time, and replaced ids are dropped by the
// prune that runs every 6 h after that: only then is the heap expected to stay flat.
const SATURATED_MS = DAY_MS + 6 * HOUR_MS;
const REPLACE_EVERY = 50;

// Least-squares slope of heapUsed over time, in bytes per hour, after the warm-up.
export function heapSlope(samples, { warmupMs = 60e3 } = {}) {
  if (!samples.length) return 0;
  const start = samples[0].tMs + warmupMs;
  const points = samples.filter(sample => sample.tMs >= start);
  if (points.length < 2) return 0;
  const n = points.length;
  const meanT = points.reduce((sum, p) => sum + p.tMs, 0) / n;
  const meanH = points.reduce((sum, p) => sum + p.heapUsed, 0) / n;
  let num = 0, den = 0;
  for (const p of points) { num += (p.tMs - meanT) * (p.heapUsed - meanH); den += (p.tMs - meanT) ** 2; }
  return den === 0 ? 0 : (num / den) * HOUR_MS;
}

// Nearest-rank percentile (p in 0..100).
export function percentile(values, p) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length, Math.max(1, Math.ceil((p / 100) * sorted.length))) - 1];
}

// Upper bound of the in-memory live window: per id at most one sample per poll for 24 h.
export function storeBound({ ids, stepMs }) { return ids * (Math.ceil(DAY_MS / stepMs) + 1); }

const handleCount = () => process.getActiveResourcesInfo().filter(kind => kind !== 'TTYWrap').length;
const playerNames = (server, round, count) => Array.from({ length: count }, (_, i) => ({ score: (round + i) % 50, ping: 20 + (i % 80), name: `s${server}r${round}p${i}` }));

export async function loadRun({ servers = 25, players = 64, minutes = 10, sampleMs = 60e3, warmupMs = 60e3, pollMs = 500, stepMs = 15 * 60e3, probeTimeoutMs = 1500, gc = true, outages = true, backend = null, log = () => {} } = {}) {
  if (gc && typeof global.gc !== 'function') throw new Error('run node with --expose-gc');
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'cod4x-load-'));
  const instances = [];
  try { return await run(); }
  finally {
    for (const instance of instances) await instance.fake.close();
    await fs.rm(directory, { recursive: true, force: true });
  }
  async function run() {
    let clock = Date.now();
    const now = () => clock;
    let nextId = 0;
    const addServer = async () => {
      const list = playerNames(nextId, 0, players);
      const fake = await startFakeCod4xServer({ statusPlayers: list, recordPackets: false, hostname: `Load ${nextId}` });
      instances.push({ id: `load-${nextId++}`, name: `Load ${nextId}`, port: fake.port, homePath: directory, fake, list });
    };
    for (let i = 0; i < servers; i++) await addServer();
    const store = new MonitorStore({ directory, now });
    await store.load();
    const sent = [];
    const alerts = new MonitorAlerts({ rules: () => ({ ...ALERT_DEFAULTS, enabled: true, playersAtLeast: Math.max(1, players - 1) }), send: async alert => { sent.push(alert.type); if (sent.length > 100) sent.shift(); return true; }, now });
    const runtime = { state: { status: 'RUNNING', pid: process.pid, runId: 'load', startedAt: clock }, reconcileRuntimeState: async () => {} };
    const collector = new MonitorCollector({
      listInstances: async () => instances.map(({ fake, list, ...instance }) => instance),
      runtimeFor: async () => runtime,
      probe: port => new RconClient({ port, timeoutMs: probeTimeoutMs }).queryStatus(),
      readConsole: async () => ({ text: '' }),
      store, now, intervalMs: pollMs,
      onEvent: event => { void alerts.handleEvent(event, collector.live(event.id)); },
      onTick: overview => alerts.handleTick(overview),
    });

    const heap = [], handles = [], tickMs = [], httpMs = [];
    let replaced = 0, round = 0, saturatedAt = null;
    const firstClock = clock;
    const started = performance.now();
    const end = started + minutes * 60e3;
    let nextSample = started;
    while (performance.now() < end) {
      round++;
      clock += stepMs;
      // New player names every round; in every 10 rounds one server stops answering for two rounds
      // (down/up events and alerts); every REPLACE_EVERY rounds one instance is replaced by a new id.
      instances.forEach((instance, index) => { instance.list.splice(0, instance.list.length, ...playerNames(index, round, players)); instance.fake.state.silent = outages && round % 10 < 2 && index === Math.floor(round / 10) % instances.length; });
      if (round % REPLACE_EVERY === 0) {
        const [gone] = instances.splice(0, 1);
        await gone.fake.close();
        await addServer();
        replaced++;
      }
      const t0 = performance.now();
      await collector.tick();
      // A silent server costs its probe timeout; only rounds where all answer are timed.
      if (round % 10 >= 2) tickMs.push(performance.now() - t0);
      if (saturatedAt === null && clock - firstClock >= SATURATED_MS) saturatedAt = performance.now() - started;
      if (backend) {
        for (const route of backend.routes) {
          const h0 = performance.now();
          await backend.request(route);
          httpMs.push(performance.now() - h0);
        }
      }
      if (performance.now() >= nextSample) {
        await store.flush();
        if (gc) { global.gc(); global.gc(); }
        const sample = { tMs: performance.now() - started, heapUsed: process.memoryUsage().heapUsed };
        heap.push(sample);
        handles.push(handleCount());
        log(`${Math.round(sample.tMs / 1000)} s: heap ${(sample.heapUsed / 2 ** 20).toFixed(1)} MiB, handles ${handles.at(-1)}, store ${JSON.stringify(store.stats())}, round ${round}`);
        nextSample += sampleMs;
      }
      await delay(Math.max(0, pollMs - (performance.now() - t0)));
    }
    collector.stop();
    await store.flush();
    const slope = saturatedAt === null ? null : heapSlope(heap, { warmupMs: Math.max(warmupMs, saturatedAt) - (heap[0]?.tMs ?? 0) });
    const pollsPerHour = round / ((performance.now() - started) / HOUR_MS);
    return {
      rounds: round, replaced, simulatedHours: (round * stepMs) / HOUR_MS,
      store: store.stats(),
      slope, saturatedAt, heap, handles,
      // The same slope per server poll: what a leak would add with every poll of one server.
      bytesPerServerPoll: slope === null ? null : slope / pollsPerHour / servers,
      storeLimit: storeBound({ ids: servers + replaced, stepMs }),
      // Live ids plus those replaced in the last 30 h of monitoring time (not yet pruned).
      idsLimit: servers + Math.ceil(SATURATED_MS / (REPLACE_EVERY * stepMs)) + 1,
      tick: { p50: percentile(tickMs, 50), p95: percentile(tickMs, 95) },
      http: httpMs.length ? { p50: percentile(httpMs, 50), p95: percentile(httpMs, 95) } : null,
      alerts: sent.length, alertsTracked: alerts.trackedInstances(),
    };
  }
}

// Handles may not grow after the warm-up. A probe socket or a file write that is open at the
// moment of sampling makes the count move by one or two; a leak makes it climb with every poll.
export function handlesGrow(handles, { warmupSamples = 2, slack = 2 } = {}) {
  const after = handles.slice(warmupSamples);
  return after.length > 1 && Math.max(...after) - Math.min(...after) > slack;
}
