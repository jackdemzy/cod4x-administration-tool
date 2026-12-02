// Block 24 phase E: the arithmetic of the load gate and the live-window bound of MonitorStore.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { handlesGrow, heapSlope, percentile, storeBound } from '../scripts/load-lib.mjs';
import { MonitorStore } from '../lib/monitor-store.mjs';

const MiB = 2 ** 20;
const series = (perMinute, minutes = 10, base = 50 * MiB) => Array.from({ length: minutes + 1 }, (_, i) => ({ tMs: i * 60e3, heapUsed: base + i * perMinute }));

test('heap slope: flat is 0, +1 MiB per minute is 60 MiB per hour, the warm-up is ignored', () => {
  assert.equal(heapSlope(series(0)), 0);
  assert.ok(Math.abs(heapSlope(series(MiB)) - 60 * MiB) < 1);
  const warm = series(0).map((sample, i) => (i === 0 ? { ...sample, heapUsed: sample.heapUsed + 30 * MiB } : sample));
  assert.equal(heapSlope(warm), 0);
  assert.equal(heapSlope([]), 0);
  assert.equal(heapSlope(series(MiB, 1)), 0, 'fewer than two points after the warm-up');
});

test('percentile uses the nearest rank', () => {
  const values = Array.from({ length: 100 }, (_, i) => i + 1);
  assert.equal(percentile(values, 95), 95);
  assert.equal(percentile(values, 50), 50);
  assert.equal(percentile([7], 95), 7);
  assert.equal(percentile([], 95), 0);
  assert.equal(percentile([3, 1, 2], 100), 3);
});

test('store bound and handle growth', () => {
  assert.equal(storeBound({ ids: 2, stepMs: 36e5 }), 2 * 25);
  assert.equal(handlesGrow([30, 27, 27, 27, 27]), false, 'the warm-up may be higher');
  assert.equal(handlesGrow([9, 8, 8, 8, 9, 8, 8]), false, 'one open probe socket at sampling time');
  assert.equal(handlesGrow([27, 27, 27, 28, 29, 30]), true);
  assert.equal(handlesGrow([27, 27, 27]), false);
});

test('MonitorStore keeps 24 h per id in memory and prune drops ids that stopped reporting', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'cod4x-store-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  let clock = Date.UTC(2026, 11, 1);
  const store = new MonitorStore({ directory, now: () => clock });
  await store.load();
  for (let i = 0; i < 30; i++) { // 30 h, one sample per hour for "a", "gone" only in the first hour
    await store.append({ t: clock, id: 'a', s: 'RUNNING', up: true, ms: 5, p: 1, max: 18, map: 'mp_backlot' });
    if (i === 0) await store.append({ t: clock, id: 'gone', s: 'RUNNING', up: true, ms: 5, p: 1, max: 18, map: 'mp_backlot' });
    clock += 36e5;
  }
  assert.deepEqual(store.stats(), { ids: 2, samples: 25 + 1, events: 0 }, 'a keeps its last 24 h, gone keeps its one sample until a prune');
  await store.prune();
  assert.deepEqual(store.stats(), { ids: 1, samples: 25, events: 0 });
  assert.equal(store.latest('gone'), null);
});
