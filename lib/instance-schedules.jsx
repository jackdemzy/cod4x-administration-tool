import { useEffect, useRef, useState } from 'react';

const TYPES = { restart: ['Neustart', 'Restart'], backup: ['Sicherung', 'Backup'], announce: ['Ansage', 'Announcement'], map: ['Map-Wechsel', 'Map change'] };
const DAYS = [['So', 'Sun'], ['Mo', 'Mon'], ['Di', 'Tue'], ['Mi', 'Wed'], ['Do', 'Thu'], ['Fr', 'Fri'], ['Sa', 'Sat']];
const RESULTS = {
  SCHEDULE_SERVER_NOT_RUNNING: ['Übersprungen: Server läuft nicht.', 'Skipped: the server is not running.'],
  SCHEDULE_ACTION_FAILED: ['Fehlgeschlagen.', 'Failed.'],
  VAULT_LOCKED: ['Fehlgeschlagen: Tresor gesperrt (RCON-Passwort nötig).', 'Failed: vault locked (the RCON password is needed).'],
};

export const newDraft = type => ({ type, name: '', enabled: true, kind: 'daily', at: '04:00', days: [0, 1, 2, 3, 4, 5, 6], everyMin: 60, warnMin: 0, lines: '', map: '' });
export function jobToDraft(job) {
  return { id: job.id, type: job.type, name: job.name || '', enabled: job.enabled, kind: job.trigger.kind, at: job.trigger.at || '04:00', days: job.trigger.days || [0, 1, 2, 3, 4, 5, 6],
    everyMin: job.trigger.everyMin || 60, warnMin: job.warnMin || 0, lines: (job.lines || []).join('\n'), map: job.map || '' };
}
// The server validates again; this only shapes the request.
export function draftToJob(draft) {
  const job = { ...(draft.id ? { id: draft.id } : {}), type: draft.type, name: draft.name, enabled: draft.enabled,
    trigger: draft.kind === 'daily' ? { kind: 'daily', at: draft.at, days: draft.days } : { kind: 'interval', everyMin: Number(draft.everyMin) } };
  if (draft.type === 'restart') job.warnMin = draft.kind === 'daily' ? Number(draft.warnMin) : 0;
  if (draft.type === 'announce') job.lines = draft.lines.split('\n').map(line => line.trim()).filter(Boolean);
  if (draft.type === 'map') job.map = draft.map.trim() || null;
  return job;
}
export const describeResult = (result, de) => !result ? '–' : `${result.ok ? '✓' : '✗'} ${result.at}${result.ok ? '' : ` · ${RESULTS[result.code]?.[de ? 0 : 1] || result.code}`}`;

function JobRow({ draft, last, de, onChange, onRemove, onRun, busy }) {
  const set = patch => onChange({ ...draft, ...patch });
  const t = (a, b) => (de ? a : b);
  return <li style={{ border: '1px solid var(--border,#444)', borderRadius: 6, padding: 8, marginBottom: 8 }}>
    <label><input type="checkbox" checked={draft.enabled} onChange={event => set({ enabled: event.target.checked })}/> <strong>{TYPES[draft.type][de ? 0 : 1]}</strong></label>
    {' '}<input aria-label={t('Name (optional)', 'Name (optional)')} placeholder={t('Name (optional)', 'Name (optional)')} maxLength={60} value={draft.name} onChange={event => set({ name: event.target.value })}/>
    <div style={{ marginTop: 6 }}>
      <select aria-label={t('Auslöser', 'Trigger')} value={draft.kind} onChange={event => set({ kind: event.target.value })}>
        <option value="daily">{t('Täglich zu einer Uhrzeit', 'Daily at a time')}</option><option value="interval">{t('Alle … Minuten', 'Every … minutes')}</option>
      </select>{' '}
      {draft.kind === 'daily'
        ? <><input type="time" aria-label={t('Uhrzeit', 'Time')} value={draft.at} onChange={event => set({ at: event.target.value })}/>{' '}
          {DAYS.map((day, index) => <label key={index} style={{ marginRight: 6 }}><input type="checkbox" checked={draft.days.includes(index)} onChange={event => set({ days: event.target.checked ? [...draft.days, index] : draft.days.filter(entry => entry !== index) })}/>{day[de ? 0 : 1]}</label>)}</>
        : <input type="number" min="5" max="1440" aria-label={t('Minuten', 'Minutes')} value={draft.everyMin} onChange={event => set({ everyMin: event.target.value })}/>}
    </div>
    {draft.type === 'restart' && draft.kind === 'daily' && <div style={{ marginTop: 6 }}><label>{t('Warnung vorher (Minuten, 0 = keine)', 'Warn players first (minutes, 0 = none)')} <input type="number" min="0" max="10" value={draft.warnMin} onChange={event => set({ warnMin: event.target.value })}/></label></div>}
    {draft.type === 'announce' && <div style={{ marginTop: 6 }}><label>{t('Ansagen (eine Zeile pro Ansage, reihum)', 'Lines (one per line, said in turn)')}<br/><textarea rows={3} cols={50} value={draft.lines} onChange={event => set({ lines: event.target.value })}/></label></div>}
    {draft.type === 'map' && <div style={{ marginTop: 6 }}><label>{t('Map (leer = nächste der Rotation)', 'Map (empty = next in rotation)')} <input value={draft.map} maxLength={64} onChange={event => set({ map: event.target.value })}/></label></div>}
    <div style={{ marginTop: 6, fontSize: 12 }}>{t('Letzter Lauf', 'Last run')}: {describeResult(last, de)}</div>
    <button type="button" onClick={onRemove} disabled={busy}>{t('Entfernen', 'Remove')}</button>{' '}
    {draft.id && <button type="button" onClick={onRun} disabled={busy}>{t('Jetzt ausführen', 'Run now')}</button>}
  </li>;
}

export function InstanceSchedules({ instance, request, de }) {
  const t = (a, b) => (de ? a : b);
  const base = `/api/instances/${encodeURIComponent(instance.id)}/schedules`;
  const [drafts, setDrafts] = useState([]), [results, setResults] = useState({}), [busy, setBusy] = useState(false), [error, setError] = useState(''), [message, setMessage] = useState(''), [loaded, setLoaded] = useState(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const [zone, setZone] = useState(null);
  const [dirty, setDirty] = useState(false);
  const apply = jobs => { setDirty(false); setDrafts(jobs.map(jobToDraft)); setResults(Object.fromEntries(jobs.map(job => [job.id, job.lastResult]))); };
  async function call(url, options) {
    const response = await request(url, options), data = await response.json();
    if (!response.ok) throw new Error(data.code || data.error || `HTTP ${response.status}`);
    return data;
  }
  async function load() {
    setBusy(true); setError('');
    try { const data = await call(base); if (mounted.current) { apply(data.schedules); setZone(data.timezone || null); setLoaded(true); } }
    catch (failure) { if (mounted.current) setError(failure.message); }
    finally { if (mounted.current) setBusy(false); }
  }
  async function act(action, done) {
    setBusy(true); setError(''); setMessage('');
    try { await action(); if (mounted.current) setMessage(done); }
    catch (failure) { if (mounted.current) setError(failure.message); }
    finally { if (mounted.current) setBusy(false); }
  }
  const save = () => act(async () => { const data = await call(base, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jobs: drafts.map(draftToJob) }) }); apply(data.schedules); }, t('Gespeichert.', 'Saved.'));
  const run = id => act(async () => { await call(`${base}/${encodeURIComponent(id)}/run`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); await load(); }, t('Ausgeführt.', 'Executed.'));
  return <details data-unsaved={dirty || undefined} style={{ marginTop: 12 }} onToggle={event => { if (event.target.open && !loaded) load(); }}>
    <summary>{t('Zeitpläne (Neustart, Sicherung, Ansagen, Map-Wechsel)', 'Schedules (restart, backup, announcements, map change)')}</summary>
    <p>{t('Aufgaben laufen nur bei laufendem Server und in der Zeit dieses PCs. Eine Aufgabe, die verpasst wurde, weil CONTROL aus war, wird nicht nachgeholt.', 'Jobs run only while the server runs, in this PC\'s local time. A job missed because CONTROL was closed is not caught up.')}</p>
    {zone && <p role="status">{t('Zeitzone dieses PCs', 'Time zone of this PC')}: <strong>{zone.name ? `${zone.name} (${zone.offset})` : zone.offset}</strong></p>}
    <ul style={{ listStyle: 'none', paddingLeft: 0 }}>
      {drafts.map((draft, index) => <JobRow key={draft.id || `new-${index}`} draft={draft} last={results[draft.id]} de={de} busy={busy}
        onChange={next => setDirty(true) || setDrafts(drafts.map((entry, position) => position === index ? next : entry))} onRemove={() => setDirty(true) || setDrafts(drafts.filter((_, position) => position !== index))} onRun={() => run(draft.id)}/>)}
    </ul>
    {drafts.length === 0 && loaded && <p>{t('Noch keine Zeitpläne.', 'No schedules yet.')}</p>}
    {Object.keys(TYPES).map(type => <button key={type} type="button" disabled={busy || drafts.length >= 20} onClick={() => { setDirty(true); setDrafts([...drafts, newDraft(type)]); }}>+ {TYPES[type][de ? 0 : 1]}</button>)}
    {' '}<button type="button" disabled={busy || !loaded} onClick={save}>{t('Speichern', 'Save')}</button>
    {message && <p role="status">{message}</p>}{error && <p role="alert">{error}</p>}
  </details>;
}
