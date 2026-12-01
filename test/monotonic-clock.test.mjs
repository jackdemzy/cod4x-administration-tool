import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { monotonicMs } from '../lib/monotonic-clock.mjs';

// Phase J (WSL2): the wall clock stepped by seconds under load. Deadlines, timeouts and
// durations use the monotonic clock; Date.now() stays for shown or stored timestamps.
test('monotonicMs gives whole, non-decreasing milliseconds', () => {
  let last = monotonicMs();
  for (let i = 0; i < 1000; i++) { const now = monotonicMs(); assert.ok(Number.isInteger(now) && now >= last); last = now; }
});

test('a wall-clock step does not move monotonicMs', t => {
  const before = monotonicMs();
  t.mock.method(Date, 'now', () => 0);
  assert.ok(monotonicMs() >= before);
});

test('deadline and duration code does not read the wall clock', async () => {
  for (const file of ['b3-runtime', 'instance-rcon-service', 'launch-secrets-file', 'rcon-client', 'remote-instance-manager', 'remote-monitor', 'remote-rcon-client', 'runtime-manager']) {
    const source = await fs.readFile(new URL(`../lib/${file}.mjs`, import.meta.url), 'utf8');
    const lines = source.split('\n').filter(line => line.includes('Date.now()'));
    // The only wall-clock use left there: B3 uptime against the stored start time.
    assert.deepEqual(lines.filter(line => !line.includes('Date.parse(this.state.startedAt)')), [], file);
  }
});
