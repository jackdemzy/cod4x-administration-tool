// Rebuilds dvar-data/cod4-dvars.json: node scripts/build-dvar-data.mjs <path to dvars-data.js>
// The input is only read as text and JSON.parse'd, never executed. Descriptions ("ds") are the game's
// own texts and stay out.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

export function dvarRows(text) {
  const start = text.indexOf('})(') + 3;
  const split = /\]\s*,\s*(?=\[\s*\{"n":)/.exec(text.slice(start));
  const reasons = JSON.parse(text.slice(start, start + split.index + 1));
  const dvars = JSON.parse(text.slice(start + split.index + split[0].length, text.lastIndexOf(']') + 1));
  return dvars.map(dvar => {
    const cod4x = dvar.x?.cod4x || {};
    const row = { n: dvar.n };
    for (const [key, value] of [['t', dvar.t], ['d', cod4x.default ?? dvar.d], ['mn', cod4x.min ?? dvar.mn], ['mx', cod4x.max ?? dvar.mx], ['v', dvar.v]]) {
      if (value !== undefined && value !== null && value !== 'inf' && value !== '-inf') row[key] = value;
    }
    const kind = dvar.p ? reasons[dvar.p[0]][0] : '';
    const flags = [dvar.c === true && 'cheat', kind === 'Init only' && 'init', kind === 'Read-only' && 'rom'].filter(Boolean);
    if (flags.length) row.f = flags;
    row.s = dvar.s || [];
    return row;
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const target = fileURLToPath(new URL('../dvar-data/cod4-dvars.json', import.meta.url));
  const rows = dvarRows(readFileSync(process.argv[2], 'utf8'));
  writeFileSync(target, JSON.stringify(rows));
  console.log(`${rows.length} dvars written`);
}
