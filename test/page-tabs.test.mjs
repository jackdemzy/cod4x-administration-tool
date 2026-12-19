import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';

const source = fileURLToPath(new URL('../', import.meta.url));
const skip = process.platform === 'win32' || existsSync(new URL('../node_modules/@esbuild/linux-x64/bin/esbuild', import.meta.url)) ? false : 'native esbuild missing';

async function render(props) {
  const bundle = await build({
    stdin: { contents: `import React from 'react'; import {renderToStaticMarkup} from 'react-dom/server'; import {PageTabs} from './lib/page-tabs.jsx'; export const html = p => renderToStaticMarkup(React.createElement(PageTabs, p));`, resolveDir: source, loader: 'jsx' },
    bundle: true, platform: 'node', format: 'esm', write: false, jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
    banner: { js: `import {createRequire as r} from 'node:module'; const require = r(${JSON.stringify(new URL('../package.json', import.meta.url).href)});` },
  });
  const module = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
  return module.html(props);
}

const tabs = [
  { id: 'a', label: ['Eins', 'One'], node: 'CONTENT-A' },
  { id: 'b', label: ['Zwei', 'Two'], node: 'CONTENT-B' },
  { id: 'c', label: ['Drei', 'Three'], node: null },
];

test('first visible tab is active and only its content is rendered; a tab without content is left out', { skip }, async () => {
  const html = await render({ tabs, de: false });
  assert.match(html, /aria-selected="true"[^>]*>One</);
  assert.match(html, /CONTENT-A/);
  assert.doesNotMatch(html, /CONTENT-B/);
  assert.doesNotMatch(html, /Three/);
});

test('German labels, initial tab, and an unknown initial tab falls back to the first', { skip }, async () => {
  assert.match(await render({ tabs, de: true, initial: 'b' }), /CONTENT-B/);
  assert.match(await render({ tabs, de: true, initial: 'zzz' }), /CONTENT-A/);
  assert.match(await render({ tabs, de: true }), /Eins/);
});

test('no visible tab renders nothing', { skip }, async () => {
  assert.equal(await render({ tabs: [{ id: 'x', label: ['X', 'X'], node: null }], de: false }), '');
});
