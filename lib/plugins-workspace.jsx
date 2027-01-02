import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { Skeleton } from './ui-kit.jsx';
import { useSelectedInstance } from './instance-context.mjs';
import { confirmLeave } from './unsaved.mjs';
import { OFFICIAL_PLUGINS } from './official-plugin-names.mjs';

// Plugins main menu item (2027-01-01): every local server next to each other, one tab per plugin system.
// The matrix only shows state; all changes happen in the per-server panel below it (same routes and checks).
const lazyPanel = (load, name) => lazy(() => load().then(module => ({ default: module[name] })));
const InstancePluginManager = lazyPanel(() => import('./instance-plugin-manager.jsx'), 'InstancePluginManager');

const InstanceB3Plugins = lazyPanel(() => import('./instance-b3-plugins.jsx'), 'InstanceB3Plugins');
const InstanceIw4mPlugins = lazyPanel(() => import('./instance-iw4m-plugins.jsx'), 'InstanceIw4mPlugins');

const T = { surface: 'var(--surface,#0b120f)', code: 'var(--card,#101915)', border: 'var(--border,#26382f)', accent: 'var(--accent,#6bc47b)', accentDim: 'var(--accent-dim,#12271a)', text: 'var(--text,#e5eee8)', muted: 'var(--muted,#82938a)', danger: 'var(--danger,#d45c5c)' };
const box = { background: T.surface, border: `1px solid ${T.border}`, borderRadius: 7, padding: 18, marginBottom: 14 };
const tabButton = active => ({ background: active ? T.accentDim : T.surface, border: `1px solid ${active ? T.accent : T.border}`, color: active ? T.accent : T.muted, borderRadius: 6, padding: '7px 12px', fontSize: 12, cursor: 'pointer', fontFamily: 'inherit' });
const cellStyle = { border: `1px solid ${T.border}`, padding: '5px 9px', fontSize: 12, textAlign: 'left' };

const STATE_LABEL = {
  ENABLED: ['aktiv', 'enabled'], DISABLED: ['aus', 'disabled'], NOT_APPROVED: ['nicht freigegeben', 'not approved'],
  INTEGRITY_MISMATCH: ['Hash weicht ab', 'hash mismatch'], MISSING: ['Datei fehlt', 'file missing'],
  WRONG_PLATFORM: ['falsche Plattform', 'wrong platform'], INVALID: ['ungültig', 'invalid'], FIXED: ['fest', 'fixed'], UNAVAILABLE: ['nicht verfügbar', 'unavailable'],
};

export const PLUGIN_SYSTEMS = [
  { id: 'cod4x', label: 'CoD4x', path: 'plugins', list: data => data.plugins?.plugins, known: OFFICIAL_PLUGINS },
  { id: 'b3', label: 'B3', path: 'b3/plugins', list: data => data.plugins },
  { id: 'iw4m', label: 'IW4MAdmin', path: 'iw4m/plugins', list: data => data.plugins },
];

export function matrixRows(cells, known = []) {
  const names = new Set(known);
  for (const cell of Object.values(cells)) for (const plugin of cell.plugins || []) names.add(plugin.name);
  return [...names].sort((a, b) => a.localeCompare(b));
}

// cells: { [instanceId]: { plugins: [{ name, state }] } | { error } }
export function PluginMatrix({ instances, cells, known, selected, onSelect, de }) {
  const rows = matrixRows(cells, known);
  return <div style={{ overflowX: 'auto' }}>
    <table style={{ borderCollapse: 'collapse' }}>
      <thead><tr>
        <th scope="col" style={cellStyle}>Plugin</th>
        {instances.map(instance => <th key={instance.id} scope="col" style={cellStyle}>
          <button type="button" aria-pressed={selected === instance.id} onClick={() => onSelect(instance.id)} style={{ ...tabButton(selected === instance.id), padding: '3px 8px' }}>{instance.name}</button>
          {cells[instance.id]?.error && <div role="alert" style={{ color: T.danger, fontWeight: 400 }}>{cells[instance.id].error}</div>}
        </th>)}
      </tr></thead>
      <tbody>{rows.map(name => <tr key={name}>
        <th scope="row" style={cellStyle}>{name}</th>
        {instances.map(instance => {
          const cell = cells[instance.id];
          const plugin = cell?.plugins?.find(entry => entry.name.toLowerCase() === name.toLowerCase());
          const label = plugin ? (STATE_LABEL[plugin.state] || [plugin.state, plugin.state])[de ? 0 : 1] : cell ? '–' : '…';
          return <td key={instance.id} style={{ ...cellStyle, color: plugin?.state === 'ENABLED' || plugin?.state === 'FIXED' ? T.accent : plugin?.state === 'INTEGRITY_MISMATCH' ? T.danger : T.muted }}>{label}</td>;
        })}
      </tr>)}</tbody>
    </table>
  </div>;
}

// Installs one official CoD4x plugin on several servers; each server answers for itself.
function OfficialInstall({ instances, request, de, onDone }) {
  const [name, setName] = useState(OFFICIAL_PLUGINS[0]), [chosen, setChosen] = useState({}), [results, setResults] = useState([]), [busy, setBusy] = useState(false);
  const targets = instances.filter(instance => chosen[instance.id]);
  async function install() {
    setBusy(true); setResults([]);
    const done = [];
    for (const instance of targets) {
      try {
        const response = await request(`/api/instances/${encodeURIComponent(instance.id)}/plugins/install-official`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) });
        const data = await response.json();
        done.push([instance.name, response.ok ? null : data.code || data.error || `HTTP ${response.status}`]);
      } catch (failure) { done.push([instance.name, failure.message]); }
      setResults([...done]);
    }
    setBusy(false); onDone();
  }
  return <fieldset style={{ marginTop: 12 }}>
    <legend>{de ? 'Offizielles Plugin auf mehrere Server installieren (CoD4x 21.3)' : 'Install an official plugin on several servers (CoD4x 21.3)'}</legend>
    <select aria-label="Plugin" value={name} disabled={busy} onChange={event => setName(event.target.value)}>{OFFICIAL_PLUGINS.map(value => <option key={value} value={value}>{value}</option>)}</select>
    {instances.map(instance => <label key={instance.id} style={{ marginLeft: 10, fontSize: 12 }}><input type="checkbox" checked={Boolean(chosen[instance.id])} disabled={busy} onChange={event => setChosen({ ...chosen, [instance.id]: event.target.checked })}/> {instance.name}</label>)}
    <button type="button" disabled={busy || !targets.length} onClick={install} style={{ ...tabButton(true), marginLeft: 10 }}>{de ? 'Installieren' : 'Install'}</button>
    <p style={{ color: T.muted, fontSize: 12.5 }}>{de ? 'Installiert deaktiviert. Freigeben (Hash) und aktivieren bleibt je Server.' : 'Installs disabled. Approving the hash and enabling stays per server.'}</p>
    {results.length > 0 && <ul role="status" style={{ fontSize: 12 }}>{results.map(([server, error]) => <li key={server}>{server}: {error || (de ? 'installiert' : 'installed')}</li>)}</ul>}
  </fieldset>;
}

export function PluginsWorkspace({ request, de, onOpenTab = () => {}, initialInstances = null, initialSystem = 'cod4x' }) {
  const [instances, setInstances] = useState(initialInstances), [stored, setStored] = useSelectedInstance();
  const [system, setSystem] = useState(initialSystem), [cells, setCells] = useState({}), [revision, setRevision] = useState(0), [reload, setReload] = useState(0), [error, setError] = useState('');
  const generation = useRef(0);
  const definition = PLUGIN_SYSTEMS.find(entry => entry.id === system) || PLUGIN_SYSTEMS[0];
  const list = instances || [];
  const instance = list.find(entry => entry.id === stored) || list[0] || null;
  // refresh re-reads the matrix; refreshAll also remounts the server panel (it would lose its message otherwise).
  const refresh = () => setRevision(value => value + 1);
  const refreshAll = () => { refresh(); setReload(value => value + 1); };
  async function read(route) {
    const response = await request(route);
    const data = await response.json();
    if (!response.ok) throw new Error(data.code || data.error || `HTTP ${response.status}`);
    return data;
  }
  useEffect(() => {
    if (initialInstances) return undefined;
    let live = true;
    setError('');
    read('/api/instances').then(data => { if (live) setInstances(data.instances || []); }, failure => { if (live) setError(failure.message); });
    return () => { live = false; };
  }, [revision]); // eslint-disable-line react-hooks/exhaustive-deps
  const ids = list.map(entry => entry.id).join('\n');
  useEffect(() => {
    const current = ++generation.current;
    for (const entry of list) {
      read(`/api/instances/${encodeURIComponent(entry.id)}/${definition.path}`)
        .then(data => ({ plugins: definition.list(data) || [] }), failure => ({ error: failure.message }))
        .then(cell => { if (current === generation.current) setCells(previous => ({ ...previous, [`${definition.id}:${entry.id}`]: cell })); });
    }
    return () => { generation.current++; };
  }, [ids, system, revision]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = Object.fromEntries(list.map(entry => [entry.id, cells[`${definition.id}:${entry.id}`]]).filter(([, cell]) => cell));
  const Panel = { cod4x: InstancePluginManager, b3: InstanceB3Plugins, iw4m: InstanceIw4mPlugins }[definition.id];
  return <div>
    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 14 }}>
      <div role="tablist" aria-label={de ? 'Plugin-Arten' : 'Plugin systems'} style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {PLUGIN_SYSTEMS.map(entry => <button key={entry.id} type="button" role="tab" aria-selected={system === entry.id} onClick={() => { if (entry.id !== system && confirmLeave(de)) setSystem(entry.id); }} style={tabButton(system === entry.id)}>{entry.label}</button>)}
      </div>
      <button type="button" onClick={() => { if (confirmLeave(de)) refreshAll(); }} style={tabButton(false)}>{de ? 'Aktualisieren' : 'Refresh'}</button>
    </div>
    {error && <p role="alert" style={{ color: T.danger }}>{error}</p>}
    {instances && !list.length && <div role="status" style={box}>
      <p style={{ marginTop: 0 }}>{de ? 'Noch keine Serverinstanz. Lege zuerst unter Runtime eine an.' : 'No server instance yet. Create one under Runtime first.'}</p>
      <button type="button" onClick={() => onOpenTab('runtime')} style={tabButton(true)}>{de ? 'Runtime öffnen' : 'Open Runtime'}</button>
    </div>}
    {list.length > 0 && <div role="tabpanel" aria-label={definition.label}>
      <div style={box}>
        <PluginMatrix instances={list} cells={shown} known={definition.known} selected={instance?.id} onSelect={id => { if (id !== instance?.id && confirmLeave(de)) setStored(id); }} de={de}/>
        <p style={{ color: T.muted, fontSize: 12.5 }}>{de ? 'Server anklicken, um seine Plugins zu bearbeiten.' : 'Click a server to manage its plugins.'}</p>
        {definition.id === 'cod4x' && <OfficialInstall instances={list} request={request} de={de} onDone={refreshAll}/>}
      </div>
      {instance && Panel && <div style={box}><Suspense fallback={<Skeleton label={de ? 'Bereich wird geladen …' : 'Loading section …'} />}>
        {definition.id !== 'cod4x' && <h3 style={{ fontSize: 13, margin: 0 }}>{instance.name}</h3>}
        <Panel key={`${definition.id}:${instance.id}:${reload}`} instance={instance} request={request} de={de} page embedded onChanged={refresh}/>
      </Suspense></div>}
    </div>}
  </div>;
}
