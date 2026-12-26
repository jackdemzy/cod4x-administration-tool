import { validSayText } from './kick-reason.mjs';

// Pure schedule logic: validation and "is this job due now". No clock, no I/O.
export const JOB_TYPES = Object.freeze(['restart', 'backup', 'announce', 'map']);
export const MAX_JOBS = 20;
export const RUN_GRACE_MS = 10 * 60_000; // a daily slot missed by more than this is skipped, not caught up
const MAP_NAME = /^[A-Za-z0-9_]{1,64}$/;
const JOB_ID = /^[a-z0-9]{6,20}$/;
const fail = code => { throw Object.assign(new Error(code), { code }); };
const isObject = value => value && typeof value === 'object' && !Array.isArray(value);

function validTrigger(trigger) {
  if (!isObject(trigger)) fail('SCHEDULE_TRIGGER_INVALID');
  if (trigger.kind === 'interval') {
    if (!Number.isInteger(trigger.everyMin) || trigger.everyMin < 5 || trigger.everyMin > 1440) fail('SCHEDULE_TRIGGER_INVALID');
    return { kind: 'interval', everyMin: trigger.everyMin };
  }
  if (trigger.kind === 'daily') {
    const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(trigger.at ?? '');
    const days = Array.isArray(trigger.days) ? [...new Set(trigger.days)].sort() : null;
    if (!match || !days?.length || days.some(day => !Number.isInteger(day) || day < 0 || day > 6)) fail('SCHEDULE_TRIGGER_INVALID');
    return { kind: 'daily', at: trigger.at, days };
  }
  return fail('SCHEDULE_TRIGGER_INVALID');
}

// Returns the stored shape of a job; unknown fields are dropped, anything wrong throws SCHEDULE_*.
export function validateJob(input, { id, createdAt }) {
  if (!isObject(input) || !JOB_ID.test(id) || !JOB_TYPES.includes(input.type)) fail('SCHEDULE_JOB_INVALID');
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (!/^[\x20-\x7e]{0,60}$/.test(name)) fail('SCHEDULE_JOB_INVALID');
  const trigger = validTrigger(input.trigger);
  const job = { id, type: input.type, name, enabled: input.enabled !== false, trigger, createdAt };
  if (input.type === 'restart') {
    job.warnMin = input.warnMin ?? 0;
    // The warning is timed against a fixed daily slot; an interval has none.
    if (!Number.isInteger(job.warnMin) || job.warnMin < 0 || job.warnMin > 10 || (job.warnMin > 0 && trigger.kind !== 'daily')) fail('SCHEDULE_JOB_INVALID');
  } else if (input.type === 'announce') {
    if (!Array.isArray(input.lines) || input.lines.length < 1 || input.lines.length > 10) fail('SCHEDULE_JOB_INVALID');
    job.lines = input.lines.map(line => { try { return validSayText(line); } catch { return fail('SCHEDULE_JOB_INVALID'); } });
    job.next = 0;
  } else if (input.type === 'map') {
    job.map = input.map === null || input.map === undefined || input.map === '' ? null : input.map;
    if (job.map !== null && !(typeof job.map === 'string' && MAP_NAME.test(job.map))) fail('SCHEDULE_JOB_INVALID');
  }
  return job;
}

const slotAt = (now, dayOffset, at) => {
  const [hour, minute] = at.split(':').map(Number);
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + dayOffset, hour, minute, 0, 0);
};

// state: { lastRunAt: ms|null, warnedFor: ms|null }. Returns 'run', 'warn' or null.
// 'run' for a daily job also names its slot, so one slot runs once.
export function dueAction(job, now, state = {}) {
  if (!job.enabled) return null;
  const nowMs = now.getTime(), last = state.lastRunAt ?? 0;
  if (job.trigger.kind === 'interval') {
    return nowMs - Math.max(last, Date.parse(job.createdAt) || 0) >= job.trigger.everyMin * 60_000 ? { action: 'run' } : null;
  }
  const warnMs = (job.warnMin || 0) * 60_000;
  for (const offset of [-1, 0, 1]) {
    const slot = slotAt(now, offset, job.trigger.at);
    if (!job.trigger.days.includes(slot.getDay())) continue;
    const slotMs = slot.getTime();
    if (nowMs >= slotMs && nowMs - slotMs < RUN_GRACE_MS && last < slotMs) return { action: 'run', slot: slotMs };
    if (warnMs > 0 && nowMs >= slotMs - warnMs && nowMs < slotMs && state.warnedFor !== slotMs) return { action: 'warn', slot: slotMs };
  }
  return null;
}
