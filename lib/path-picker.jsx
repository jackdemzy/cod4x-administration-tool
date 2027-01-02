import { useEffect, useRef, useState } from 'react';

// A path field nobody types into: the value is shown read-only and chosen with a Browse button.
// Desktop app: native dialog (folders, core executable). Browser / remote / other file kinds: server-side folder browser.
const field = { flex: 1, minWidth: 0, background: 'var(--input,#0b1118)', color: 'inherit', border: '1px solid var(--border,#2a3a4d)', borderRadius: 5, padding: '7px 9px', fontFamily: 'monospace', fontSize: 12 };
const btn = { background: 'transparent', color: 'inherit', border: '1px solid var(--border,#2a3a4d)', borderRadius: 5, padding: '6px 10px', cursor: 'pointer', fontSize: 12 };

export function PathPicker({ value, onChange, kind = 'dir', de = false, request, disabled = false, label, placeholder = '' }) {
  const [open, setOpen] = useState(false), [listing, setListing] = useState(null), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const generation = useRef(0);
  async function browse(target) {
    const current = ++generation.current;
    setBusy(true); setError('');
    try {
      const response = await request(`/api/fs/browse?kind=${kind === 'dir' ? 'dir' : 'file'}&path=${encodeURIComponent(target || '')}`);
      const data = await response.json();
      if (current !== generation.current) return;
      if (!response.ok) throw new Error(data.error || data.code || `HTTP ${response.status}`);
      setListing(data);
    } catch (failure) { if (current === generation.current) setError(failure.message); } finally { if (current === generation.current) setBusy(false); }
  }
  async function choose() {
    const desktop = typeof window !== 'undefined' ? window.cod4xControl : null;
    const native = kind === 'dir' ? desktop?.selectFolder : kind === 'core' ? desktop?.selectExecutable : null;
    if (native) {
      try { const picked = await native(); if (picked) onChange(picked); } catch (failure) { setError(failure.message); }
      return;
    }
    setOpen(true); void browse(value && value.startsWith('/') || /^[A-Za-z]:[\\/]/.test(value || '') ? value : '');
  }
  useEffect(() => () => { generation.current++; }, []);
  const pickable = entry => (kind === 'dir' ? entry.type === 'dir' : entry.type === 'file');
  const join = name => (listing.path ? listing.path.replace(/[\\/]$/, '') + (listing.path.includes('\\') ? '\\' : '/') + name : name);
  return <div style={{ flex: 1, minWidth: 0 }}>
    <div style={{ display: 'flex', gap: 7 }}>
      <input readOnly aria-label={label} value={value || ''} placeholder={placeholder || (de ? 'Nicht ausgewählt' : 'Not selected')} style={field} />
      <button type="button" style={btn} disabled={disabled} onClick={choose}>{de ? 'Durchsuchen …' : 'Browse …'}</button>
    </div>
    {error && !open && <div role="alert" style={{ color: 'var(--danger,#e5484d)', fontSize: 12.5, marginTop: 5 }}>{error}</div>}
    {open && <div role="dialog" aria-modal="true" aria-label={label || (de ? 'Pfad auswählen' : 'Choose a path')} style={{ border: '1px solid var(--border,#2a3a4d)', borderRadius: 8, padding: 10, marginTop: 8, background: 'var(--card,#0f1722)' }}>
      <div style={{ fontFamily: 'monospace', fontSize: 12.5, marginBottom: 6, wordBreak: 'break-all' }}>{listing?.path || (de ? 'Orte' : 'Locations')}</div>
      {error && <div role="alert" style={{ color: 'var(--danger,#e5484d)', fontSize: 12.5, marginBottom: 6 }}>{error}</div>}
      <div style={{ maxHeight: 240, overflowY: 'auto', display: 'grid', gap: 2 }}>
        {listing?.parent != null && <button type="button" style={{ ...btn, textAlign: 'left' }} onClick={() => browse(listing.parent)}>⬆ ..</button>}
        {listing?.path && listing.parent == null && <button type="button" style={{ ...btn, textAlign: 'left' }} onClick={() => browse('')}>⬆ {de ? 'Orte' : 'Locations'}</button>}
        {(listing?.entries || []).map(entry => entry.type === 'dir'
          ? <button type="button" key={entry.name} style={{ ...btn, textAlign: 'left' }} onClick={() => browse(join(entry.name))}>📁 {entry.name}</button>
          : <button type="button" key={entry.name} style={{ ...btn, textAlign: 'left', opacity: pickable(entry) ? 1 : .5 }} disabled={!pickable(entry)} onClick={() => { onChange(join(entry.name)); setOpen(false); }}>📄 {entry.name}</button>)}
        {listing?.truncated && <div style={{ fontSize: 12.5, opacity: .7 }}>{de ? 'Liste gekürzt.' : 'List truncated.'}</div>}
        {busy && <div role="status" style={{ fontSize: 12.5, opacity: .7 }}>{de ? 'Lädt …' : 'Loading …'}</div>}
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
        {kind === 'dir' && <button type="button" style={btn} disabled={!listing?.path} onClick={() => { onChange(listing.path); setOpen(false); }}>{de ? 'Diesen Ordner wählen' : 'Select this folder'}</button>}
        <button type="button" style={btn} onClick={() => setOpen(false)}>{de ? 'Abbrechen' : 'Cancel'}</button>
      </div>
    </div>}
  </div>;
}
