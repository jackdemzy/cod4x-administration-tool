import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const source = fileURLToPath(new URL('../', import.meta.url));
const bundle = await build({
  stdin: { contents: `import React from 'react'; import {renderToStaticMarkup} from 'react-dom/server'; import {PathPicker} from './lib/path-picker.jsx'; export const render = props => renderToStaticMarkup(React.createElement(PathPicker, props));`, resolveDir: source, loader: 'js' },
  bundle: true, platform: 'node', format: 'esm', write: false, jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
  banner: { js: `import {createRequire as testCreateRequire} from 'node:module'; const require = testCreateRequire(${JSON.stringify(new URL('../package.json', import.meta.url).href)});` },
});
const { render } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));

test('path field is read-only and offers a Browse button in both languages', () => {
  const en = render({ value: '/opt/cod4', onChange() {}, request() {}, label: 'BaseGame directory' });
  assert.match(en, /readOnly=""|readonly=""/i);
  assert.match(en, /value="\/opt\/cod4"/);
  assert.match(en, /aria-label="BaseGame directory"/);
  assert.match(en, />Browse …</);
  const de = render({ value: '', onChange() {}, request() {}, de: true, label: 'x' });
  assert.match(de, /Durchsuchen/);
  assert.match(de, /placeholder="Nicht ausgewählt"/);
});
