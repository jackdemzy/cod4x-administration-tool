import { useEffect, useRef, useState } from 'react';
import { PathPicker } from './path-picker.jsx';
import { useSelectedInstance } from './instance-context.mjs';
import { iw4mMessage } from './iw4m-messages.mjs';

// Block 25 (4.19.0): the IW4MAdmin main tab. Pure views take their data as props (tests render them
// without fetching); Iw4mInstance loads the data of one instance and runs the actions.
const T = { surface: 'var(--surface,#0b120f)', code: 'var(--card,#101915)', border: 'var(--border,#26382f)', accent: 'var(--accent,#6bc47b)', accentDim: 'var(--accent-dim,#12271a)', text: 'var(--text,#e5eee8)', muted: 'var(--muted,#82938a)', danger: 'var(--danger,#d45c5c)' };
const box = { background: T.surface, border: `1px solid ${T.border}`, borderRadius: 7, padding: 18, marginBottom: 14 };
const tabButton = active => ({ background: active ? T.accentDim : T.surface, border: `1px solid ${active ? T.accent : T.border}`, color: active ? T.accent : T.muted, borderRadius: 6, padding: '7px 12px', fontSize: 12, cursor: 'pointer', fontFamily: 'inherit' });
export const DOTNET_URL = 'https://dotnet.microsoft.com/download/dotnet/10.0';
export const IW4M_DEFAULT_MASTER = 'master.iw4.zip';

export const IW4M_SECTIONS = [
  ['overview', 'Übersicht', 'Overview'], ['settings', 'Einstellungen', 'Settings'], ['players', 'Spieler', 'Players'],
  ['admins', 'Admins', 'Admins'], ['bans', 'Bans', 'Bans'], ['penalties', 'Strafen', 'Penalties'], ['logs', 'Logs', 'Logs'],
];
const DOTNET_CODES = ['IW4M_DOTNET_MISSING', 'IW4M_DOTNET_INCOMPATIBLE'];
const ROW_LABEL = { dotnet: ['.NET Runtime 10', '.NET Runtime 10'], aspnetcore: ['ASP.NET Core Runtime 10', 'ASP.NET Core Runtime 10'], 'game-log': ['Spiel-Log (g_log, g_logsync)', 'Game log (g_log, g_logsync)'], port: ['Webfront-Port', 'Webfront port'], b3: ['B3 aus', 'B3 off'] };
const say = (code, de) => iw4mMessage(code, de ? 'de' : 'en');

// "master.iw4.zip" unless the settings file names another master.
export function heartbeatHost(status) {
  return typeof status?.heartbeatHost === 'string' && status.heartbeatHost ? status.heartbeatHost : IW4M_DEFAULT_MASTER;
}

// Start always opens the webfront (CONTROL writes Webfront.Enabled true), so the warning follows the installation, not the checkbox.
export function Iw4mExposure({ settings, active, de }) {
  if (!active) return null;
  return <p role="alert" style={{ color: T.danger }}>{de
    ? `Achtung: Die IW4MAdmin-Weboberfläche ist von anderen Rechnern erreichbar (Port ${settings.port}). Anmeldungen laufen ohne HTTPS, außer du nutzt IW4MAdmins SSL-Einstellung oder einen Reverse Proxy. Öffne den Port in der Firewall nur, wenn du das willst, oder trage unter Einstellungen eine Zugriffsliste ein.`
    : `Warning: the IW4MAdmin web page can be reached from other computers (port ${settings.port}). Logins travel without HTTPS unless you use IW4MAdmin's SSL setting or a reverse proxy. Open the port in the firewall only if you want that, or enter an access list under Settings.`}</p>;
}

export function Iw4mDependencies({ dependencies, de }) {
  if (!dependencies) return <p role="status" style={{ color: T.muted }}>{de ? 'Abhängigkeiten konnten nicht geprüft werden.' : 'Dependencies could not be checked.'}</p>;
  return <>
    <table><thead><tr><th>{de ? 'Voraussetzung' : 'Requirement'}</th><th>OK</th><th>{de ? 'Hinweis' : 'Note'}</th></tr></thead>
      <tbody>{dependencies.rows.map(row => <tr key={row.id}>
        <td>{(ROW_LABEL[row.id] || [row.id, row.id])[de ? 0 : 1]}</td><td>{row.ok ? '✓' : '✗'}</td>
        <td>{!row.ok && <>{say(row.code, de)}{DOTNET_CODES.includes(row.code) && <> <a href={DOTNET_URL} target="_blank" rel="noreferrer noopener">{de ? '.NET herunterladen' : 'Download .NET'}</a></>}</>}</td>
      </tr>)}</tbody></table>
  </>;
}

const accountLocked = account => account != null && account.configured == null; // vault locked: state unknown, not missing
export function Iw4mOverview({ status, points = [], de, busy = false, error = null, onAction = () => {}, onRollback = () => {} }) {
  const [chosen, setChosen] = useState(null);
  if (!status) return error
    ? <div><p role="alert" style={{ color: T.danger }}>{say(error, de)}</p><button type="button" disabled={busy} onClick={() => onAction('refresh')}>{de ? 'Erneut versuchen' : 'Retry'}</button></div>
    : <p role="status" style={{ color: T.muted }}>{de ? 'IW4MAdmin-Status wird gelesen …' : 'Reading IW4MAdmin status …'}</p>;
  const { permissions: perm = {}, runtime = {}, health = {} } = status, running = runtime.running === true, unknown = runtime.status === 'UNKNOWN'; // unknown may hide a live process: the service refuses start/install/update
  const problem = ['CRASHED', 'FAILED', 'LOST', 'UNKNOWN'].includes(runtime.status) || health.status === 'DEGRADED';
  return <div>
    {error && <p role="alert" style={{ color: T.danger }}>{say(error, de)}</p>}
    <p role={problem ? 'alert' : 'status'}>IW4MAdmin: <strong>{runtime.status || '–'}</strong> · Health: <strong>{health.status || '–'}</strong> · PID {runtime.pid ?? '–'}</p>
    <p>{status.installed ? (de ? `Installiert: ${status.installedTag}` : `Installed: ${status.installedTag}`) : (de ? 'Nicht installiert.' : 'Not installed.')}
      {status.installed && status.latestTag && status.latestTag !== status.installedTag && <> · {de ? `Neuere Version verfügbar: ${status.latestTag}` : `Newer version available: ${status.latestTag}`}</>}
      {' · '}{de ? 'Konto' : 'Account'}: {status.account?.configured ? (de ? 'hinterlegt' : 'stored') : accountLocked(status.account) ? (de ? 'Tresor gesperrt' : 'vault locked') : (de ? 'fehlt' : 'missing')}</p>
    <Iw4mExposure settings={status.settings} active={status.installed} de={de}/>
    <p role="note">{de
      ? `IW4MAdmin meldet Name, Map und Spielerzahl dieses Servers an ${heartbeatHost(status)}. Das lässt sich nur in IW4MAdmins eigener Konfiguration ändern; CONTROL fasst die Master-Adresse nicht an.`
      : `IW4MAdmin reports this server's name, map and player count to ${heartbeatHost(status)}. This can only be changed in IW4MAdmin's own configuration; CONTROL never touches the master address.`}</p>
    <Iw4mDependencies dependencies={status.dependencies} de={de}/>
    <div>
      {perm.code && !status.installed && <button type="button" disabled={busy || running || unknown} onClick={() => onAction('install')}>{de ? 'Installieren' : 'Install'}</button>}
      {perm.code && status.installed && <button type="button" disabled={busy || running || unknown} onClick={() => onAction('update')}>{de ? 'Aktualisieren' : 'Update'}</button>}
      {perm.manage && <>
        <button type="button" disabled={busy || running || unknown || !status.installed} onClick={() => onAction('start')}>Start</button>
        <button type="button" disabled={busy || !running} onClick={() => onAction('stop')}>Stop</button>
        <button type="button" disabled={busy || !running} onClick={() => onAction('restart')}>Restart</button>
      </>}
      <button type="button" disabled={busy} onClick={() => onAction('refresh')}>{de ? 'Aktualisieren (Status)' : 'Refresh status'}</button>
    </div>
    {perm.code && points.length > 0 && <fieldset style={{ marginTop: 14, border: `1px solid ${T.border}` }}>
      <legend>{de ? 'IW4MAdmin zurücksetzen' : 'Roll back IW4MAdmin'}</legend>
      <p>{de ? 'Stellt Dateien, Datenbank und Eintrag eines Wiederherstellungspunkts gemeinsam wieder her. IW4MAdmin muss dafür gestoppt sein.' : 'Restores the files, the database and the record of a restore point together. IW4MAdmin must be stopped.'}</p>
      <table><tbody>{points.map(point => <tr key={point.pointId}><td>{point.createdAt || point.pointId}</td><td>{point.actor || '–'}</td><td>
        {chosen === point.pointId
          ? <><button type="button" disabled={busy || running} onClick={() => { setChosen(null); onRollback(point.pointId); }}>{de ? 'Wirklich zurücksetzen' : 'Roll back now'}</button><button type="button" onClick={() => setChosen(null)}>{de ? 'Abbrechen' : 'Cancel'}</button></>
          : <button type="button" disabled={busy || running} onClick={() => setChosen(point.pointId)}>{de ? 'Zurücksetzen …' : 'Roll back …'}</button>}
      </td></tr>)}</tbody></table>
    </fieldset>}
  </div>;
}

export function Iw4mSettings({ request, status, environment, de, busy = false, error = null, onSave = () => {}, onSaveAccount = () => {}, onSaveEnvironment = () => {}, initial = {} }) {
  const settings = status?.settings || { enabled: false, port: 1624, whitelist: [] }, perm = status?.permissions || {};
  const [enabled, setEnabled] = useState(initial.enabled ?? settings.enabled);
  const [port, setPort] = useState(String(initial.port ?? settings.port));
  const [whitelist, setWhitelist] = useState(initial.whitelist ?? settings.whitelist.join('\n'));
  const [clientId, setClientId] = useState(''), [password, setPassword] = useState('');
  const [dotnetPath, setDotnetPath] = useState(environment?.dotnetPath || '');
  const canEdit = perm.config === true;
  return <div>
    {error && <p role="alert" style={{ color: T.danger }}>{say(error, de)}</p>}
    <Iw4mExposure settings={{ port: Number(port) || settings.port }} active={status?.installed === true} de={de}/>
    <label><input type="checkbox" checked={enabled} disabled={!canEdit} onChange={event => setEnabled(event.target.checked)}/> {de ? 'IW4MAdmin für diese Instanz aktivieren' : 'Enable IW4MAdmin for this instance'}</label>
    <label>{de ? 'Webfront-Port' : 'Webfront port'} <input type="number" min="1024" max="65535" value={port} disabled={!canEdit} onChange={event => setPort(event.target.value)}/></label>
    <label>{de ? 'Zugriffsliste (eine Adresse oder ein Bereich wie 192.168.1.0/24 pro Zeile; leer = alle)' : 'Access list (one address or range such as 192.168.1.0/24 per line; empty = everyone)'}
      <textarea rows={3} value={whitelist} disabled={!canEdit} onChange={event => setWhitelist(event.target.value)}/></label>
    {canEdit && <button type="button" disabled={busy} onClick={() => onSave({ enabled, port: Number(port), whitelist: whitelist.split('\n').map(line => line.trim()).filter(Boolean) })}>{de ? 'Speichern' : 'Save'}</button>}
    {canEdit && <fieldset style={{ marginTop: 14, border: `1px solid ${T.border}` }}>
      <legend>{de ? 'IW4MAdmin-Konto (Owner)' : 'IW4MAdmin account (Owner)'}</legend>
      <p>{de ? 'Client-ID und Passwort des Owner-Kontos, mit dem CONTROL die Daten liest. Das Passwort wird nur geschrieben, nie angezeigt.' : 'Client ID and password of the Owner account CONTROL reads data with. The password is write-only and never shown.'}</p>
      <p>{status?.account?.configured ? (de ? 'Ein Konto ist im Tresor hinterlegt.' : 'An account is stored in the vault.') : accountLocked(status?.account) ? (de ? 'Der Tresor ist gesperrt; ob ein Konto hinterlegt ist, ist erst nach dem Entsperren sichtbar.' : 'The vault is locked; whether an account is stored shows after unlocking.') : (de ? 'Noch kein Konto hinterlegt.' : 'No account stored yet.')}</p>
      <label>{de ? 'Client-ID' : 'Client ID'} <input type="number" min="1" value={clientId} onChange={event => setClientId(event.target.value)}/></label>
      <label>{de ? 'Passwort' : 'Password'} <input type="password" autoComplete="new-password" value={password} onChange={event => setPassword(event.target.value)}/></label>
      <button type="button" disabled={busy || !clientId || !password} onClick={() => { onSaveAccount({ clientId: Number(clientId), password }); setPassword(''); }}>{de ? 'Konto speichern' : 'Save account'}</button>
      {status?.account?.configured && <button type="button" disabled={busy} onClick={() => window.confirm(de ? 'IW4MAdmin-Konto entfernen? Das gespeicherte Passwort wird gelöscht.' : 'Remove the IW4MAdmin account? The stored password is deleted.') && onSaveAccount(null)}>{de ? 'Konto entfernen' : 'Remove account'}</button>}
    </fieldset>}
    {perm.code && <fieldset style={{ marginTop: 14, border: `1px solid ${T.border}` }}>
      <legend>.NET</legend>
      <div><div>{de ? 'Pfad zu dotnet (leer = automatisch)' : 'Path to dotnet (empty = automatic)'}</div><PathPicker request={request} de={de} kind="file" label={de ? 'Pfad zu dotnet' : 'Path to dotnet'} value={dotnetPath} onChange={setDotnetPath} placeholder={de ? 'Automatisch' : 'Automatic'}/>{dotnetPath && <button type="button" onClick={() => setDotnetPath('')}>{de ? 'Zurücksetzen (automatisch)' : 'Reset (automatic)'}</button>}</div>
      <button type="button" disabled={busy} onClick={() => onSaveEnvironment({ dotnetPath })}>{de ? '.NET-Pfad speichern' : 'Save .NET path'}</button>
    </fieldset>}
    {!canEdit && <p role="note" style={{ color: T.muted }}>{de ? 'Zum Ändern fehlt die Berechtigung „config.manage“.' : 'Changing settings needs the “config.manage” permission.'}</p>}
  </div>;
}

export function Iw4mTable({ kind, rows, de, canUnban = false, unban = null, busy = false, onUnban = () => {}, onUnbanStart = () => {}, onUnbanCancel = () => {} }) {
  const [reason, setReason] = useState('');
  if (!rows) return <p role="status" style={{ color: T.muted }}>{de ? 'Wird geladen …' : 'Loading …'}</p>;
  if (!rows.length) return <p role="status">{de ? 'Keine Einträge.' : 'No entries.'}</p>;
  const player = kind === 'players' || kind === 'admins';
  return <table>
    <thead>{player
      ? <tr><th>ID</th><th>{de ? 'Name' : 'Name'}</th><th>{de ? 'Rang' : 'Level'}</th><th>GUID</th><th>IP</th><th>{de ? 'Zuletzt' : 'Last seen'}</th></tr>
      : <tr><th>ID</th><th>{de ? 'Spieler' : 'Player'}</th><th>{de ? 'Art' : 'Type'}</th><th>{de ? 'Grund' : 'Reason'}</th><th>{de ? 'Verhängt' : 'Issued'}</th><th>{de ? 'Läuft ab' : 'Expires'}</th><th/></tr>}</thead>
    <tbody>{rows.map((row, index) => player
      ? <tr key={`${row.clientId}:${index}`}><td>{row.clientId}</td><td>{row.name}</td><td>{row.level}</td><td>{row.guid}</td><td>{row.ip}</td><td>{row.lastSeen}</td></tr>
      : <tr key={`${row.penaltyId}:${index}`}><td>{row.penaltyId}</td><td>{row.clientName} ({row.clientId})</td><td>{row.type}</td><td>{row.reason}</td><td>{row.issuedAt}</td><td>{row.expiresAt || '–'}</td>
        <td>{canUnban && kind === 'bans' && row.active && (unban === row.clientId
          ? <><input type="text" aria-label={de ? 'Grund' : 'Reason'} value={reason} onChange={event => setReason(event.target.value)}/><button type="button" disabled={busy || !reason.trim()} onClick={() => { onUnban(row.clientId, reason.trim()); setReason(''); }}>{de ? 'Bestätigen' : 'Confirm'}</button><button type="button" onClick={() => { setReason(''); onUnbanCancel(); }}>{de ? 'Abbrechen' : 'Cancel'}</button></>
          : <button type="button" disabled={busy} onClick={() => { setReason(''); onUnbanStart(row.clientId); }}>{de ? 'Ban aufheben' : 'Lift ban'}</button>)}</td></tr>)}</tbody>
  </table>;
}

// One instance: loads the data of the open sub-item and runs the actions.
export function Iw4mInstance({ instance, request, de, section }) {
  const [status, setStatus] = useState(null), [points, setPoints] = useState([]), [environment, setEnvironment] = useState(null);
  const [rows, setRows] = useState(null), [logs, setLogs] = useState(''), [search, setSearch] = useState(''), [submitted, setSubmitted] = useState(''), [unban, setUnban] = useState(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState(null), [fullPage, setFullPage] = useState(false), mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const base = `/api/instances/${encodeURIComponent(instance.id)}/iw4m`;
  async function call(route, options) {
    const response = await request(route, options);
    const data = await response.json();
    if (!response.ok) throw new Error(data.code || data.error || `HTTP ${response.status}`);
    return data;
  }
  const json = (method, body) => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) });
  async function refresh() {
    try {
      const data = await call(base);
      if (!mounted.current) return;
      // Status is published only after the extras arrived, so the settings form mounts once and keeps edits.
      if (data.iw4m.permissions?.config) {
        const [list, env] = await Promise.all([call(`/api/instances/${encodeURIComponent(instance.id)}/restore-points`).catch(() => null), call('/api/iw4m/environment').catch(failure => { if (data.iw4m.permissions?.code) throw failure; return null; }) /* with server.code a failed read must not look like an empty path */]);
        if (!mounted.current) return;
        setPoints((list?.points || []).filter(point => point.action === 'iw4m.change' && point.valid)); setEnvironment(env?.environment ?? null);
      }
      setStatus(data.iw4m);
    } catch (failure) { if (mounted.current) setError(failure.message); }
  }
  async function guarded(action) {
    setBusy(true); setError(null);
    try { await action(); } catch (failure) { if (mounted.current) setError(failure.message); } finally { if (mounted.current) setBusy(false); }
  }
  const PAGE = 25; // the routes' default page size
  async function load(kind = section, text = search, more = false) {
    const offset = more ? (rows?.length ?? 0) : 0;
    const route = { players: `${base}/players?search=${encodeURIComponent(text)}&offset=${offset}&limit=${PAGE}`, admins: `${base}/privileged`, bans: `${base}/bans?offset=${offset}&limit=${PAGE}`, penalties: `${base}/penalties?offset=${offset}&limit=${PAGE}` }[kind];
    if (kind === 'logs') { const data = await call(`${base}/logs`); if (mounted.current) setLogs(`${data.logs.iw4mLog || ''}${data.logs.output ? `\n--- stdout/stderr ---\n${data.logs.output}` : ''}`); return; }
    if (!route || (kind === 'players' && !text.trim())) { if (mounted.current) setRows(kind === 'players' ? [] : null); return; }
    const data = await call(route);
    if (kind === 'players' && !more && mounted.current) setSubmitted(text);
    const page = data.result || [];
    if (mounted.current) { setRows(more ? [...(rows || []), ...page] : page); setFullPage(kind !== 'admins' && page.length === PAGE); }
  }
  useEffect(() => { void refresh(); }, [instance.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setRows(null); setUnban(null); setFullPage(false); if (!['overview', 'settings'].includes(section)) void guarded(() => load(section)); }, [section]); // eslint-disable-line react-hooks/exhaustive-deps
  const action = name => name === 'refresh' ? guarded(refresh) : guarded(async () => { await call(`${base}/${name}`, json('POST')); await refresh(); });
  const perm = status?.permissions || {};
  if (section === 'overview') return <Iw4mOverview status={status} points={points} de={de} busy={busy} error={error} onAction={action} onRollback={pointId => guarded(async () => { await call(`${base}/rollback`, json('POST', { pointId })); await refresh(); })}/>;
  // The form keeps its own state, so it is built only once the saved values have arrived and is rebuilt when they change.
  if (section === 'settings' && !status) return error ? <div><p role="alert" style={{ color: T.danger }}>{say(error, de)}</p><button type="button" disabled={busy} onClick={() => action('refresh')}>{de ? 'Erneut versuchen' : 'Retry'}</button></div> : <p role="status" style={{ color: T.muted }}>{de ? 'Einstellungen werden gelesen …' : 'Reading settings …'}</p>;
  if (section === 'settings') return <Iw4mSettings request={request} key={JSON.stringify([status.settings, perm.config === true ? 'rw' : 'ro'])} status={status} environment={environment} de={de} busy={busy} error={error}
    onSave={settings => guarded(async () => { await call(`${base}/settings`, json('PUT', settings)); await refresh(); })}
    onSaveAccount={account => guarded(async () => { await call(`${base}/account`, json('PUT', { account, expectedSha256: status?.vaultSha256 ?? null })); await refresh(); })}
    onSaveEnvironment={value => guarded(async () => { await call('/api/iw4m/environment', json('PUT', value)); await refresh(); })}/>;
  if (section === 'logs') return <div>{error && <p role="alert" style={{ color: T.danger }}>{say(error, de)}</p>}<button type="button" disabled={busy} onClick={() => guarded(() => load('logs'))}>{de ? 'Neu laden' : 'Reload'}</button><pre aria-label="logs" style={{ maxHeight: 360, overflow: 'auto', whiteSpace: 'pre-wrap' }}>{logs}</pre></div>;
  return <div>
    {error && <p role="alert" style={{ color: T.danger }}>{say(error, de)}</p>}
    {section === 'players' && <form onSubmit={event => { event.preventDefault(); void guarded(() => load('players', search)); }}>
      <label>{de ? 'Spieler suchen (Name)' : 'Search players (name)'} <input type="search" value={search} maxLength={32} onChange={event => setSearch(event.target.value)}/></label>
      <button type="submit" disabled={busy || !search.trim()}>{de ? 'Suchen' : 'Search'}</button></form>}
    <Iw4mTable kind={section} rows={rows} de={de} busy={busy} canUnban={perm.manage === true} unban={unban} onUnbanStart={setUnban} onUnbanCancel={() => setUnban(null)}
      onUnban={(clientId, reason) => guarded(async () => { await call(`${base}/players/${clientId}/unban`, json('POST', { reason })); setUnban(null); await load('bans'); })}/>
    {fullPage && <button type="button" disabled={busy} onClick={() => guarded(() => load(section, submitted, true))}>{de ? 'Mehr laden' : 'Load more'}</button>}
  </div>;
}

// Main tab: instance selector, sub-item bar, one panel per instance and sub-item.
export function Iw4mPanel({ de, request, initialInstances = null, initialSection = 'overview', initialInstanceId = '' }) {
  const [instances, setInstances] = useState(initialInstances), [stored, setStored] = useSelectedInstance(), [preset, setPreset] = useState(initialInstanceId);
  const selected = preset || stored, setSelected = id => { setPreset(''); setStored(id); };
  const [section, setSection] = useState(initialSection), [error, setError] = useState(''), [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (initialInstances) return undefined;
    let live = true;
    (async () => {
      try {
        setError('');
        const response = await request('/api/instances'), data = await response.json();
        if (!response.ok) throw new Error(data.code || data.error || `HTTP ${response.status}`);
        if (live) setInstances(data.instances || []);
      } catch (failure) { if (live) setError(failure.message); }
    })();
    return () => { live = false; };
  }, [attempt]); // eslint-disable-line react-hooks/exhaustive-deps
  const list = instances || [];
  const instance = list.find(entry => entry.id === selected) || list[0] || null;
  return <div className="b3-page">
    <div style={{ ...box, display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
      <label style={{ fontSize: 12 }}>{de ? 'Serverinstanz' : 'Server instance'}{' '}
        <select value={instance?.id || ''} disabled={!list.length} onChange={event => setSelected(event.target.value)}>
          {list.map(entry => <option key={entry.id} value={entry.id}>{entry.name} · {entry.id} · UDP {entry.port}</option>)}
        </select>
      </label>
      <span style={{ color: T.muted, fontSize: 12.5 }}>{de ? 'IW4MAdmin und B3 laufen nicht gleichzeitig auf derselben Instanz.' : 'IW4MAdmin and B3 do not run on the same instance at the same time.'}</span>
    </div>
    {error && <p role="alert" style={{ color: T.danger }}>{error} {!instances && <button type="button" onClick={() => setAttempt(attempt + 1)}>{de ? 'Erneut versuchen' : 'Retry'}</button>}</p>}
    {instances && !list.length && <p role="status" style={box}>{de ? 'Noch keine Serverinstanz. Lege zuerst unter Runtime eine an.' : 'No server instance yet. Create one under Runtime first.'}</p>}
    <div role="tablist" aria-label={de ? 'IW4MAdmin-Bereiche' : 'IW4MAdmin sections'} style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 14 }}>
      {IW4M_SECTIONS.map(([id, german, english]) => <button key={id} type="button" role="tab" aria-selected={section === id} onClick={() => setSection(id)} style={tabButton(section === id)}>{de ? german : english}</button>)}
    </div>
    {instance && <div role="tabpanel" style={box}><Iw4mInstance key={`${section}:${instance.id}`} instance={instance} request={request} de={de} section={section}/></div>}
  </div>;
}

// One line in the instance view: state plus a link to the tab.
export function Iw4mStatusRow({ instance, de, onOpen }) {
  const settings = instance.iw4m;
  return <div style={{ marginTop: 12, fontSize: 12.5, color: T.muted }}>
    {instance.iw4mInstalledTag
      ? (de ? `IW4MAdmin ${instance.iw4mInstalledTag}${settings?.enabled ? ` (aktiv, Port ${settings.port})` : ' (nicht aktiviert)'}.` : `IW4MAdmin ${instance.iw4mInstalledTag}${settings?.enabled ? ` (enabled, port ${settings.port})` : ' (not enabled)'}.`)
      : (de ? 'IW4MAdmin ist hier nicht installiert.' : 'IW4MAdmin is not installed here.')}
    {' '}<button type="button" style={{ padding: '3px 8px' }} onClick={() => onOpen('iw4madmin', instance.id)}>{de ? 'IW4MAdmin öffnen' : 'Open IW4MAdmin'}</button>
  </div>;
}
