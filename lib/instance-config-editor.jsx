import { useEffect, useRef, useState } from 'react';
import { dvarHint, loadDvars } from './dvar-info.mjs';

const ACTIVATION_TEXT = {
  ACTIVE: ['Laufender Server verwendet diese Datei.', 'Running server uses this file.'],
  RESTART_REQUIRED: ['Datei weicht vom laufenden Stand ab – Neustart erforderlich.', 'File differs from the running state – restart required.'],
  UNKNOWN: ['Laufender Server ohne zugeordneten Konfigurationsnachweis – Stand unbekannt.', 'Running server without matching configuration evidence – state unknown.'],
  STOPPED: ['Server gestoppt; Änderungen werden beim nächsten Start aktiv.', 'Server stopped; changes activate on next start.'],
};
const DELEGATED_TEXT = {
  'credential-vault': ['Credential Vault', 'credential vault'],
  planned: ['noch nicht verwaltet', 'not managed yet'],
};

export function ConfigActivationStatus({ activation, de }) {
  if (!activation) return null;
  const text = ACTIVATION_TEXT[activation.state] || ACTIVATION_TEXT.UNKNOWN;
  const pending = activation.state === 'STOPPED' && activation.changedSinceLastStart;
  return <p role={activation.state === 'RESTART_REQUIRED' ? 'alert' : 'status'}>
    {de ? 'Aktivierung' : 'Activation'}: <strong>{activation.state}</strong> – {text[de ? 0 : 1]}
    {pending && (de ? ' Seit dem letzten Start geändert.' : ' Changed since last start.')}
  </p>;
}

export function ConfigSectionOverview({ sections, de }) {
  const delegated = (sections || []).filter(section => section.managedBy !== 'schema');
  if (!delegated.length) return null;
  return <p>{de ? 'Nicht über dieses Schema bearbeitbar' : 'Not editable through this schema'}: {delegated.map(section => `${section.label} (${(DELEGATED_TEXT[section.managedBy] || DELEGATED_TEXT.planned)[de ? 0 : 1]}, Block ${section.roadmapBlock})`).join(' · ')}</p>;
}

export function ConfigDiffTable({ diff, de }) {
  if (!diff?.length) return <p role="status">{de ? 'Keine Änderungen gegenüber der Datei.' : 'No changes compared to the file.'}</p>;
  const shown = value => value === null || value === undefined ? '—' : value === '' ? '""' : value;
  return <table>
    <thead><tr><th>{de ? 'Einstellung' : 'Setting'}</th><th>{de ? 'Änderung' : 'Change'}</th><th>{de ? 'Vorher' : 'Before'}</th><th>{de ? 'Nachher' : 'After'}</th></tr></thead>
    <tbody>{diff.map(entry => <tr key={entry.name}><td>{entry.name}</td><td>{entry.change}</td><td>{shown(entry.before)}</td><td>{shown(entry.after)}</td></tr>)}</tbody>
  </table>;
}

export function DvarHint({ name, dvars, de }) {
  const row = dvars?.get(name.toLowerCase());
  return row ? <small style={{ alignSelf: 'center', opacity: 0.8 }}>{dvarHint(row, de)}</small> : null;
}

export function InstanceConfigEditor({ instance, request, de }) {
  const [configuration, setConfiguration] = useState(null), [entries, setEntries] = useState([]);
  const [preview, setPreview] = useState(null), [backupId, setBackupId] = useState('');
  const [backups, setBackups] = useState([]);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [message, setMessage] = useState('');
  const mounted = useRef(true), operation = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const active = Boolean(instance.runtime?.pid || instance.runtime?.recoveryBlocked || ['STARTING', 'RUNNING', 'STOPPING'].includes(instance.runtime?.status));
  async function call(suffix = '', method = 'GET', body) {
    const response = await request(`/api/instances/${encodeURIComponent(instance.id)}/config${suffix}`, {
      method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined,
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
    return data.configuration;
  }
  // Phase J desktop run: the activation line kept "STOPPED – changed since last start" after the server had
  // started again. When the run changes, refresh only the activation, so edits in progress stay as they are.
  // The start writes its activation record a few seconds after the process is RUNNING, so an UNKNOWN answer
  // for an active run is asked again (every 3 s, at most 10 times). A refresh skipped during an editor action
  // runs when the action ends (`busy` changes).
  const runKey = `${instance.runtime?.runId || ''}:${instance.runtime?.status || ''}`;
  const loaded = Boolean(configuration);
  const [dvars, setDvars] = useState(null);
  useEffect(() => {
    // Hints only: the editor works without them, so a failed chunk load stays silent.
    if (loaded) loadDvars().then(rows => { if (mounted.current) setDvars(new Map(rows.map(row => [row.n.toLowerCase(), row]))); }).catch(() => {});
  }, [loaded]);
  const [activationRetry, setActivationRetry] = useState(0);
  useEffect(() => { setActivationRetry(0); }, [runKey]);
  useEffect(() => {
    if (!loaded || operation.current) return undefined;
    let cancelled = false, timer = null;
    const refresh = () => call().then(current => {
      if (cancelled || !mounted.current) return;
      setConfiguration(previous => previous ? { ...previous, activation: current.activation } : previous);
      if (current.activation?.state === 'UNKNOWN' && active && activationRetry < 10) timer = setTimeout(() => { if (!cancelled) setActivationRetry(count => count + 1); }, 3000);
    }).catch(() => { /* the next manual load shows the error */ });
    refresh();
    return () => { cancelled = true; if (timer) clearTimeout(timer); };
  }, [runKey, loaded, activationRetry, busy]); // eslint-disable-line react-hooks/exhaustive-deps
  async function action(kind) {
    if (operation.current) return;
    operation.current = true; setBusy(true); setError(''); setMessage('');
    try {
      if (kind === 'load') {
        const current = await call();
        const listResponse = await request(`/api/instances/${encodeURIComponent(instance.id)}/config/backups`);
        const listing = await listResponse.json();
        if (!listResponse.ok) throw new Error(listing.error || `HTTP ${listResponse.status}`);
        if (!mounted.current) return;
        setConfiguration(current); setEntries(current.entries); setPreview(null); setBackups(listing.backups || []); setBackupId('');
      } else if (kind === 'preview') {
        const checked = await call('/preview', 'POST', { expectedSha256: configuration.sha256, entries });
        if (mounted.current) setPreview(checked);
      } else {
        const result = kind === 'restore'
          ? await call('/restore', 'POST', { expectedSha256: configuration.sha256, backupId })
          : await call('', 'PUT', { expectedSha256: configuration.sha256, entries });
        const current = await call();
        const listResponse = await request(`/api/instances/${encodeURIComponent(instance.id)}/config/backups`);
        const listing = await listResponse.json();
        if (!listResponse.ok) throw new Error(listing.error || `HTTP ${listResponse.status}`);
        if (!mounted.current) return;
        setConfiguration(current); setEntries(current.entries); setPreview(null);
        setBackups(listing.backups || []);
        if (result.backupId) setBackupId(result.backupId);
        setMessage(de ? 'Datei übernommen und geprüft. Server wird nicht automatisch gestartet.' : 'File applied and verified. Server is not started automatically.');
      }
    } catch (failure) { if (mounted.current) { setError(failure.message); setPreview(null); } }
    finally { operation.current = false; if (mounted.current) setBusy(false); }
  }
  function edit(next) { setEntries(next); setPreview(null); setMessage(''); }
  const available = Object.entries(configuration?.schema || {}).filter(([name, schema]) => !schema.managed && !entries.some(entry => entry.name === name));
  return <details style={{ marginTop: 12 }} data-unsaved={(configuration && JSON.stringify(entries) !== JSON.stringify(configuration.entries)) || undefined}>
    <summary>{de ? 'Instanzkonfiguration – Schema / Backup / Restore' : 'Instance configuration – schema / backup / restore'}</summary>
    <p>{de ? 'Vorprüfen → Vergleich prüfen → Backup und Übernahme → Dateiprüfung. Änderungen nur bei gestopptem Server; Aktivierung beim nächsten Start.' : 'Preview → review diff → backup and apply → file verification. Changes require a stopped server; activation on next start.'}</p>
    <button disabled={busy} onClick={() => action('load')}>{de ? 'Datei laden / aktualisieren' : 'Load / refresh file'}</button>
    {error && <p role="alert">{error}</p>}
    {message && <p role="status">{message}</p>}
    {configuration && <>
      <ConfigActivationStatus activation={configuration.activation} de={de}/>
      <ConfigSectionOverview sections={configuration.sections} de={de}/>
      {configuration.valid === false && <p role="alert">{de ? 'Aktuelle Konfiguration ist beschädigt oder nicht schema-konform. Nur aus einer geprüften Sicherung wiederherstellen.' : 'Current configuration is damaged or outside the schema. Restore a verified backup.'}</p>}
      <p style={{ overflowWrap: 'anywhere' }}>SHA256: {configuration.sha256}</p>
      {(configuration.sections || []).filter(section => entries.some(entry => configuration.schema[entry.name]?.section === section.id)).map(section => <fieldset key={section.id} style={{ marginBottom: 8 }}>
        <legend>{section.label}</legend>
      {entries.map((entry, index) => {
        const schema = configuration.schema[entry.name], disabled = busy || active || schema?.managed;
        if (schema?.section !== section.id) return null;
        return <div key={entry.name} style={{ display: 'flex', gap: 8, marginBottom: 8, flexWrap: 'wrap' }}>
          <label>{entry.name}{schema?.type === 'enum'
            ? <select disabled={disabled} value={entry.value} onChange={event => edit(entries.map((value, position) => position === index ? { ...value, value: event.target.value } : value))}>{schema.values.map(value => <option key={value}>{value}</option>)}</select>
            : <input disabled={disabled} type={schema?.type === 'integer' ? 'number' : 'text'} list={schema?.suggestions ? `suggest-${entry.name}` : undefined} min={schema?.min} max={schema?.max} value={entry.value} onChange={event => edit(entries.map((value, position) => position === index ? { ...value, value: event.target.value } : value))}/>}{schema?.suggestions && <datalist id={`suggest-${entry.name}`}>{schema.suggestions.map(value => <option key={value} value={value}/>)}</datalist>}</label>
          <DvarHint name={entry.name} dvars={dvars} de={de}/>
          {!schema?.managed && <button disabled={busy || active} onClick={() => edit(entries.filter((_, position) => position !== index))}>{de ? 'Entfernen' : 'Remove'}</button>}
        </div>;
      })}
      </fieldset>)}
      {dvars && <p><small>{de ? 'Angaben neben den Feldern: CoD4x-Quelle bzw. Originalspiel. Der eingesetzte Server kann abweichen; die Vorprüfung entscheidet.' : 'Notes next to the fields: CoD4x source or stock game. Your server build may differ; the preview decides.'}</small></p>}
      <label>{de ? 'Einstellung ergänzen' : 'Add setting'}<select disabled={busy || active} value="" onChange={event => {
        const name = event.target.value, schema = configuration.schema[name];
        if (schema) edit([...entries, { command: 'set', name, value: schema.type === 'enum' ? schema.values[0] : schema.type === 'integer' ? String(schema.min) : schema.suggestions ? schema.suggestions[0] : '' }]);
      }}><option value="">—</option>{available.map(([name, schema]) => <option key={name} value={name}>{schema.section} / {name}</option>)}</select></label>
      <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
        <button disabled={busy || active || configuration.valid === false} onClick={() => action('preview')}>{de ? 'Vorprüfen / Vergleich' : 'Preview / diff'}</button>
        <button disabled={busy || active || !preview?.valid || !preview.diff.length} onClick={() => action('apply')}>{de ? 'Backup + Übernehmen + Prüfen' : 'Backup + apply + verify'}</button>
      </div>
      {preview && <ConfigDiffTable diff={preview.diff} de={de}/>}
      <label>{de ? 'Geprüfte Sicherung auswählen' : 'Select verified backup'}<select disabled={busy || active} value={backupId} onChange={event => setBackupId(event.target.value)}>
        <option value="">—</option>
        {backups.map(backup => <option key={backup.id} value={backup.id} disabled={!backup.valid}>{backup.valid ? backup.createdAt : (de ? 'BESCHÄDIGT – gesperrt' : 'CORRUPT – blocked')} · {backup.id}</option>)}
      </select></label>
      <button disabled={busy || active || !backupId} onClick={() => action('restore')}>{de ? 'Mit Sicherheitskopie wiederherstellen' : 'Restore with safety snapshot'}</button>
    </>}
  </details>;
}
