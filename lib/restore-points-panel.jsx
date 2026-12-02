import { useState } from 'react';
import { COD4X_SERVER_VERSIONS, DEFAULT_COD4X_VERSION, normalizeCod4xVersion } from './component-versions.mjs';

// Block 21 (4.18.27): restore points of one subject (a local instance or the standard server).
// basePath: "/api/instances/<id>" or "/api/runtime". Server error text is never shown, only a fixed
// message and the code. The B3 database is only reset with the checkbox and the exact confirmation text.
export const B3_DATABASE_CONFIRMATION = 'RESET B3 DATABASE';
const text = (de, german, english) => (de ? german : english);
const MESSAGES = {
  RECOVERY_REQUIRED: ['Ein Rollback ist gescheitert. Bitte einen Wiederherstellungspunkt einspielen; bis dahin startet nichts.', 'A rollback failed. Restore a point; until then nothing starts.'],
  RESTORE_POINT_CODE_PERMISSION: ['Dieser Punkt bringt Code zurück (Plugins, Core oder eigene B3-Plugins). Das darf nur ein Administrator.', 'This point brings code back (plugins, core or custom B3 plugins). Only an administrator may do that.'],
  RESTORE_POINT_CONFIRMATION_REQUIRED: ['Für die B3-Datenbank muss der Bestätigungstext genau eingegeben werden.', 'For the B3 database the confirmation text must be typed exactly.'],
  RESTORE_POINT_INVALID: ['Der Punkt ist beschädigt oder verändert. Es wurde nichts eingespielt.', 'The point is damaged or changed. Nothing was restored.'],
  RESTORE_POINT_NOT_FOUND: ['Diesen Punkt gibt es nicht mehr.', 'This point no longer exists.'],
  RESTORE_POINT_TOO_LARGE: ['Der Punkt wäre größer als 256 MiB.', 'The point would be larger than 256 MiB.'],
  INSTANCE_RUNTIME_BUSY: ['Der Server läuft. Bitte zuerst stoppen.', 'The server is running. Stop it first.'],
  RUNTIME_CONFIGURATION_BUSY: ['Der Standard-Server läuft. Bitte zuerst stoppen.', 'The standard server is running. Stop it first.'],
  B3_RUNNING: ['B3 läuft. Bitte zuerst stoppen.', 'B3 is running. Stop it first.'],
  // Debug pass 4.18.31 (B6): a point with the B3 database needs Python and a database setup.
  B3_PYTHON_NOT_CONFIGURED: ['Für einen Punkt mit B3-Datenbank muss Python 2.7 unter „B3-Abhängigkeiten“ eingerichtet sein.', 'A point with the B3 database needs Python 2.7 set up under “B3 dependencies”.'],
  B3_DATABASE_NOT_CONFIGURED: ['Für diesen Server sind noch keine B3-Datenbank-Einstellungen gespeichert.', 'No B3 database settings are saved for this server yet.'],
  VAULT_LOCKED: ['Der Zugangsdaten-Tresor ist gesperrt. Bitte zuerst entsperren.', 'The credential vault is locked. Unlock it first.'],
};
const ACTIONS = {
  'config.change': ['Konfiguration', 'Configuration'], 'plugin.change': ['Plugins', 'Plugins'], 'b3.plugin.change': ['B3-Plugins', 'B3 plugins'],
  'b3.migration': ['B3-Migration', 'B3 migration'], 'core.change': ['Core / Update', 'Core / update'], 'restore.safety': ['Sicherung vor Wiederherstellung', 'Safety before restore'], manual: ['Manuell', 'Manual'],
};
const size = bytes => (Number.isFinite(bytes) ? (bytes > 1048576 ? `${(bytes / 1048576).toFixed(1)} MiB` : `${Math.ceil(bytes / 1024)} KiB`) : '–');

export function RestorePointsPanel({ de, basePath, request, allowB3Database = false }) {
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState(null);
  const [chosen, setChosen] = useState(null);
  const [database, setDatabase] = useState(false);
  const [confirmation, setConfirmation] = useState('');
  const call = async (suffix, body) => {
    const response = await request(`${basePath}/restore-points${suffix}`, body === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.ok === false) throw Object.assign(new Error('failed'), { code: typeof data.code === 'string' ? data.code : `HTTP_${response.status}` });
    return data;
  };
  const run = async action => {
    setBusy(true); setError(null); setMessage('');
    try { await action(); } catch (caught) { setError(caught.code || 'FAILED'); } finally { setBusy(false); }
  };
  const load = () => run(async () => setState(await call('')));
  const create = includeB3Database => run(async () => {
    const created = await call('', includeB3Database ? { includeB3Database: true } : {});
    setMessage(text(de, `Punkt angelegt: ${created.pointId}`, `Point created: ${created.pointId}`));
    setState(await call(''));
  });
  const check = point => run(async () => {
    const result = await call(`/${encodeURIComponent(point.pointId)}/integrity`);
    setMessage(result.valid ? text(de, `Punkt ${point.pointId} ist vollständig.`, `Point ${point.pointId} is intact.`) : text(de, `Punkt ${point.pointId} ist beschädigt.`, `Point ${point.pointId} is damaged.`));
  });
  const restore = point => run(async () => {
    if (!window.confirm(text(de, `Punkt ${point.pointId} einspielen? Der aktuelle Stand wird vorher als eigener Punkt gesichert.`, `Restore point ${point.pointId}? The current state is kept as a point first.`))) return;
    const body = database ? { includeB3Database: true, confirmation } : {};
    const result = await call(`/${encodeURIComponent(point.pointId)}/restore`, body);
    setMessage(text(de, `Eingespielt: ${result.restored.join(', ') || '–'}. Sicherung davor: ${result.safetyPointId}.`, `Restored: ${result.restored.join(', ') || '–'}. Safety point: ${result.safetyPointId}.`));
    setChosen(null); setDatabase(false); setConfirmation('');
    setState(await call(''));
  });
  const label = action => text(de, ...(ACTIONS[action] || [action || '–', action || '–']));
  const known = error && MESSAGES[error];
  return <details style={{ marginTop: 8 }}>
    <summary>{text(de, 'Wiederherstellungspunkte', 'Restore points')}</summary>
    <p role="note">{text(de, 'Vor jeder Änderung an Konfiguration, Plugins, B3 oder Core wird automatisch ein Punkt angelegt; scheitert die Prüfung danach, wird er sofort wieder eingespielt. Spieler-, Log- und Kartendaten gehören nicht dazu.', 'Before each change of configuration, plugins, B3 or core a point is created automatically; if the check afterwards fails, it is put back at once. Player data, logs and maps are not part of it.')}</p>
    <button type="button" disabled={busy} onClick={load}>{text(de, 'Laden', 'Load')}</button>
    <button type="button" disabled={busy} onClick={() => create(false)}>{text(de, 'Punkt anlegen', 'Create point')}</button>
    {allowB3Database && <button type="button" disabled={busy} onClick={() => create(true)}>{text(de, 'Punkt mit B3-Datenbank anlegen', 'Create point with B3 database')}</button>}
    {state?.recovery && <p role="alert">{text(de, ...MESSAGES.RECOVERY_REQUIRED)} ({state.recovery.pointId})</p>}
    {error && <p role="alert">{known ? text(de, ...known) : text(de, 'Vorgang abgelehnt.', 'Operation refused.')} <code>{error}</code></p>}
    {message && <p role="status">{message}</p>}
    {state && (state.points.length === 0 ? <p>{text(de, 'Noch keine Punkte.', 'No points yet.')}</p> : <table>
      <thead><tr><th>{text(de, 'Zeit', 'Time')}</th><th>{text(de, 'Anlass', 'Cause')}</th><th>{text(de, 'Teile', 'Parts')}</th><th>{text(de, 'Größe', 'Size')}</th><th>{text(de, 'Zustand', 'State')}</th><th /></tr></thead>
      <tbody>{state.points.map(point => <tr key={point.pointId}>
        <td title={point.pointId}>{point.createdAt || point.pointId}</td>
        <td>{label(point.action)}{point.actor ? ` · ${point.actor}` : ''}</td>
        <td>{point.parts.join(', ') || '–'}</td>
        <td>{size(point.totalBytes)}</td>
        <td>{point.valid ? text(de, 'gültig', 'valid') : text(de, 'beschädigt', 'damaged')}</td>
        <td>
          <button type="button" disabled={busy} onClick={() => check(point)}>{text(de, 'Prüfen', 'Check')}</button>
          <button type="button" disabled={busy || !point.valid} onClick={() => { setChosen(point.pointId); setDatabase(false); setConfirmation(''); }}>{text(de, 'Wiederherstellen …', 'Restore …')}</button>
          {chosen === point.pointId && <div>
            {point.parts.includes('b3mysql') && <>
              <label><input type="checkbox" checked={database} onChange={event => setDatabase(event.target.checked)} disabled={busy} /> {text(de, 'Auch die B3-Datenbank zurücksetzen (alle Änderungen seit dem Punkt gehen verloren)', 'Also reset the B3 database (all changes since the point are lost)')}</label>
              {database && <label> {text(de, `Zum Bestätigen „${B3_DATABASE_CONFIRMATION}“ eingeben:`, `Type “${B3_DATABASE_CONFIRMATION}” to confirm:`)} <input type="text" value={confirmation} onChange={event => setConfirmation(event.target.value)} disabled={busy} autoComplete="off" /></label>}
            </>}
            <button type="button" disabled={busy || (database && confirmation !== B3_DATABASE_CONFIRMATION)} onClick={() => restore(point)}>{text(de, 'Jetzt einspielen', 'Restore now')}</button>
            <button type="button" disabled={busy} onClick={() => setChosen(null)}>{text(de, 'Abbrechen', 'Cancel')}</button>
          </div>}
        </td>
      </tr>)}</tbody>
    </table>)}
  </details>;
}

// Package files of the core (Steam libraries, xbase/jcod4x .iwd, cod4x_patchv2.ff). Open by default
// while some are missing; the import takes the extracted CoD4x server package folder or its zip.
export function InstanceCoreSupport({ de, instance, request }) {
  const support = instance.coreSupport;
  const [source, setSource] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  if (!support) return null;
  const submit = async event => {
    event.preventDefault(); setBusy(true); setResult(null);
    try {
      const response = await request(`/api/instances/${encodeURIComponent(instance.id)}/core/support`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ source }) });
      const data = await response.json().catch(() => ({}));
      setResult(response.ok ? { ok: true, imported: data.imported?.length || 0, missing: Array.isArray(data.missing) ? data.missing : [] } : { ok: false, code: typeof data.code === 'string' ? data.code : data.permission ? 'PERMISSION_DENIED' : `HTTP_${response.status}` });
    } catch { setResult({ ok: false, code: 'NETWORK' }); } finally { setBusy(false); }
  };
  const missing = result?.ok ? result.missing : support.missing || [];
  return <details style={{ marginTop: 8 }} open={!support.complete}>
    <summary>{text(de, 'Core-Dateien', 'Core files')} · {missing.length ? text(de, `${missing.length} fehlen`, `${missing.length} missing`) : text(de, 'vollständig', 'complete')}</summary>
    {missing.length > 0 && <p role="alert">{text(de, 'Im Core-Ordner fehlen Dateien aus dem CoD4x-Serverpaket. Ohne sie lädt der Server keine Steam-Anbindung und nicht cod4x_patchv2.ff, Spieler können dann scheitern:', 'Files of the CoD4x server package are missing in the core folder. Without them the server has no Steam support and no cod4x_patchv2.ff, and players can fail to join:')} <code>{missing.join(', ')}</code></p>}
    <form onSubmit={submit}>
      <label>{text(de, 'Serverpaket (entpackter Ordner oder ZIP)', 'Server package (extracted folder or zip)')} <input type="text" value={source} onChange={event => setSource(event.target.value)} disabled={busy} autoComplete="off" placeholder={instance.platform === 'linux' ? '/home/cod4x/cod4x_server-linux_21.2.zip' : 'C:\\Downloads\\cod4x_server-windows_21.2.zip'} /></label>
      <button type="submit" disabled={busy || !source}>{text(de, 'Dateien übernehmen', 'Import files')}</button>
    </form>
    <p className="muted">{text(de, 'Übernommen werden nur die Paketdateien, nie die Server-EXE. Beim nächsten Start kopiert CONTROL die Spieldateien in den Ordner dieser Instanz.', 'Only the package files are taken, never the server executable. At the next start CONTROL copies the game files into this instance folder.')}</p>
    {result && (result.ok ? <p role="status">{text(de, `${result.imported} Dateien übernommen. Wirksam nach dem nächsten Start.`, `${result.imported} files imported. Takes effect at the next start.`)}</p>
      : <p role="alert">{text(de, 'Übernahme abgelehnt.', 'Import refused.')} <code>{result.code}</code></p>)}
  </details>;
}

// Local core change (admin only, server.code): with a restore point and rollback when the check fails.
export function InstanceCoreChange({ de, instance, request }) {
  const [executablePath, setExecutablePath] = useState(instance.serverCore?.executablePath || '');
  const [version, setVersion] = useState(normalizeCod4xVersion(instance.serverCore?.version || DEFAULT_COD4X_VERSION));
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const submit = async event => {
    event.preventDefault(); setBusy(true); setResult(null);
    try {
      const response = await request(`/api/instances/${encodeURIComponent(instance.id)}/core`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ executablePath, version }) });
      const data = await response.json().catch(() => ({}));
      setResult(response.ok ? { ok: true, version: data.serverCore?.version } : { ok: false, code: typeof data.code === 'string' ? data.code : data.permission ? 'PERMISSION_DENIED' : `HTTP_${response.status}` });
    } catch { setResult({ ok: false, code: 'NETWORK' }); } finally { setBusy(false); }
  };
  return <details style={{ marginTop: 8 }}>
    <summary>{text(de, 'Core wechseln', 'Change core')}</summary>
    <form onSubmit={submit}>
      <label>{text(de, 'Pfad zur Core-Datei', 'Core file path')} <input type="text" value={executablePath} onChange={event => setExecutablePath(event.target.value)} disabled={busy} autoComplete="off" /></label>
      <label> Version <select value={version} onChange={event => setVersion(event.target.value)} disabled={busy}>{COD4X_SERVER_VERSIONS.map(item => <option key={item} value={item}>{item}</option>)}</select></label>
      <button type="submit" disabled={busy || !executablePath}>{text(de, 'Core wechseln (nur gestoppt)', 'Change core (stopped only)')}</button>
    </form>
    {result && (result.ok ? <p role="status">{text(de, `Core gewechselt (Version ${result.version}). Der alte Stand liegt als Wiederherstellungspunkt bereit.`, `Core changed (version ${result.version}). The old state is kept as a restore point.`)}</p>
      : <p role="alert">{text(de, 'Core-Wechsel abgelehnt.', 'Core change refused.')} <code>{result.code}</code></p>)}
  </details>;
}
