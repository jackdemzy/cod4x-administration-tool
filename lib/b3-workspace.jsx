import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { Skeleton } from './ui-kit.jsx';
import { useSelectedInstance } from './instance-context.mjs';

// B3 main menu item (2026-12-09): one page for everything B3, with an instance selector and
// sub-items, instead of collapsed blocks in every instance card on the Runtime page.
// The panels stay own chunks and load with their sub-item.
const lazyPanel = (load, name) => lazy(() => load().then(module => ({ default: module[name] })));
const InstanceB3Runtime = lazyPanel(() => import('./instance-b3-runtime.jsx'), 'InstanceB3Runtime');
const B3RuntimeView = lazyPanel(() => import('./instance-b3-runtime.jsx'), 'B3RuntimeView');
const InstanceB3Integration = lazyPanel(() => import('./instance-b3-integration.jsx'), 'InstanceB3Integration');
const InstanceB3Database = lazyPanel(() => import('./instance-b3-database.jsx'), 'InstanceB3Database');
const InstanceB3Admin = lazyPanel(() => import('./instance-b3-admin.jsx'), 'InstanceB3Admin');
const B3DependencyPanel = lazyPanel(() => import('./b3-dependency-panel.jsx'), 'B3DependencyPanel');

const T = { surface: 'var(--surface,#0b120f)', code: 'var(--card,#101915)', border: 'var(--border,#26382f)', accent: 'var(--accent,#6bc47b)', accentDim: 'var(--accent-dim,#12271a)', text: 'var(--text,#e5eee8)', muted: 'var(--muted,#82938a)', danger: 'var(--danger,#d45c5c)' };

export const B3_SECTIONS = [
  ['overview', 'Übersicht', 'Overview'],
  ['manager', 'Manager', 'Manager'],
  ['plugins', 'Plugins', 'Plugins'],
  ['integration', 'CoD4x-Verbindung', 'CoD4x connection'],
  ['database', 'Datenbank', 'Database'],
  ['admin', 'Administration', 'Administration'],
];

// Setup path shown on the overview; each step opens its sub-item.
export const B3_STEPS = [
  ['overview', 'Abhängigkeiten: Python-2.7-Interpreter und eBc-B3-Verzeichnis eintragen und prüfen (unten auf dieser Seite).', 'Dependencies: enter and check the Python 2.7 interpreter and the eBc-B3 directory (below on this page).'],
  ['integration', 'CoD4x-Verbindung: b3hide einschalten, damit B3-Befehle im Chat ausgeblendet werden.', 'CoD4x connection: turn on b3hide so B3 commands are hidden in chat.'],
  ['database', 'Datenbank: MySQL/MariaDB-Zugang speichern, Verbindung testen und das Schema anlegen.', 'Database: save the MySQL/MariaDB login, test the connection and create the schema.'],
  ['plugins', 'Plugins: gewünschte Plugins aktivieren, eigene Dateien prüfen und freigeben.', 'Plugins: enable the plugins you want, check and approve your own files.'],
  ['manager', 'Manager: B3 starten und Status, Logs und Diagnose ansehen.', 'Manager: start B3 and look at status, logs and diagnosis.'],
];

const tabButton = active => ({ background: active ? T.accentDim : T.surface, border: `1px solid ${active ? T.accent : T.border}`, color: active ? T.accent : T.muted, borderRadius: 6, padding: '7px 12px', fontSize: 12, cursor: 'pointer', fontFamily: 'inherit' });
const box = { background: T.surface, border: `1px solid ${T.border}`, borderRadius: 7, padding: 18, marginBottom: 14 };

// Current B3 process state of one instance (read-only).
function B3Status({ instance, request, de }) {
  const [b3, setB3] = useState(null), [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    // A new instance starts clean: no error or state of the previous one stays on screen.
    setB3(null); setError('');
    (async () => {
      try {
        const response = await request(`/api/instances/${encodeURIComponent(instance.id)}/b3`);
        const data = await response.json();
        if (!response.ok) throw new Error(data.code || data.error || `HTTP ${response.status}`);
        if (live) setB3(data.b3);
      } catch (failure) { if (live) setError(failure.message); }
    })();
    return () => { live = false; };
  }, [instance.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (error) return <p role="alert" style={{ color: T.danger }}>{error}</p>;
  if (!b3) return <p role="status" style={{ color: T.muted }}>{de ? 'B3-Status wird gelesen …' : 'Reading B3 status …'}</p>;
  return <Suspense fallback={null}><B3RuntimeView b3={{ ...b3, output: '' }} de={de}/></Suspense>;
}

export function B3Overview({ instance, request, de, onSection }) {
  return <>
    <div style={box}>
      <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 10 }}>{de ? 'So richtest du B3 ein' : 'How to set up B3'}</div>
      <ol style={{ margin: 0, paddingLeft: 20, display: 'grid', gap: 6 }}>
        {B3_STEPS.map(([section, german, english], index) => <li key={index} style={{ fontSize: 12 }}>
          {de ? german : english}{section !== 'overview' && <> <button type="button" onClick={() => onSection(section)} style={{ ...tabButton(false), padding: '2px 8px', fontSize: 12.5 }}>{de ? 'Öffnen' : 'Open'}</button></>}
        </li>)}
      </ol>
    </div>
    {instance && <div style={box}>
      <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 10 }}>{de ? `B3-Prozess · ${instance.name}` : `B3 process · ${instance.name}`}</div>
      <B3Status instance={instance} request={request} de={de}/>
    </div>}
    <div style={box}><Suspense fallback={<Skeleton label={de ? 'Bereich wird geladen …' : 'Loading section …'} />}><B3DependencyPanel de={de} request={request} embedded/></Suspense></div>
  </>;
}

export function B3Workspace({ request, de, onOpenTab = () => {}, initialInstances = null, initialSection = 'overview', initialInstanceId = '' }) {
  const [instances, setInstances] = useState(initialInstances), [stored, setStored] = useSelectedInstance(), [preset, setPreset] = useState(initialInstanceId);
  const selected = preset || stored, setSelected = id => { setPreset(''); setStored(id); };
  const [section, setSection] = useState(initialSection), [error, setError] = useState('');
  const generation = useRef(0);
  async function load() {
    const current = ++generation.current;
    setError('');
    try {
      const response = await request('/api/instances');
      const data = await response.json();
      if (current !== generation.current) return;
      if (!response.ok) throw new Error(data.code || data.error || `HTTP ${response.status}`);
      setInstances(data.instances || []);
    } catch (failure) { if (current === generation.current) setError(failure.message); }
  }
  useEffect(() => { if (!initialInstances) void load(); return () => { generation.current++; }; }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const list = instances || [];
  const instance = list.find(entry => entry.id === selected) || list[0] || null;
  const props = instance ? { instance, request, de, embedded: true } : null;
  const key = instance ? `${section}:${instance.id}` : section;
  return <div className="b3-page">
    <div style={{ ...box, display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
      <label style={{ fontSize: 12 }}>{de ? 'Serverinstanz' : 'Server instance'}{' '}
        <select value={instance?.id || ''} disabled={!list.length} onChange={event => setSelected(event.target.value)} style={{ background: T.code, color: T.text, border: `1px solid ${T.border}`, borderRadius: 5, padding: '5px 8px' }}>
          {list.map(entry => <option key={entry.id} value={entry.id}>{entry.name} · {entry.id} · UDP {entry.port}</option>)}
        </select>
      </label>
      <button type="button" onClick={() => void load()} style={tabButton(false)}>{de ? 'Aktualisieren' : 'Refresh'}</button>
      <span style={{ color: T.muted, fontSize: 12.5 }}>{de ? 'B3 für Server auf Linux-Hosts (Datenbank, Administration) findest du unter Remote Linux.' : 'B3 for servers on Linux hosts (database, administration) is under Remote Linux.'}</span>
    </div>
    {error && <p role="alert" style={{ color: T.danger }}>{error}</p>}
    {instances && !list.length && <div role="status" style={box}>
      <p style={{ marginTop: 0 }}>{de ? 'Noch keine Serverinstanz. B3 läuft immer zu einer Instanz: lege zuerst unter Runtime eine an.' : 'No server instance yet. B3 always runs for an instance: create one under Runtime first.'}</p>
      <button type="button" onClick={() => onOpenTab('runtime')} style={tabButton(true)}>{de ? 'Runtime öffnen' : 'Open Runtime'}</button>
    </div>}
    <div role="tablist" aria-label={de ? 'B3-Bereiche' : 'B3 sections'} style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 14 }}>
      {B3_SECTIONS.map(([id, german, english]) => <button key={id} type="button" role="tab" aria-selected={section === id} onClick={() => setSection(id)} style={tabButton(section === id)}>{de ? german : english}</button>)}
    </div>
    <div role="tabpanel" aria-label={(B3_SECTIONS.find(([id]) => id === section) || [])[de ? 1 : 2]}>
      <Suspense fallback={<Skeleton label={de ? 'Bereich wird geladen …' : 'Loading section …'} />}>
        {section === 'overview' && <B3Overview instance={instance} request={request} de={de} onSection={setSection}/>}
        {props && section !== 'overview' && <div style={box}>
          {section === 'manager' && <InstanceB3Runtime key={key} {...props}/>}
          {section === 'plugins' && <>
            <p style={{ marginTop: 0, fontSize: 12 }}>{de ? 'Die B3-Plugins aller Server findest du im Menüpunkt Plugins.' : 'The B3 plugins of all servers are under the Plugins menu item.'}</p>
            <button type="button" onClick={() => onOpenTab('plugins', instance.id, 'b3')} style={tabButton(true)}>{de ? 'Plugins → B3 öffnen' : 'Open Plugins → B3'}</button>
          </>}
          {section === 'integration' && <InstanceB3Integration key={key} {...props}/>}
          {section === 'database' && <InstanceB3Database key={key} {...props}/>}
          {section === 'admin' && <InstanceB3Admin key={key} {...props}/>}
        </div>}
      </Suspense>
    </div>
  </div>;
}
