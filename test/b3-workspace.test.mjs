import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';

// B3 main menu item (2026-12-09): B3 page with instance selector and sub-items, embedded panels, plugin filter.
const source = fileURLToPath(new URL('../', import.meta.url));
async function load(entry) {
  const bundle = await build({
    stdin: { contents: `import React from 'react'; import {renderToStaticMarkup} from 'react-dom/server'; import * as view from '${entry}'; export const render = (name, props) => renderToStaticMarkup(React.createElement(view[name], props)); export { view };`, resolveDir: source, loader: 'jsx' },
    bundle: true, platform: 'node', format: 'esm', write: false, jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
    banner: { js: `import {createRequire as testCreateRequire} from 'node:module'; const require = testCreateRequire(${JSON.stringify(new URL('../package.json', import.meta.url).href)});` },
  });
  return import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
}
const nativeCompilerAvailable = process.platform === 'win32' || existsSync(new URL('../node_modules/@esbuild/linux-x64/bin/esbuild', import.meta.url));
const skip = nativeCompilerAvailable ? false : 'native esbuild missing';
const request = async () => ({ ok: true, json: async () => ({}) });
const instance = { id: 'public-01', name: 'Public 01', port: 28960 };

test('B3 page: instance selector, all sub-items and the setup path', { skip }, async () => {
  const { render, view } = await load('./lib/b3-workspace.jsx');
  assert.deepEqual(view.B3_SECTIONS.map(([id]) => id), ['overview', 'manager', 'plugins', 'integration', 'database', 'admin']);
  const en = render('B3Workspace', { de: false, request, initialInstances: [instance, { id: 'clan', name: 'Clan', port: 28961 }] });
  assert.match(en, /Server instance/);
  assert.match(en, /<option value="public-01"[^>]*>Public 01 · public-01 · UDP 28960<\/option>/);
  assert.match(en, /role="tablist"/);
  for (const label of ['Overview', 'Manager', 'Plugins', 'CoD4x connection', 'Database', 'Administration']) assert.match(en, new RegExp(`role="tab"[^>]*>${label}<`), label);
  assert.match(en, /aria-selected="true"[^>]*>Overview</);
  assert.match(en, /How to set up B3/);
  assert.match(en, /B3 process · Public 01/);
  assert.match(en, /Remote Linux/);
  // "Open B3" on an instance card preselects that instance.
  const clan = render('B3Workspace', { de: false, request, initialInstances: [instance, { id: 'clan', name: 'Clan', port: 28961 }], initialInstanceId: 'clan' });
  assert.match(clan, /<option value="clan" selected="">/);
  assert.match(clan, /B3 process · Clan/);
  const de = render('B3Workspace', { de: true, request, initialInstances: [instance] });
  assert.match(de, /So richtest du B3 ein/);
  assert.match(de, /CoD4x-Verbindung/);
});

test('B3 page without instances points to Runtime', { skip }, async () => {
  const { render } = await load('./lib/b3-workspace.jsx');
  const html = render('B3Workspace', { de: false, request, initialInstances: [] });
  assert.match(html, /No server instance yet/);
  assert.match(html, /Open Runtime/);
  assert.doesNotMatch(html, /B3 process ·/);
});

test('B3 panels render as open sections on the B3 page and stay collapsed elsewhere', { skip }, async () => {
  const runtime = await load('./lib/instance-b3-runtime.jsx');
  const embedded = runtime.render('InstanceB3Runtime', { instance, request, de: false, embedded: true });
  assert.match(embedded, /^<section aria-label="B3 manager"[^>]*><h3[^>]*>B3 manager<\/h3>/);
  assert.doesNotMatch(embedded, /CoD4x connection \(b3hide\)|Plugins \(eBc-B3\)/, 'no nested connection and plugin panels');
  const collapsed = runtime.render('InstanceB3Runtime', { instance, request, de: false });
  assert.match(collapsed, /^<details[^>]*><summary>B3 manager<\/summary>/);
  assert.match(collapsed, /CoD4x connection \(b3hide\)/);
  assert.match(collapsed, /Plugins \(eBc-B3\)/);
  for (const [entry, name, title] of [['./lib/instance-b3-database.jsx', 'InstanceB3Database', 'B3 database (MySQL/MariaDB)'], ['./lib/instance-b3-admin.jsx', 'InstanceB3Admin', 'B3 administration'], ['./lib/instance-b3-plugins.jsx', 'InstanceB3Plugins', 'Plugins (eBc-B3)'], ['./lib/instance-b3-integration.jsx', 'InstanceB3Integration', 'CoD4x connection (b3hide)']]) {
    const { render } = await load(entry);
    assert.ok(render(name, { instance, request, de: false, embedded: true }).startsWith(`<section aria-label="${title}"`), name);
    assert.match(render(name, { instance, request, de: false }), /^<details/, name);
  }
});

const plugin = (name, overrides = {}) => ({ name, source: 'shipped', enabled: false, sha256: null, configType: null, requires: [], reason: null, state: 'DISABLED', ...overrides });
const PLUGINS = [
  plugin('admin', { source: 'fixed', state: 'ENABLED', enabled: true }),
  plugin('welcome', { state: 'ENABLED', enabled: true }),
  plugin('xlrstats', { state: 'NOT_APPROVED', sha256: 'a'.repeat(64) }),
  plugin('spree'),
  plugin('mine', { source: 'custom', state: 'INTEGRITY_MISMATCH' }),
  plugin('needy', { requires: { plugins: ['spree'], pythonModules: [] } }),
];

test('plugins: summary, filter and search', { skip }, async () => {
  const { render, view } = await load('./lib/instance-b3-plugins.jsx');
  const names = list => list.map(entry => entry.name);
  assert.deepEqual(names(view.filterPlugins(PLUGINS)), names(PLUGINS));
  assert.deepEqual(names(view.filterPlugins(PLUGINS, 'enabled')), ['admin', 'welcome']);
  assert.deepEqual(names(view.filterPlugins(PLUGINS, 'attention')), ['xlrstats', 'mine', 'needy']);
  assert.deepEqual(names(view.filterPlugins(PLUGINS, 'custom')), ['mine']);
  assert.deepEqual(names(view.filterPlugins(PLUGINS, 'all', ' WEL ')), ['welcome']);
  const html = render('B3PluginsPanel', { data: { plugins: PLUGINS }, de: false, initialFilter: 'attention' });
  assert.match(html, /6 plugins · 2 enabled · 3 need attention/);
  assert.match(html, /aria-pressed="true"[^>]*>Needs attention</);
  assert.match(html, /<td>xlrstats<\/td>/);
  assert.doesNotMatch(html, /<td>welcome<\/td>/);
  const none = render('B3PluginsPanel', { data: { plugins: PLUGINS }, de: true, initialQuery: 'zzz' });
  assert.match(none, /Kein Plugin passt zu Filter und Suche/);
  assert.match(none, /6 Plugins · 2 aktiv · 3 brauchen Aufmerksamkeit/);
});

// Codex review of #125: a read-only role gets a note instead of a permission error, and the
// B3 status of a newly selected instance does not keep the error of the previous one.
test('B3 page in a browser: read-only note, and a fresh status per instance', { skip }, async t => {
  const { launchBrowser } = await import('./support/ui-browser.mjs');
  const browser = await launchBrowser();
  if (!browser) return t.skip('no Chromium available (set COD4X_TEST_CHROMIUM)');
  t.after(() => browser.close());
  const bundle = await build({
    stdin: { contents: `import React, { useState } from 'react'; import { createRoot } from 'react-dom/client'; import { flushSync } from 'react-dom';
      import { B3DependencyPanel } from './lib/b3-dependency-panel.jsx'; import { B3Overview } from './lib/b3-workspace.jsx';
      const reply = (ok, body) => ({ ok, status: ok ? 200 : 500, json: async () => body });
      window.calls = [];
      const viewer = async route => { window.calls.push(route); return route === '/api/rbac/me' ? reply(true, { permissions: ['diagnostics.read'] }) : reply(false, { code: 'FORBIDDEN' }); };
      const status = async route => { window.calls.push(route); if (route.includes('/b3/environment') || route === '/api/rbac/me') return reply(true, { permissions: [] }); return route.includes('/broken/') ? reply(false, { code: 'B3_STATUS_FAILED' }) : reply(true, { b3: { runtime: { status: 'STOPPED', running: false }, health: { status: 'DOWN' } } }); };
      function Switcher() { const [id, setId] = useState('broken'); window.pick = setId; return React.createElement(B3Overview, { instance: { id, name: id }, request: status, de: false, onSection: () => {} }); }
      createRoot(document.getElementById('a')).render(React.createElement(B3DependencyPanel, { request: viewer, de: false, embedded: true }));
      createRoot(document.getElementById('b')).render(React.createElement(Switcher));`, resolveDir: source, loader: 'jsx' },
    bundle: true, format: 'iife', write: false, jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
  });
  const page = await browser.newPage();
  await page.setContent('<div id="a"></div><div id="b"></div>');
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  await page.locator('#a').getByText('Only a role with the configuration permission').waitFor({ timeout: 10000 });
  assert.equal(await page.locator('#a [role=alert]').count(), 0, 'no permission error for a read-only role');
  assert.ok(!(await page.evaluate(() => window.calls)).includes('/api/b3/environment'), 'settings not requested');
  await page.getByText('B3_STATUS_FAILED').waitFor({ timeout: 10000 });
  await page.evaluate(() => window.pick('public-01'));
  await page.locator('#b').getByText('STOPPED').waitFor({ timeout: 10000 });
  assert.equal(await page.getByText('B3_STATUS_FAILED').count(), 0, 'the old error is gone');
});
