// Design A (2027-01): the write feedback and the shared pieces with logic.
import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { trackAction, installClickEffects } from '../lib/ui-feedback.js';
import { parseStatusResponse } from '../lib/rcon-protocol.mjs';

const load = async () => {
  const out = await build({ entryPoints: ['lib/ui-kit.jsx'], bundle: true, platform: 'node', format: 'esm', write: false, jsx: 'automatic', external: ['react', 'react/jsx-runtime'] });
  const code = out.outputFiles[0].text.replace('"react/jsx-runtime"', JSON.stringify(import.meta.resolve('react/jsx-runtime')));
  return import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
};

test('only a write started by a click gets busy and done; a failed one gets no check', () => {
  const attrs = new Set();
  const button = { disabled: false, closest: () => null, setAttribute: name => attrs.add(name), removeAttribute: name => attrs.delete(name) };
  let onClick;
  globalThis.window = { matchMedia: () => ({ matches: true }) };
  installClickEffects({ addEventListener: (_, fn) => { onClick = fn; }, removeEventListener() {} });
  assert.equal(trackAction('POST'), null);
  onClick({ target: { closest: () => button } });
  assert.equal(trackAction('GET'), null);
  const done = trackAction('POST');
  assert.ok(attrs.has('aria-busy'));
  done(false);
  assert.equal(attrs.size, 0);
  assert.equal(trackAction('POST'), null, 'one click, one request');
  onClick({ target: { closest: () => ({ ...button, closest: () => ({}) }) } });
  assert.equal(trackAction('POST'), null, 'a menu click claims nothing');
  const realNow = Date.now;
  onClick({ target: { closest: () => button } });
  Date.now = () => realNow() + 60_000;
  assert.equal(trackAction('POST'), null, 'a late request is not the click\'s');
  Date.now = realNow;
  delete globalThis.window;
});

test('state tones, colour codes and the 6 hour curve', async () => {
  const { stateTone, codSegments, sparkPath, SPARK_MS } = await load();
  assert.deepEqual(['RUNNING', 'STARTING', 'FAILED', 'STOPPED', 'UNKNOWN'].map(stateTone), ['good', 'warn', 'bad', 'muted', 'muted']);
  assert.deepEqual(codSegments('^1My ^7CoD4x ^x').map(s => [s.text, Boolean(s.color)]), [['My ', true], ['CoD4x ^x', false]]);
  assert.deepEqual(codSegments(null), []);
  const end = 10 * SPARK_MS;
  assert.equal(sparkPath({ end, points: [{ t: end - SPARK_MS - 1, players: 4 }, { t: end, players: 2 }] }), '', 'older points do not count');
  assert.equal(sparkPath({ end, points: [{ t: end - SPARK_MS, players: 0 }, { t: end - 1, players: null }, { t: end, players: 2 }] }), 'M0.0 26.0 L120.0 2.0');
});

test('the status parser keeps raw names only where colour codes were removed', () => {
  const reply = parseStatusResponse('\\sv_hostname\\^1Red\n5 40 "^2Green"\n1 50 "Plain"\n');
  assert.equal(reply.hostname, 'Red');
  assert.equal(reply.hostnameRaw, '^1Red');
  assert.deepEqual(reply.players, [{ name: 'Green', rawName: '^2Green', score: 5, ping: 40 }, { name: 'Plain', score: 1, ping: 50 }]);
});
