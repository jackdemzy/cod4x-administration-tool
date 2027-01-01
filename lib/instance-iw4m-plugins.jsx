import { useEffect, useRef, useState } from 'react';
import { PathPicker } from './path-picker.jsx';
import { iw4mMessage } from './iw4m-messages.mjs';

// IW4MAdmin part of the Plugins page: its own file plugins (.dll, .cs, .js) and their JSON configs.
const STATE_TEXT = { ENABLED: ['aktiv', 'enabled'], DISABLED: ['aus', 'disabled'], FIXED: ['fest (braucht IW4MAdmin)', 'fixed (IW4MAdmin needs it)'], INVALID: ['ungültig', 'invalid'] };

export function Iw4mPluginPanel({ data, permissions = {}, de, busy = false, editor = null, onToggle, onRemove, onOpenConfig, onEditorText, onSaveConfig, onCloseEditor }) {
  const { manage, code } = permissions;
  const locked = busy || data.running;
  return <>
    {data.running && <p role="status">{de ? 'IW4MAdmin läuft: Änderungen erst nach dem Stoppen.' : 'IW4MAdmin is running: stop it to make changes.'}</p>}
    <table>
      <thead><tr><th>Plugin</th><th>{de ? 'Herkunft' : 'Source'}</th><th>{de ? 'Status' : 'State'}</th><th>SHA-256</th><th>{de ? 'Aktion' : 'Action'}</th></tr></thead>
      <tbody>{data.plugins.map(plugin => <tr key={`${plugin.state}:${plugin.name}`}>
        <td>{plugin.name}{/^VPNDetection\./i.test(plugin.name) && <div>{de ? 'Sendet die IP-Adresse jedes Spielers an api.xdefcon.com.' : 'Sends every player’s IP address to api.xdefcon.com.'}</div>}</td>
        <td>{plugin.bundled ? (de ? 'mitgeliefert' : 'bundled') : (de ? 'eigen' : 'own')}</td>
        <td>{(STATE_TEXT[plugin.state] || [plugin.state, plugin.state])[de ? 0 : 1]}</td>
        <td style={{ overflowWrap: 'anywhere' }}>{plugin.sha256 || '–'}</td>
        <td>
          {plugin.state === 'ENABLED' && manage && <button disabled={locked} onClick={() => onToggle(plugin, false)}>{de ? 'Deaktivieren' : 'Disable'}</button>}
          {plugin.state === 'DISABLED' && code && <button disabled={locked} onClick={() => onToggle(plugin, true)}>{de ? 'Aktivieren' : 'Enable'}</button>}
          {!plugin.bundled && code && <button disabled={locked} onClick={() => onRemove(plugin)}>{de ? 'Entfernen (archivieren)' : 'Remove (archive)'}</button>}
        </td>
      </tr>)}</tbody>
    </table>
    {manage && data.configs.length > 0 && <div>
      <h4>{de ? 'Konfigurationsdateien' : 'Configuration files'}</h4>
      {data.configs.map(name => <button key={name} disabled={busy} onClick={() => onOpenConfig(name)}>{name}</button>)}
    </div>}
    {editor && manage && <div role="group" aria-label={editor.name}>
      <p><strong>{editor.name}</strong></p>
      {code && <p role="note">{de ? 'Manche Plugins führen Befehle aus ihrer Konfiguration aus. Nur Werte eintragen, die du verstehst.' : 'Some plugins run commands from their configuration. Only enter values you understand.'}</p>}
      <textarea aria-label={editor.name} spellCheck={false} readOnly={!code} disabled={busy} value={editor.text} onChange={event => onEditorText(event.target.value)} style={{ fontFamily: 'monospace', width: '100%', minHeight: 220 }}/>
      {code && <button disabled={locked} onClick={onSaveConfig}>{de ? 'Speichern' : 'Save'}</button>}
      <button disabled={busy} onClick={onCloseEditor}>{de ? 'Schließen' : 'Close'}</button>
    </div>}
  </>;
}

export function InstanceIw4mPlugins({ instance, request, de, onChanged = () => {} }) {
  const [data, setData] = useState(null), [permissions, setPermissions] = useState({}), [editor, setEditor] = useState(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [message, setMessage] = useState(''), [sourcePath, setSourcePath] = useState('');
  const mounted = useRef(true);
  const base = `/api/instances/${encodeURIComponent(instance.id)}/iw4m`;
  async function call(route, body, method = body === undefined ? 'GET' : 'POST') {
    const response = await request(route, method === 'GET' ? undefined : { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.code || result.error || `HTTP ${response.status}`);
    return result;
  }
  async function run(task, done) {
    setBusy(true); setError(''); setMessage('');
    try {
      await task();
      const listing = await call(`${base}/plugins`);
      if (mounted.current) { setData(listing); if (done) { setMessage(done); onChanged(); } }
    } catch (failure) { if (mounted.current) setError(failure.message); }
    finally { if (mounted.current) setBusy(false); }
  }
  useEffect(() => {
    mounted.current = true;
    void run(async () => {
      const me = await call('/api/rbac/me');
      if (mounted.current) setPermissions({ manage: me.permissions?.includes('config.manage') === true, code: me.permissions?.includes('server.code') === true });
    });
    return () => { mounted.current = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const file = plugin => `${base}/plugins/${encodeURIComponent(plugin.name)}`;
  const config = name => `${base}/plugin-configs/${encodeURIComponent(name)}`;
  const applied = de ? 'Gespeichert; wirksam beim nächsten Start von IW4MAdmin.' : 'Saved; effective at the next IW4MAdmin start.';
  return <div style={{ marginTop: 12 }}>
    {error && <p role="alert">{iw4mMessage(error, de ? 'de' : 'en')}</p>}
    {message && <p role="status">{message}</p>}
    {data && !data.installed && <p role="status">{de ? 'IW4MAdmin ist für diesen Server nicht installiert (Menüpunkt IW4MAdmin).' : 'IW4MAdmin is not installed for this server (IW4MAdmin menu item).'}</p>}
    {data?.installed && <>
      <Iw4mPluginPanel data={data} permissions={permissions} de={de} busy={busy} editor={editor}
        onToggle={(plugin, enabled) => run(() => call(`${file(plugin)}/${enabled ? 'enable' : 'disable'}`, { sha256: plugin.sha256 }), applied)}
        onRemove={plugin => run(() => call(`${file(plugin)}/remove`, { sha256: plugin.sha256 }), de ? 'Nach Plugins/removed verschoben.' : 'Moved to Plugins/removed.')}
        onOpenConfig={name => run(async () => { const { config: current } = await call(config(name)); if (mounted.current) setEditor(current); })}
        onEditorText={text => setEditor({ ...editor, text })}
        onSaveConfig={() => run(async () => { const { config: saved } = await call(config(editor.name), { text: editor.text, expectedSha256: editor.sha256 }, 'PUT'); if (mounted.current) setEditor({ ...editor, sha256: saved.sha256 }); }, applied)}
        onCloseEditor={() => setEditor(null)}/>
      {permissions.code && <div style={{ marginTop: 10 }}>
        <div>{de ? 'Eigenes Plugin aus lokaler Datei installieren (.dll, .cs, .js). Es läuft mit den Rechten von IW4MAdmin; nur Dateien nutzen, denen du vertraust.' : 'Install your own plugin from a local file (.dll, .cs, .js). It runs with IW4MAdmin’s rights; only use files you trust.'}{' '}
          <a href="https://store.raidmax.org/" target="_blank" rel="noreferrer noopener">IW4MAdmin Store</a></div>
        <PathPicker request={request} de={de} kind="file" label={de ? 'Plugin-Datei' : 'Plugin file'} value={sourcePath} onChange={setSourcePath} disabled={busy || data.running}/>
        <button disabled={busy || data.running || !sourcePath.trim()} onClick={() => run(() => call(`${base}/plugins/install`, { sourcePath: sourcePath.trim() }), de ? 'Installiert (deaktiviert).' : 'Installed (disabled).')}>{de ? 'Installieren' : 'Install'}</button>
      </div>}
    </>}
  </div>;
}
