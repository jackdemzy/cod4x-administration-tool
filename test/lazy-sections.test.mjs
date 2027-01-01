import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildDesktopPage, launchBrowser, openApp, startBackend } from './support/ui-browser.mjs';

// Block 24 phase G: the panels of the runtime, monitoring and Remote Linux pages are separate
// chunks that load with their page; the start file does not contain them.
const LAZY = ['remote-hosts', 'remote-access-panel', 'monitor-dashboard', 'instance-b3-runtime', 'instance-b3-admin', 'instance-b3-database', 'instance-plugin-manager', 'restore-points-panel', 'b3-dependency-panel', 'b3-workspace', 'instance-b3-plugins', 'instance-b3-integration', 'instance-rcon-console', 'instance-master-status', 'instance-credential-editor', 'instance-config-editor', 'instance-online-players'];

let built;
test.before(async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cod4x-lazy-'));
  built = { outDir, indexHtml: await buildDesktopPage(outDir) };
});
test.after(() => { if (built) fs.rmSync(built.outDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });

test('phase G: rarely used panels are own chunks, and the start file does not contain them', () => {
  const assets = fs.readdirSync(path.join(built.outDir, 'assets'));
  for (const name of LAZY) assert.ok(assets.some(file => file.startsWith(`${name}-`) && file.endsWith('.js')), `${name} chunk`);
  const html = fs.readFileSync(built.indexHtml, 'utf8');
  const entry = /<script type="module" crossorigin src="\.\/assets\/([^"]+\.js)"><\/script>/.exec(html)?.[1];
  assert.ok(entry, 'entry script');
  const start = fs.readFileSync(path.join(built.outDir, 'assets', entry), 'utf8');
  // An error code that exists only in lib/remote-hosts.jsx.
  assert.ok(!start.includes('REMOTE_CORE_OUTSIDE_IMPORT'), 'remote-hosts code is not in the start file');
  // B3 main menu item (2026-12-09): the B3 panels load on demand from the B3 page's own chunk.
  const workspaceFile = assets.find(file => file.startsWith('b3-workspace-') && file.endsWith('.js'));
  assert.ok(workspaceFile, 'b3-workspace chunk');
  assert.ok(start.includes('./b3-workspace-'), 'the start file loads the B3 page on demand');
  const workspace = fs.readFileSync(path.join(built.outDir, 'assets', workspaceFile), 'utf8');
  const pluginsFile = assets.find(file => file.startsWith('plugins-workspace-') && file.endsWith('.js'));
  assert.ok(pluginsFile && start.includes('./plugins-workspace-'), 'the Plugins page is its own chunk');
  const pluginsPage = fs.readFileSync(path.join(built.outDir, 'assets', pluginsFile), 'utf8');
  for (const name of LAZY) assert.ok(start.includes(`./${name}-`) || pluginsPage.includes(`./${name}-`) || (name.includes('b3') && workspace.includes(`./${name}-`)), `${name} loads on demand`);
  assert.ok(!/<link rel="modulepreload"[^>]*(remote-hosts|monitor-dashboard|instance-b3)/.test(html), 'no preload of lazy chunks in the page');
});

test('phase G: the lazy pages load from file:// under the desktop CSP and render', async t => {
  const browser = await launchBrowser();
  if (!browser) return t.skip('no Chromium available (set COD4X_TEST_CHROMIUM)');
  t.after(() => browser.close());
  const backend = await startBackend();
  t.after(() => backend.stop());
  const { page, errors } = await openApp(browser, { indexHtml: built.indexHtml, backend });
  for (const [label, check] of [
    ['Runtime', page.getByText('Legacy single runtime (compatibility)', { exact: true })],
    ['B3', page.getByText('How to set up B3', { exact: true })],
    ['Monitoring', page.getByText(/Last checked|First check/).first()],
    ['Remote Linux', page.getByText('Manage Linux servers over SSH')],
  ]) {
    await page.locator('nav button').filter({ hasText: label }).click();
    await page.getByRole('status').filter({ hasText: 'Loading section' }).waitFor({ state: 'detached', timeout: 15000 }).catch(() => {});
    assert.equal(await page.getByRole('status').filter({ hasText: 'Loading section' }).count(), 0, `${label}: still loading`);
    await check.waitFor({ timeout: 15000 });
    assert.equal(await page.getByText('COD4X CONTROL page error').count(), 0, `${label}: no error boundary`);
  }
  const relevant = errors.filter(text => /Content Security Policy|Failed to fetch dynamically imported module|ChunkLoadError|Refused to/i.test(text));
  assert.deepEqual(relevant, [], 'no CSP or chunk load errors');
});
