import { useState } from 'react';
import { confirmLeave } from './unsaved.mjs';

// Tab row for pages that stacked unrelated panels (Audit, Tools, Checks). Only the active tab's
// content is mounted. A tab whose node is falsy is left out (e.g. audit log for roles without audit.read).
const C = { surface: 'var(--surface,#0b120f)', border: 'var(--border,#26382f)', accent: 'var(--accent,#6bc47b)', accentDim: 'var(--accent-dim,#12271a)', muted: 'var(--muted,#82938a)' };
const tabStyle = active => ({ background: active ? C.accentDim : C.surface, border: `1px solid ${active ? C.accent : C.border}`, color: active ? C.accent : C.muted, borderRadius: 6, padding: '7px 12px', fontSize: 12, cursor: 'pointer', fontFamily: 'inherit' });

export function PageTabs({ tabs, de, initial }) {
  const visible = tabs.filter(tab => tab.node);
  const [selected, setSelected] = useState(initial);
  const active = visible.find(tab => tab.id === selected) || visible[0];
  if (!active) return null;
  return <div>
    <div role="tablist" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 16 }}>
      {visible.map(tab => <button key={tab.id} type="button" role="tab" id={`pagetab-${tab.id}`} aria-selected={tab.id === active.id} aria-controls={`pagepanel-${tab.id}`} onClick={() => { if (tab.id !== active.id && confirmLeave(de)) setSelected(tab.id); }} style={tabStyle(tab.id === active.id)}>{de ? tab.label[0] : tab.label[1]}</button>)}
    </div>
    <div role="tabpanel" id={`pagepanel-${active.id}`} aria-labelledby={`pagetab-${active.id}`}>{active.node}</div>
  </div>;
}
