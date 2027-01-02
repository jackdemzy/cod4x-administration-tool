// Design A: the shared pieces of points 1, 3, 4, 5 and 6.
const TONES = { good: ['●', 'var(--accent,#6bc47b)'], warn: ['◐', 'var(--warn,#d9a441)'], bad: ['✕', 'var(--danger,#d45c5c)'], muted: ['○', 'var(--muted,#82938a)'] };

// Green runs, amber is on the way, red failed. Symbol and text, never colour alone.
export const stateTone = state => state === 'RUNNING' ? 'good' : state === 'STARTING' || state === 'STOPPING' ? 'warn' : state === 'FAILED' ? 'bad' : 'muted';

export function StatusBadge({ tone = 'muted', children }) {
  const [symbol, color] = TONES[tone] || TONES.muted;
  return <span className="status-badge" data-tone={tone} style={{ color, borderColor: color }}><span aria-hidden="true">{symbol}</span> {children}</span>;
}

export function EmptyState({ text, action, onClick }) {
  return <div className="empty-state"><p>{text}</p>{action && <button type="button" className="btn-primary" onClick={onClick}>{action}</button>}</div>;
}

export function Skeleton({ label, rows = 3 }) {
  return <div role="status" className="skeleton"><span className="sr-only">{label}</span>{Array.from({ length: rows }, (_, i) => <i key={i} aria-hidden="true" />)}</div>;
}

export const SPARK_MS = 6 * 60 * 60 * 1000;
// Player counts of the last hours as a small curve; nothing until there are two answered points.
export function sparkPath(history, width = 120, height = 28) {
  const points = (history?.points || []).filter(p => p.players !== null && p.t >= history.end - SPARK_MS);
  if (points.length < 2) return '';
  const max = Math.max(1, ...points.map(p => p.players)), start = history.end - SPARK_MS;
  return points.map((p, i) => `${i ? 'L' : 'M'}${(Math.max(0, p.t - start) / SPARK_MS * width).toFixed(1)} ${(height - 2 - p.players / max * (height - 4)).toFixed(1)}`).join(' ');
}

export function Sparkline({ history, label }) {
  const path = sparkPath(history);
  return path ? <svg width="120" height="28" viewBox="0 0 120 28" role="img" aria-label={label}><path d={path} fill="none" stroke="var(--accent,#6bc47b)" strokeWidth="1.5" /></svg> : null;
}

// CoD4 colour codes ^0-^9 as the game shows them. ^0 and ^7 follow the text colour so that they
// stay readable on both themes.
const CODE_COLORS = [null, '#e5484d', '#3fbf5f', '#d9a400', '#4a78e0', '#1fb5c9', '#d052c4', null, '#c07a2c', '#8a8f98'];
export function codSegments(value) {
  const segments = [];
  let color = null;
  String(value ?? '').split(/(\^[0-9])/).forEach(part => {
    if (/^\^[0-9]$/.test(part)) color = CODE_COLORS[Number(part[1])];
    else if (part) segments.push({ text: part, color });
  });
  return segments;
}
export function CodText({ value }) {
  return codSegments(value).map((s, i) => <span key={i} style={s.color ? { color: s.color } : undefined}>{s.text}</span>);
}
