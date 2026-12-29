import crypto from 'node:crypto';
import { validateJob, dueAction, MAX_JOBS } from './schedule-engine.mjs';

const fail = code => { throw Object.assign(new Error(code), { code }); };
const INSTANCE_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/, JOB_ID = /^[a-z0-9]{6,20}$/;
const newId = () => crypto.randomBytes(6).toString('hex');

// Jobs per instance, kept in one JSON file. Actions are injected:
//   running(id) -> bool, say(id, text), execute(id, command), restart(id), backup(id), instanceIds() -> string[]
// File shape: { version: 1, instances: { [id]: { jobs: [...], state: { [jobId]: { lastRunAt, warnedFor, lastResult } } } } }
// In memory both maps are Map objects: an instance or job id is never used as a property name (prototype pollution).
export class ScheduleService {
  #data = null; #chain = Promise.resolve(); #busy = new Set();
  constructor({ load, save, actions, audit = () => {}, now = () => new Date() }) {
    Object.assign(this, { load, save, actions, audit, now });
  }
  async #read() {
    if (!this.#data) {
      const raw = await this.load(), instances = new Map();
      for (const [id, value] of Object.entries(raw?.instances && typeof raw.instances === 'object' ? raw.instances : {})) {
        if (!INSTANCE_ID.test(id) || !Array.isArray(value?.jobs)) continue;
        instances.set(id, { jobs: value.jobs, state: new Map(Object.entries(value.state && typeof value.state === 'object' ? value.state : {}).filter(([key]) => JOB_ID.test(key))) });
      }
      this.#data = { instances };
    }
    return this.#data;
  }
  #persist(data) {
    return this.save({ version: 1, instances: Object.fromEntries([...data.instances].map(([id, entry]) => [id, { jobs: entry.jobs, state: Object.fromEntries(entry.state) }])) });
  }
  // One change at a time, so a tick and an edit cannot overwrite each other.
  #locked(action) { const run = this.#chain.then(action); this.#chain = run.catch(() => {}); return run; }
  #entry(data, id) {
    if (!INSTANCE_ID.test(id)) fail('INSTANCE_NOT_FOUND');
    if (!data.instances.has(id)) data.instances.set(id, { jobs: [], state: new Map() });
    return data.instances.get(id);
  }

  async list(id) {
    const data = await this.#read(), entry = data.instances.get(id) || { jobs: [], state: new Map() };
    return entry.jobs.map(job => ({ ...job, ...(entry.state.get(job.id) || {}) }));
  }
  // The whole list is replaced; a job keeps its rotation position and last result when its id is kept.
  // canBackup=false: backup jobs must stay exactly as stored (no add, change or removal).
  replace(id, inputs, { canBackup = true } = {}) {
    return this.#locked(async () => {
      if (!Array.isArray(inputs) || inputs.length > MAX_JOBS) fail('SCHEDULE_JOB_INVALID');
      const data = await this.#read(), entry = this.#entry(data, id), old = new Map(entry.jobs.map(job => [job.id, job]));
      const jobs = inputs.map(input => {
        const previous = typeof input?.id === 'string' ? old.get(input.id) : null;
        const job = validateJob(input, { id: previous?.id || newId(), createdAt: previous?.createdAt || this.now().toISOString() });
        if (job.type === 'announce' && previous?.type === 'announce') job.next = previous.next % job.lines.length;
        return job;
      });
      if (!canBackup) {
        const view = list => JSON.stringify(list.filter(job => job.type === 'backup').map(({ id: jobId, name, enabled, trigger }) => [jobId, name, enabled, trigger]));
        if (view(jobs) !== view(entry.jobs)) fail('SCHEDULE_BACKUP_PERMISSION');
      }
      entry.jobs = jobs;
      entry.state = new Map([...entry.state].filter(([key]) => jobs.some(job => job.id === key)));
      await this.#persist(data);
      return this.list(id);
    });
  }
  removeInstance(id) {
    return this.#locked(async () => { const data = await this.#read(); if (data.instances.delete(id)) await this.#persist(data); });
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
    const entry = this.#entry(data, id);
    if (!entry.state.has(job.id)) entry.state.set(job.id, {});
    const state = entry.state.get(job.id);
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
  // Called every 30 s. Servers run side by side: a long backup on one must not hold the others.
  // The lock is only taken for the short edits and writes; actions run outside it.
  // A job that is still running is not started twice.
  async tick() {
    const data = await this.#locked(() => this.#read()), now = this.now();
    const results = await Promise.all([...data.instances].map(async ([id, entry]) => {
      if (this.#busy.has(id)) return false;
      for (const job of entry.jobs) {
        const due = dueAction(job, now, entry.state.get(job.id) || {});
        if (!due) continue;
        this.#busy.add(id);
        try { await this.#runJob(data, id, job, due.action, due.slot); } finally { this.#busy.delete(id); }
        return true; // one job per instance and tick; the next one follows 30 s later
      }
      return false;
    }));
    if (results.some(Boolean)) await this.#locked(() => this.#persist(data));
  }
  async runNow(id, jobId) {
    const data = await this.#locked(() => this.#read()), job = (data.instances.get(id)?.jobs || []).find(entry => entry.id === jobId);
    if (!job) fail('SCHEDULE_JOB_NOT_FOUND');
    if (this.#busy.has(id)) fail('SCHEDULE_BUSY');
    this.#busy.add(id);
    try { await this.#runJob(data, id, job, 'run'); await this.#locked(() => this.#persist(data)); } finally { this.#busy.delete(id); }
    return (await this.list(id)).find(entry => entry.id === jobId);
  }
}
