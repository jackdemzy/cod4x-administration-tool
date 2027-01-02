import { useEffect, useState } from 'react';
import { PathPicker } from './path-picker.jsx';

// 4 steps: where, name/version/port, your CoD4 installation (game files are copied, never downloaded), progress.
const NAME = /^[A-Za-z][A-Za-z0-9-]{0,47}$/;
const box = { border: '1px solid var(--border,#2a3a4d)', borderRadius: 8, padding: 14, marginBottom: 12 };
const btn = { background: 'transparent', color: 'inherit', border: '1px solid var(--border,#2a3a4d)', borderRadius: 5, padding: '7px 12px', cursor: 'pointer', fontSize: 13 };
const field = { background: 'var(--input,#0b1118)', color: 'inherit', border: '1px solid var(--border,#2a3a4d)', borderRadius: 5, padding: '7px 9px', fontSize: 13 };

export function NewServerWizard({ request, de, versions = [], onDone = () => {}, onClose = () => {}, initialStep = 1 }) {
  const [step, setStep] = useState(initialStep);
  const [parentFolder, setParent] = useState(''), [name, setName] = useState('public-02'), [port, setPort] = useState(28960);
  const [version, setVersion] = useState(versions[versions.length - 1] || ''), [source, setSource] = useState('');
  const [found, setFound] = useState([]), [coreDownload, setCoreDownload] = useState({}), [coreSource, setCoreSource] = useState(''), [coreMode, setCoreMode] = useState('folder'), [packageSource, setPackageSource] = useState(''), [modSources, setModSources] = useState([]), [modPick, setModPick] = useState(''), [botWarfare, setBotWarfare] = useState(false), [botPrefix, setBotPrefix] = useState(true), [mods, setMods] = useState(true), [maps, setMaps] = useState(true);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [result, setResult] = useState(null), [log, setLog] = useState([]);
  useEffect(() => {
    let live = true;
    (async () => {
      try { const r = await request('/api/new-server/detect'), d = await r.json(); if (live && r.ok) { setFound(d.installations || []); setCoreDownload(d.coreDownload || {}); if (Object.values(d.coreDownload || {}).some(Boolean)) setCoreMode('download'); if (d.installations?.[0]) setSource(prev => prev || d.installations[0].path); } } catch { /* optional */ }
    })();
    return () => { live = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const L = (a, b) => (de ? a : b);
  const nameOk = NAME.test(name), portOk = Number.isInteger(Number(port)) && Number(port) >= 1024 && Number(port) <= 65535;
  const canNext = step === 1 ? Boolean(parentFolder) : step === 2 ? nameOk && portOk && Boolean(version) && (coreMode === 'download' ? Boolean(coreDownload[version]) : Boolean(coreSource)) : step === 3 ? Boolean(source) : false;
  async function create() {
    setStep(4); setBusy(true); setError(''); setLog([]);
    try {
      const r = await request('/api/instances/new-from-scratch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ parentFolder, name, port: Number(port), cod4x: version, coreSource: coreMode === 'folder' ? coreSource : '', packageSource, modSources, botWarfare, botPrefix, baseGameSource: source, copyMods: mods, copyUsermaps: maps }) });
      const d = await r.json();
      setLog(d.log || []);
      if (!r.ok) throw new Error(d.error || d.code || `HTTP ${r.status}`);
      setResult(d); onDone(d);
    } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  }
  return <section style={box} aria-label={L('Neuen Server erstellen', 'Create a new server')}>
    <h3 style={{ margin: '0 0 10px' }}>{L('Neuen Server erstellen', 'Create a new server')} · {L('Schritt', 'Step')} {step}/4</h3>
    {step === 1 && <div><p>{L('Wähle den Ordner, in dem der neue Server-Ordner angelegt wird.', 'Choose the folder in which the new server folder is created.')}</p>
      <PathPicker request={request} de={de} kind="dir" label={L('Übergeordneter Ordner', 'Parent folder')} value={parentFolder} onChange={setParent}/></div>}
    {step === 2 && <div style={{ display: 'grid', gap: 10 }}>
      <label>{L('Name (Ordner und Server-ID)', 'Name (folder and server ID)')} <input style={field} value={name} onChange={e => setName(e.target.value)} aria-invalid={!nameOk}/></label>
      {!nameOk && <div role="alert" style={{ color: 'var(--danger,#e5484d)', fontSize: 12 }}>{L('Mit Buchstabe beginnen, dann Buchstaben, Ziffern und - (max. 48 Zeichen).', 'Start with a letter, then letters, digits and - only (max 48 characters).')}</div>}
      <label>CoD4x <select style={field} value={version} onChange={e => setVersion(e.target.value)}>{[...versions].reverse().map(v => <option key={v}>{v}</option>)}</select></label>
      <div role="group" aria-label={L('Core-Quelle', 'Core source')} style={{ display: 'grid', gap: 6 }}>
        <label><input type="radio" name="core-source" disabled={!coreDownload[version]} checked={coreMode === 'download'} onChange={() => setCoreMode('download')}/> {L('Core herunterladen', 'Download the core')}{!coreDownload[version] && <small> ({L('auf diesem Server nicht eingerichtet', 'not configured on this server')})</small>}</label>
        <label><input type="radio" name="core-source" checked={coreMode === 'folder'} onChange={() => setCoreMode('folder')}/> {L('Vorhandenen Core-Ordner verwenden (wird kopiert)', 'Use an existing core folder (copied)')}</label>
        {coreMode === 'folder' && <PathPicker request={request} de={de} kind="dir" label={L('Core-Ordner', 'Core folder')} value={coreSource} onChange={setCoreSource}/>}</div>
      <PathPicker request={request} de={de} kind="dir" label={L('Paketdateien (optional, Ordner mit main und zone des CoD4x-Serverpakets)', 'Package files (optional, folder with main and zone of the CoD4x server package)')} value={packageSource} onChange={setPackageSource}/>
      <label><input type="checkbox" checked={botWarfare} onChange={e => setBotWarfare(e.target.checked)}/> {L('Bot Warfare v2.2.0 herunterladen (offizielles Release, SHA-256 geprüft)', 'Download Bot Warfare v2.2.0 (official release, SHA-256 verified)')}</label>
      {botWarfare || modSources.length ? <label><input type="checkbox" checked={botPrefix} onChange={e => setBotPrefix(e.target.checked)}/> {L('Bot-Namen mit [BOT] versehen (CoD4x-Regel für Master-Server)', 'Prefix bot names with [BOT] (CoD4x master-server rule)')}</label> : null}
      <div role="group" aria-label={L('Mods', 'Mods')} style={{ display: 'grid', gap: 6 }}>
        {modSources.map(item => <div key={item}>{item} <button type="button" style={btn} onClick={() => setModSources(modSources.filter(entry => entry !== item))}>{L('Entfernen', 'Remove')}</button></div>)}
        <div style={{ display: 'flex', gap: 6 }}><PathPicker request={request} de={de} kind="dir" label={L('Mod-Ordner hinzufügen (z. B. mp_bots für Bot Warfare)', 'Add a mod folder (e.g. mp_bots for Bot Warfare)')} value={modPick} onChange={setModPick}/>
        <button type="button" style={btn} disabled={!modPick || modSources.includes(modPick)} onClick={() => { setModSources([...modSources, modPick]); setModPick(''); }}>{L('Hinzufügen', 'Add')}</button></div></div>
      <label>{L('UDP-Port', 'UDP port')} <input style={field} type="number" min="1024" max="65535" value={port} onChange={e => setPort(e.target.value)}/></label></div>}
    {step === 3 && <div style={{ display: 'grid', gap: 10 }}>
      <p>{L('Die CoD4-Spieldateien werden aus deiner eigenen Installation kopiert (nie heruntergeladen, die Quelle bleibt unverändert).', 'The CoD4 game files are copied from your own installation (never downloaded; the source is left unchanged).')}</p>
      {found.length > 0 && <div role="group" aria-label={L('Gefundene Installationen', 'Detected installations')}>{found.map(item => <label key={item.path} style={{ display: 'block' }}><input type="radio" name="cod4-source" checked={source === item.path} onChange={() => setSource(item.path)}/> {item.path} <small>({item.source === 'instance' ? L('von einer Instanz', 'from an instance') : L('Standardpfad', 'default location')})</small></label>)}</div>}
      {found.length === 0 && <div role="status">{L('Keine Installation automatisch gefunden. Wähle den Ordner mit main und zone.', 'No installation found automatically. Choose the folder that contains main and zone.')}</div>}
      <PathPicker request={request} de={de} kind="dir" label={L('CoD4-Installation', 'CoD4 installation')} value={source} onChange={setSource}/>
      <label><input type="checkbox" checked={mods} onChange={e => setMods(e.target.checked)}/> {L('Installierte Mods mitkopieren', 'Copy installed mods')}</label>
      <label><input type="checkbox" checked={maps} onChange={e => setMaps(e.target.checked)}/> {L('Eigene Karten (usermaps) mitkopieren', 'Copy custom maps (usermaps)')}</label></div>}
    {step === 4 && <div>
      {busy && <div role="status">{L('Erstelle den Server: Ordner, Spieldateien kopieren, Core bereitstellen … Das kann einige Minuten dauern.', 'Creating the server: folders, copying game files, setting up the core … this can take a few minutes.')}</div>}
      {error && <div role="alert" style={{ color: 'var(--danger,#e5484d)' }}>{error} {L('Es wurde nichts zurückgelassen.', 'Nothing was left behind.')}</div>}
      {result && <div role="status" style={{ color: 'var(--accent,#3dd68c)' }}>{L('Fertig', 'Done')}: {result.folder} · {result.copiedFiles} {L('Dateien kopiert', 'files copied')}{result.missingSupportFiles?.length > 0 && <div role="alert" style={{ color: 'var(--warn,#e5a50a)' }}>{L('Im Core-Ordner fehlen noch Paketdateien: ', 'Package files still missing: ')}{result.missingSupportFiles.join(', ')}</div>}</div>}
      {log.length > 0 && <pre style={{ maxHeight: 160, overflow: 'auto', fontSize: 12.5 }}>{log.join('\n')}</pre>}</div>}
    <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
      {step > 1 && step < 4 && <button type="button" style={btn} onClick={() => setStep(step - 1)}>{L('Zurück', 'Back')}</button>}
      {step < 3 && <button type="button" style={btn} disabled={!canNext} onClick={() => setStep(step + 1)}>{L('Weiter', 'Next')}</button>}
      {step === 3 && <button type="button" style={btn} disabled={!canNext || busy} onClick={create}>{L('Server erstellen', 'Create server')}</button>}
      {step === 4 && !busy && error && <button type="button" style={btn} onClick={() => setStep(3)}>{L('Zurück', 'Back')}</button>}
      <button type="button" style={btn} disabled={busy} onClick={onClose}>{result ? L('Schließen', 'Close') : L('Abbrechen', 'Cancel')}</button>
    </div>
  </section>;
}
