// Lookup data for cvars ("dvars"); origin and limits: dvar-data/README.md. Loaded on demand (own chunk).
export const loadDvars = () => import('../dvar-data/cod4-dvars.json').then(module => module.default);

const FLAG_TEXT = { init: ['nur beim Start', 'start only'], rom: ['nur lesbar', 'read only'], cheat: ['Cheat-Schutz', 'cheat protected'] };

export function dvarHint(row, de) {
  const parts = [];
  if (row.t) parts.push(row.t);
  if (row.d !== undefined) parts.push(`${de ? 'Standard' : 'default'} ${row.d === '' ? '""' : [row.d].flat().join(' ')}`);
  if (row.mn !== undefined && row.mx !== undefined) parts.push(`${row.mn}–${row.mx}`);
  else if (row.mn !== undefined) parts.push(`min ${row.mn}`);
  else if (row.mx !== undefined) parts.push(`max ${row.mx}`);
  if (row.v) parts.push(row.v.join(' | '));
  for (const flag of row.f || []) parts.push(FLAG_TEXT[flag][de ? 0 : 1]);
  return parts.join(' · ');
}

export function withDescriptions(rows, descriptions) {
  const byName = new Map(Object.entries(descriptions).map(([name, text]) => [name.toLowerCase(), text]));
  return rows.map(row => ({ ...row, desc: byName.get(row.n.toLowerCase()) || '' }));
}

export function searchDvars(rows, query, source) {
  const needle = query.trim().toLowerCase();
  return rows.filter(row => (source === '*' || row.s.includes(source))
    && (row.n.toLowerCase().includes(needle) || (row.desc || '').toLowerCase().includes(needle)));
}
