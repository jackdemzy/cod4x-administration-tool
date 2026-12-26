import test from 'node:test';
import assert from 'node:assert/strict';
import { validateJob, dueAction, RUN_GRACE_MS } from '../lib/schedule-engine.mjs';

const make = (input, createdAt = '2026-01-01T00:00:00.000Z') => validateJob(input, { id: 'abc123', createdAt });
const daily = { kind: 'daily', at: '04:00', days: [0, 1, 2, 3, 4, 5, 6] };
const at = (hour, minute, day = 10) => new Date(2026, 5, day, hour, minute, 0);

test('validateJob keeps known fields and rejects bad input', () => {
  assert.deepEqual(make({ type: 'map', trigger: daily, map: 'mp_crash', junk: 1 }).map, 'mp_crash');
  assert.equal(make({ type: 'map', trigger: daily }).map, null);
  const bad = [
    { type: 'nope', trigger: daily },
    { type: 'map', trigger: daily, map: 'a b' },
    { type: 'backup', trigger: { kind: 'interval', everyMin: 4 } },
    { type: 'backup', trigger: { kind: 'daily', at: '24:00', days: [1] } },
    { type: 'backup', trigger: { kind: 'daily', at: '04:00', days: [] } },
    { type: 'announce', trigger: daily, lines: [] },
    { type: 'announce', trigger: daily, lines: ['100% bad'] },
    { type: 'restart', trigger: { kind: 'interval', everyMin: 60 }, warnMin: 5 },
    { type: 'restart', trigger: daily, warnMin: 11 },
  ];
  for (const input of bad) assert.throws(() => make(input), /^Error: SCHEDULE_/, JSON.stringify(input));
});

test('daily job runs once in its slot and not after the grace period', () => {
  const job = make({ type: 'backup', trigger: daily });
  assert.equal(dueAction(job, at(3, 59), {}), null);
  const due = dueAction(job, at(4, 0), {});
  assert.equal(due.action, 'run');
  assert.equal(dueAction(job, at(4, 0), { lastRunAt: due.slot }), null);
  assert.equal(dueAction(job, new Date(due.slot + RUN_GRACE_MS), {}), null);
});

test('daily job respects weekdays and enabled', () => {
  const job = make({ type: 'backup', trigger: { ...daily, days: [new Date(2026, 5, 10).getDay()] } });
  assert.equal(dueAction(job, at(4, 1, 10), {}).action, 'run');
  assert.equal(dueAction(job, at(4, 1, 11), {}), null);
  assert.equal(dueAction({ ...job, enabled: false }, at(4, 1, 10), {}), null);
});

test('restart warns once before its slot, also across midnight', () => {
  const job = make({ type: 'restart', warnMin: 5, trigger: { kind: 'daily', at: '00:02', days: [0, 1, 2, 3, 4, 5, 6] } });
  const warn = dueAction(job, at(23, 58, 9), {});
  assert.equal(warn.action, 'warn');
  assert.equal(dueAction(job, at(23, 59, 9), { warnedFor: warn.slot }), null);
  assert.equal(dueAction(job, at(0, 2, 10), { warnedFor: warn.slot }).action, 'run');
});

test('interval job counts from creation, then from the last run', () => {
  const job = make({ type: 'announce', lines: ['hi'], trigger: { kind: 'interval', everyMin: 30 } }, new Date(2026, 5, 10, 12, 0).toISOString());
  assert.equal(dueAction(job, at(12, 29), {}), null);
  assert.equal(dueAction(job, at(12, 30), {}).action, 'run');
  assert.equal(dueAction(job, at(12, 40), { lastRunAt: at(12, 30).getTime() }), null);
  assert.equal(dueAction(job, at(13, 0), { lastRunAt: at(12, 30).getTime() }).action, 'run');
});
