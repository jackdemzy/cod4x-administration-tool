import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { MENU_LABELS, MENU_GUIDE, menuItems } from '../lib/overview-guide.mjs';

const source = fileURLToPath(new URL('../', import.meta.url));
async function load() {
  const bundle = await build({
    stdin: { contents: `import React from 'react'; import {renderToStaticMarkup} from 'react-dom/server'; import * as view from './lib/plugins-workspace.jsx'; export const render = (name, props) => renderToStaticMarkup(React.createElement(view[name], props)); export { view };`, resolveDir: source, loader: 'jsx' },
    bundle: true, platform: 'node', format: 'esm', write: false, jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
    banner: { js: `import {createRequire as testCreateRequire} from 'node:module'; const require = testCreateRequire(${JSON.stringify(new URL('../package.json', import.meta.url).href)});` },
  });
  return import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
}
const instances = [{ id: 'public-01', name: 'Public 01' }, { id: 'clan', name: 'Clan' }];

test('the Plugins menu item is described in both languages', () => {
  assert.deepEqual(MENU_LABELS.plugins, ['Plugins', 'Plugins']);
  assert.ok(MENU_GUIDE.some(([id, de, en]) => id === 'plugins' && de && en));
  assert.ok(menuItems(Object.keys(MENU_LABELS), { role: 'operator', instances: ['clan'] }).some(([id]) => id === 'plugins'));
});

test('matrix: union of plugin names, one column per server, a state per cell', async () => {
  const { render, view } = await load();
  const cells = { 'public-01': { plugins: [{ name: 'warn', state: 'ENABLED' }] }, clan: { plugins: [{ name: 'b3hide', state: 'INTEGRITY_MISMATCH' }] } };
  assert.deepEqual(view.matrixRows(cells, ['censor']), ['b3hide', 'censor', 'warn']);
  const html = render('PluginMatrix', { instances, cells, known: ['censor'], selected: 'clan', onSelect: () => {}, de: false });
  assert.match(html, />Public 01<\/button>/);
  assert.match(html, /aria-pressed="true"[^>]*>Clan</);
  assert.match(html, /warn<\/th><td[^>]*>enabled<\/td><td[^>]*>–<\/td>/);
  assert.match(html, /b3hide<\/th><td[^>]*>–<\/td><td[^>]*>hash mismatch<\/td>/);
  const failed = render('PluginMatrix', { instances, cells: { clan: { error: 'INSTANCE_NOT_FOUND' } }, known: ['warn'], onSelect: () => {}, de: true });
  assert.match(failed, /role="alert"[^>]*>INSTANCE_NOT_FOUND/);
});

test('page: system tabs and the hint without servers', async () => {
  const { render } = await load();
  const request = async () => ({ ok: true, json: async () => ({}) });
  const html = render('PluginsWorkspace', { de: false, request, initialInstances: instances });
  assert.match(html, /role="tab" aria-selected="true"[^>]*>CoD4x</);
  assert.match(html, /Install an official plugin on several servers/);
  const b3 = render('PluginsWorkspace', { de: false, request, initialInstances: instances, initialSystem: 'b3' });
  assert.match(b3, /role="tab" aria-selected="true"[^>]*>B3</);
  assert.doesNotMatch(b3, /Install an official plugin/);
  assert.match(b3, /role="tab"[^>]*>IW4MAdmin</);
  assert.match(render('PluginsWorkspace', { de: false, request, initialInstances: [] }), /No server instance yet/);
});
