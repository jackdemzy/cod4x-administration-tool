import { useEffect } from 'react';

// B3 main menu item (2026-12-09): the B3 panels render as a collapsed <details> where they are
// embedded in another page (Remote Linux), and as an open section with a heading on the B3 page.
// onOpen runs when the section is shown: on first open of the <details>, or on mount when embedded.
export function B3Section({ embedded = false, title, onOpen, children }) {
  useEffect(() => { if (embedded && onOpen) onOpen(); }, [embedded]); // eslint-disable-line react-hooks/exhaustive-deps
  if (embedded) return <section aria-label={title} style={{ marginTop: 12 }}><h3 style={{ margin: '0 0 8px', fontSize: 14 }}>{title}</h3>{children}</section>;
  return <details style={{ marginTop: 12 }} onToggle={onOpen ? event => { if (event.currentTarget.open) onOpen(); } : undefined}>
    <summary>{title}</summary>
    {children}
  </details>;
}
