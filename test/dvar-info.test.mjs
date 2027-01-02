import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dvarHint, searchDvars, withDescriptions } from '../lib/dvar-info.mjs';
import { dvarRows } from '../scripts/build-dvar-data.mjs';

const rows = JSON.parse(readFileSync(new URL('../dvar-data/cod4-dvars.json', import.meta.url), 'utf8'));
const find = name => rows.find(row => row.n === name);

test('dvar data: known cvars carry the CoD4x registration, wrong names are absent', () => {
  assert.deepEqual(find('sv_maxclients'), { n: 'sv_maxclients', t: 'int', d: 16, mn: 1, mx: 64, f: ['init'], s: ['stock', 'cod4x', 'promod'] });
  assert.ok(find('g_password'));
  for (const name of ['sv_password', 'g_friendlyfire', 'g_maxping']) assert.equal(find(name), undefined, name);
  assert.equal(new Set(rows.map(row => row.n.toLowerCase())).size, rows.length);
});

test('dvar data: the game\'s description texts are not included', () => {
  for (const row of rows) assert.ok(Object.keys(row).every(key => ['n', 't', 'd', 'mn', 'mx', 'v', 'f', 's'].includes(key)), row.n);
});

test('dvar build: CoD4x values win over stock, infinite limits and texts are dropped', () => {
  const source = 'window.X = (function (reasons, dvars) { return dvars; })([["Init only","r"]],[{"n":"a","s":["cod4x"],"t":"int","d":32,"mn":1,"mx":"inf","x":{"cod4x":{"default":16,"max":64}},"c":true,"ds":"game text","p":[0,"ref"]}]);';
  assert.deepEqual(dvarRows(source), [{ n: 'a', t: 'int', d: 16, mn: 1, mx: 64, f: ['cheat', 'init'], s: ['cod4x'] }]);
});

test('dvar hint: type, default, range and flags in both languages', () => {
  assert.equal(dvarHint(find('sv_maxclients'), true), 'int · Standard 16 · 1–64 · nur beim Start');
  assert.equal(dvarHint(find('g_password'), false), 'string · default ""');
  assert.equal(dvarHint({ n: 'x', mn: 0, v: ['a', 'b'], f: ['cheat', 'rom'] }, false), 'min 0 · a | b · cheat protected · read only');
});

test('dvar search: by name or description, filtered by source; descriptions match without case', () => {
  const described = withDescriptions([{ n: 'g_password', s: ['stock'] }, { n: 'sv_maxRate', s: ['cod4x'] }], { G_PASSWORD: 'Join password.' });
  assert.deepEqual(searchDvars(described, 'join', '*').map(row => row.n), ['g_password']);
  assert.deepEqual(searchDvars(described, 'MAXRATE', '*').map(row => row.n), ['sv_maxRate']);
  assert.deepEqual(searchDvars(described, '', 'cod4x').map(row => row.n), ['sv_maxRate']);
});
