import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { RestorePointStore } from '../lib/restore-points.mjs';

// Security/debug check 2026-12-08: M-2 (wall clock stepped back → the fresh point was pruned at once)
// and the restore safety capture pruning the point that was about to be restored.
async function store(t, options = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cod4x-rp-order-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  let clock = Date.parse('2026-12-08T12:00:00.000Z');
  const points = new RestorePointStore({ root, now: () => new Date(clock), maxAutomatic: 3, ...options });
  return { points, step: ms => { clock += ms; } };
}
const capture = (points, action = 'config.change', extra = {}) => points.capture('local:alpha', { action, data: { record: { n: 1 } }, ...extra });

test('a restore point taken after the clock stepped back survives its own prune and sorts as newest', async t => {
  const { points, step } = await store(t);
  for (let i = 0; i < 3; i++) { await capture(points); step(60_000); }
  step(-10 * 60_000); // WSL2 or NTP step back by ten minutes
  const { pointId } = await capture(points);
  await points.read('local:alpha', pointId); // still there
  const listed = await points.list('local:alpha');
  assert.equal(listed.length, 3);
  assert.equal(listed[0].pointId, pointId, 'the newest point is listed first');
});

test('points captured within one second keep their creation order', async t => {
  const { points } = await store(t, { maxAutomatic: 10 });
  const ids = [];
  for (let i = 0; i < 4; i++) ids.push((await capture(points)).pointId);
  assert.deepEqual((await points.list('local:alpha')).map(point => point.pointId), [...ids].reverse());
});

test('a capture never prunes a point named in keep (the point a restore is about to apply)', async t => {
  const { points, step } = await store(t);
  const ids = [];
  for (let i = 0; i < 3; i++) { ids.push((await capture(points)).pointId); step(60_000); }
  const oldest = ids[0];
  await capture(points, 'restore.safety', { keep: [oldest] });
  await points.read('local:alpha', oldest);
  assert.ok((await points.list('local:alpha')).some(point => point.pointId === oldest));
  await assert.rejects(capture(points, 'restore.safety', { keep: ['../x'] }), { code: 'RESTORE_POINT_INVALID' });
});

test('both restore paths pass the restored point as keep to the safety capture', async () => {
  const manager = await fs.readFile(new URL('../lib/server-instance-manager.mjs', import.meta.url), 'utf8');
  assert.match(manager, /action: 'restore\.safety', actor, keep: \[pointId\]/);
  const server = await fs.readFile(new URL('../installer-server.mjs', import.meta.url), 'utf8');
  assert.match(server, /action: "restore\.safety", actor: req\.auth\.username, keep: \[req\.params\.pointId\]/);
});
