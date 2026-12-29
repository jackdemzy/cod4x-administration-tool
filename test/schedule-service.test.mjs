import test from 'node:test';
import assert from 'node:assert/strict';
import { ScheduleService } from '../lib/schedule-service.mjs';

function setup(now = new Date(2026, 5, 10, 4, 0, 5), { running = true } = {}) {
  const calls = [], file = { current: null }, clock = { now };
  const actions = {
    running: async () => running,
    say: async (id, text) => calls.push(['say', id, text]),
    execute: async (id, command) => calls.push(['execute', id, command]),
    restart: async id => calls.push(['restart', id]),
    backup: async id => calls.push(['backup', id]),
  };
  const events = [];
  const service = new ScheduleService({ load: async () => file.current, save: async data => { file.current = structuredClone(data); }, actions, audit: (...args) => events.push(args), now: () => clock.now });
  return { service, calls, file, clock, events };
}
const daily = { kind: 'daily', at: '04:00', days: [0, 1, 2, 3, 4, 5, 6] };

test('a due backup job runs once and records its result', async () => {
  const { service, calls, events } = setup();
  await service.replace('a', [{ type: 'backup', trigger: daily }]);
  await service.tick(); await service.tick();
  assert.deepEqual(calls, [['backup', 'a']]);
  const [job] = await service.list('a');
  assert.equal(job.lastResult.ok, true);
  assert.equal(events[0][1], 'schedule.run');
});

test('announce rotates through its lines', async () => {
  const { service, calls, clock } = setup(new Date(2026, 5, 10, 12, 0));
  await service.replace('a', [{ type: 'announce', lines: ['one', 'two'], trigger: { kind: 'interval', everyMin: 5 } }]);
  for (let i = 0; i < 3; i++) { clock.now = new Date(clock.now.getTime() + 6 * 60_000); await service.tick(); }
  assert.deepEqual(calls.map(call => call[2]), ['one', 'two', 'one']);
});

test('map job sends map or map_rotate; restart job warns, then restarts', async () => {
  const { service, calls, clock } = setup(new Date(2026, 5, 10, 3, 55));
  await service.replace('a', [{ type: 'restart', warnMin: 5, trigger: daily }]);
  await service.tick();
  assert.deepEqual(calls, [['say', 'a', 'Server restart in 5 minutes.']]);
  clock.now = new Date(2026, 5, 10, 4, 0, 5);
  await service.tick();
  assert.deepEqual(calls[1], ['restart', 'a']);
  await service.replace('b', [{ type: 'map', map: 'mp_crash', trigger: { kind: 'interval', everyMin: 5 } }, { type: 'map', trigger: { kind: 'interval', everyMin: 5 } }]);
  const first = (await service.list('b'))[0];
  await service.runNow('b', first.id);
  assert.deepEqual(calls[2], ['execute', 'b', 'map mp_crash']);
});

test('jobs on a stopped server are skipped and reported, not run', async () => {
  const { service, calls } = setup(undefined, { running: false });
  await service.replace('a', [{ type: 'backup', trigger: daily }]);
  await service.tick();
  assert.deepEqual(calls, []);
  assert.equal((await service.list('a'))[0].lastResult.code, 'SCHEDULE_SERVER_NOT_RUNNING');
});

test('a failing action is recorded with a safe code', async () => {
  const { service, events } = setup();
  service.actions.backup = async () => { throw Object.assign(new Error('boom C:\\secret'), { code: 'RESTORE_POINT_FAILED' }); };
  await service.replace('a', [{ type: 'backup', trigger: daily }]);
  await service.tick();
  assert.equal((await service.list('a'))[0].lastResult.code, 'RESTORE_POINT_FAILED');
  assert.equal(events[0][0], 'warn');
});

test('replace keeps ids, caps the list and rejects bad jobs', async () => {
  const { service } = setup();
  const [job] = await service.replace('a', [{ type: 'backup', trigger: daily }]);
  const [again] = await service.replace('a', [{ id: job.id, type: 'backup', trigger: daily, enabled: false }]);
  assert.equal(again.id, job.id); assert.equal(again.enabled, false);
  await assert.rejects(service.replace('a', Array(21).fill({ type: 'backup', trigger: daily })), { code: 'SCHEDULE_JOB_INVALID' });
  await assert.rejects(service.runNow('a', 'zzzzzz'), { code: 'SCHEDULE_JOB_NOT_FOUND' });
});

test('an instance id that is a property name cannot touch the prototype', async () => {
  const { service } = setup();
  await assert.rejects(service.replace('__proto__', [{ type: 'backup', trigger: daily }]), { code: 'INSTANCE_NOT_FOUND' });
  assert.equal((await service.replace('constructor', [{ type: 'backup', trigger: daily }])).length, 1); // a Map key, not a property
  assert.deepEqual(await service.list('__proto__'), []);
  assert.equal({}.polluted, undefined);
});

test('without backup permission backup jobs cannot be added, changed or removed, other jobs can', async () => {
  const { service } = setup();
  const [backup] = await service.replace('a', [{ type: 'backup', trigger: daily }]);
  const keep = { id: backup.id, type: 'backup', trigger: daily };
  const map = { type: 'map', trigger: daily };
  const denied = { canBackup: false };
  await assert.rejects(service.replace('a', [map], denied), { code: 'SCHEDULE_BACKUP_PERMISSION' });
  await assert.rejects(service.replace('a', [{ ...keep, enabled: false }], denied), { code: 'SCHEDULE_BACKUP_PERMISSION' });
  await assert.rejects(service.replace('a', [keep, { type: 'backup', trigger: daily }], denied), { code: 'SCHEDULE_BACKUP_PERMISSION' });
  assert.equal((await service.replace('a', [keep, map], denied)).length, 2);
});

test('a slow backup on one server does not hold up the other servers or saving', async () => {
  const { service, calls, clock } = setup();
  let release; const gate = new Promise(resolve => { release = resolve; });
  service.actions.backup = async id => { calls.push(['backup-start', id]); await gate; calls.push(['backup-end', id]); };
  await service.replace('a', [{ type: 'backup', trigger: daily }]);
  await service.replace('b', [{ type: 'announce', lines: ['hi'], trigger: { kind: 'interval', everyMin: 5 } }]);
  clock.now = new Date(2026, 5, 10, 4, 6, 0); // b is due and a's 04:00 slot is still within the grace time
  const tick = service.tick();
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.deepEqual(calls.filter(call => call[0] === 'say'), [['say', 'b', 'hi']]); // b ran while a is still backing up
  await service.replace('b', [{ type: 'announce', lines: ['bye'], trigger: { kind: 'interval', everyMin: 5 } }]); // saving does not wait
  release(); await tick;
  assert.ok(calls.some(call => call[0] === 'backup-end'));
});
