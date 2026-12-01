// Block 24 phase E: short run of the load gate (scripts/load-4.18.32.mjs is the long one).
// 5 servers x 64 players for 30 s; one poll is 60 min of monitoring time, so the window fills
// after 30 polls and ids that were replaced are pruned. A silent server's probe gives up after
// 200 ms, so a slow runner still gets far more than the 30 polls needed. Only bounds that do
// not depend on the machine are checked here: open handles and the store size.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handlesGrow, loadRun } from '../scripts/load-lib.mjs';

test('monitoring under load: handles stay flat and the live window stays in its bound', { timeout: 120_000 }, async () => {
  const result = await loadRun({ servers: 5, players: 64, minutes: 0.5, sampleMs: 5e3, warmupMs: 5e3, pollMs: 250, stepMs: 60 * 60e3, probeTimeoutMs: 200, gc: false });
  assert.ok(result.rounds >= 40, `${result.rounds} polls`);
  assert.ok(result.saturatedAt !== null, 'the 24 h window filled during the run');
  assert.equal(handlesGrow(result.handles), false, `open handles ${result.handles.join(',')}`);
  assert.ok(result.store.samples <= result.storeLimit, `${result.store.samples} samples > ${result.storeLimit}`);
  // Replaced ids are dropped by the prune: at most the live ones plus those replaced within the
  // last 30 h of monitoring time remain.
  assert.ok(result.replaced >= 1, 'an instance was replaced');
  assert.ok(result.store.ids <= result.idsLimit, `${result.store.ids} ids in the live window (limit ${result.idsLimit})`);
  assert.ok(result.store.events > 0 && result.store.events <= 2000, `${result.store.events} events`);
  assert.ok(result.alerts > 0, 'alerts were raised');
  assert.ok(result.alertsTracked <= 5 + 1, `alert state for ${result.alertsTracked} instances`);
});
