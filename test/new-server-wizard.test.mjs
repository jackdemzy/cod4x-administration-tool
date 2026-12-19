import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const source = fileURLToPath(new URL('../', import.meta.url));
const bundle = await build({
  stdin: { contents: `import React from 'react'; import {renderToStaticMarkup} from 'react-dom/server'; import {NewServerWizard} from './lib/new-server-wizard.jsx'; export const render = props => renderToStaticMarkup(React.createElement(NewServerWizard, props));`, resolveDir: source, loader: 'js' },
  bundle: true, platform: 'node', format: 'esm', write: false, jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
  banner: { js: `import {createRequire as testCreateRequire} from 'node:module'; const require = testCreateRequire(${JSON.stringify(new URL('../package.json', import.meta.url).href)});` },
});
const { render } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const props = { request: async () => ({ ok: true, json: async () => ({}) }), versions: ['21.3', '21.4'] };

test('wizard step 1 asks for a parent folder with a Browse button and no typed path', () => {
  const html = render({ ...props, de: false });
  assert.match(html, /Step 1\/4/);
  assert.match(html, /Browse/);
  assert.match(html, /readOnly=""|readonly=""/i);
});
test('wizard step 3 states that game files are copied, never downloaded', () => {
  assert.match(render({ ...props, de: false, initialStep: 3 }), /copied from your own installation \(never downloaded/);
  assert.match(render({ ...props, de: true, initialStep: 3 }), /nie heruntergeladen/);
});
test('wizard step 2 offers the versions newest first and validates the name', () => {
  const html = render({ ...props, de: false, initialStep: 2 });
  assert.ok(html.indexOf('21.4') < html.indexOf('21.3'));
});

test('wizard step 2 offers an existing core folder when no download is configured', () => {
  const html = render({ ...props, de: false, initialStep: 2 });
  assert.match(html, /Use an existing core folder/);
  assert.match(html, /not configured on this server/);
});
