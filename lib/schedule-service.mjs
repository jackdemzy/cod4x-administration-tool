import crypto from 'node:crypto';
import { validateJob, dueAction, MAX_JOBS } from './schedule-engine.mjs';

const fail = code => { throw Object.assign(new Error(code), { code }); };
const newId = () => crypto.randomBytes(6).toString('hex');

// Jobs per instance, kept in one JSON file. Actions are injected:
//   running(id) -> bool, say(id, text), execute(id, command), restart(id), backup(id), instanceIds() -> string[]
// File shape: { version: 1, instances: { [id]: { jobs: [...], state: { [jobId]: { lastRunAt, warnedFor, lastResult } } } } }
export class ScheduleService {
  #data = null; #chain = Promise.resolve(); #busy = new Set();
  constructor({ load, save, actions, audit = () => {}, now = () => new Date() }) {
    Object.assign(this, { load, save, actions, audit, now });
  }
  async #read() {
    if (!this.#data) {
      const raw = await this.load();
      this.#data = { version: 1, instances: raw && typeof raw.instances === 'object' && raw.instances ? raw.instances : {} };
    }
    return this.#data;
  }
  // One change at a time, so a tick and an edit cannot overwrite each other.
  #locked(action) { const run = this.#chain.then(action); this.#chain = run.catch(() => {}); return run; }
  #entry(data, id) { return (data.instances[id] ??= { jobs: [], state: {} }); }

  async list(id) {
    const data = await this.#read(), entry = data.instances[id] || { jobs: [], state: {} };
    return entry.jobs.map(job => ({ ...job, ...(entry.state[job.id] || {}) }));
  }
  // The whole list is replaced; a job keeps its rotation position and last result when its id is kept.
  replace(id, inputs) {
    return this.#locked(async () => {
      if (!Array.isArray(inputs) || inputs.length > MAX_JOBS) fail('SCHEDULE_JOB_INVALID');
      const data = await this.#read(), entry = this.#entry(data, id), old = new Map(entry.jobs.map(job => [job.id, job]));
      const jobs = inputs.map(input => {
        const previous = typeof input?.id === 'string' ? old.get(input.id) : null;
        const job = validateJob(input, { id: previous?.id || newId(), createdAt: previous?.createdAt || this.now().toISOString() });
        if (job.type === 'announce' && previous?.type === 'announce') job.next = previous.next % job.lines.length;
        return job;
      });
      entry.jobs = jobs;
      entry.state = Object.fromEntries(Object.entries(entry.state).filter(([key]) => jobs.some(job => job.id === key)));
      await this.save(data);
      return this.list(id);
    });
  }
  removeInstance(id) {
    return this.#locked(async () => { const data = await this.#read(); if (data.instances[id]) { delete data.instances[id]; await this.save(data); } });
  }

  async #perform(id, job) {
    const { actions } = this;
    if (!(await actions.running(id))) return { ok: false, code: 'SCHEDULE_SERVER_NOT_RUNNING' };
    if (job.type === 'restart') await actions.restart(id);
    else if (job.type === 'backup') await actions.backup(id);
    else if (job.type === 'map') await actions.execute(id, job.map ? `map ${job.map}` : 'map_rotate');
    else if (job.type === 'announce') { await actions.say(id, job.lines[job.next % job.lines.length]); job.next = (job.next + 1) % job.lines.length; }
    return { ok: true };
  }
  async #runJob(data, id, job, action, slot) {
    const state = (this.#entry(data, id).state[job.id] ??= {});
    const at = this.now();
    if (action === 'warn') {
      state.warnedFor = slot;
      try { if (await this.actions.running(id)) await this.actions.say(id, `Server restart in ${job.warnMin} minutes.`); } catch { /* the restart itself still runs */ }
      return;
    }
    let result;
    try { result = await this.#perform(id, job); }
    catch (error) { result = { ok: false, code: /^[A-Z][A-Z0-9_]{2,60}$/.test(error?.code || '') ? error.code : 'SCHEDULE_ACTION_FAILED' }; }
    state.lastRunAt = at.getTime();
    state.lastResult = { ...result, at: at.toISOString() };
    this.audit(result.ok ? 'info' : 'warn', 'schedule.run', { instanceId: id, jobId: job.id, type: job.type, actor: 'schedule', ...(result.ok ? {} : { code: result.code }) });
  }
  // Called every 30 s. A job that is still running is not started twice.
  tick() {
    return this.#locked(async () => {
      const data = await this.#read(), now = this.now();
      let changed = false;
      for (const id of Object.keys(data.instances)) {
        if (this.#busy.has(id)) continue;
        const entry = data.instances[id];
        for (const job of entry.jobs) {
          const due = dueAction(job, now, entry.state[job.id] || {});
          if (!due) continue;
          this.#busy.add(id);
          try { await this.#runJob(data, id, job, due.action, due.slot); changed = true; } finally { this.#busy.delete(id); }
          break; // one job per instance and tick; the next one follows 30 s later
        }
      }
      if (changed) await this.save(data);
    });
  }
  runNow(id, jobId) {
    return this.#locked(async () => {
      const data = await this.#read(), job = (data.instances[id]?.jobs || []).find(entry => entry.id === jobId);
      if (!job) fail('SCHEDULE_JOB_NOT_FOUND');
      if (this.#busy.has(id)) fail('SCHEDULE_BUSY');
      this.#busy.add(id);
      try { await this.#runJob(data, id, job, 'run'); await this.save(data); } finally { this.#busy.delete(id); }
      return (await this.list(id)).find(entry => entry.id === jobId);
    });
  }
}
