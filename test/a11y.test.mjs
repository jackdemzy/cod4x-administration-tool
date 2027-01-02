import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { buildDesktopPage, launchBrowser, openApp, startBackend } from './support/ui-browser.mjs';

// Block 24 phase H: accessibility of the desktop app. axe-core checks the sign-in page and every
// page of the main menu in English and German against WCAG 2.1 A/AA; keyboard checks cover the
// focus order, the visible focus ring and the inline dialogs.
const require = createRequire(import.meta.url);
const AXE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const ROOT = path.resolve(import.meta.dirname, '..');
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

async function axeFindings(page) {
  // page.evaluate runs in the page's main world but is not subject to the page's CSP.
  if (!(await page.evaluate(() => typeof window.axe === 'object'))) await page.evaluate(AXE);
  const violations = await page.evaluate(async tags => (await window.axe.run(document, { runOnly: { type: 'tag', values: tags } })).violations
    .map(v => ({ id: v.id, impact: v.impact, nodes: v.nodes.map(n => n.target.join(' ')).slice(0, 5) })), TAGS);
  return violations.filter(v => v.impact === 'serious' || v.impact === 'critical');
}

let built;
test.before(async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cod4x-a11y-'));
  built = { outDir, indexHtml: await buildDesktopPage(outDir) };
});
test.after(() => { if (built) fs.rmSync(built.outDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });

for (const [lang, theme] of [['en', 'dark'], ['de', 'dark'], ['en', 'light']]) {
  test(`phase H: no serious or critical axe findings on the sign-in page and every page (${lang}, ${theme})`, async t => {
    const browser = await launchBrowser();
    if (!browser) return t.skip('no Chromium available (set COD4X_TEST_CHROMIUM)');
    t.after(() => browser.close());
    const backend = await startBackend();
    t.after(() => backend.stop());
    const findings = {};
    const { page } = await openApp(browser, { indexHtml: built.indexHtml, backend, lang, onSignInPage: async signIn => {
      const found = await axeFindings(signIn);
      if (found.length) findings['sign-in'] = found;
    } });
    if (theme === 'light') await page.getByRole('button', { name: 'Light', exact: true }).click();
    const pages = page.locator('nav button');
    const count = await pages.count();
    assert.ok(count >= 10, `main menu has its pages (${count})`);
    for (let index = 0; index < count; index++) {
      const button = pages.nth(index);
      const name = (await button.innerText()).replace(/\s+/g, ' ').trim();
      await button.click();
      // A section that does not finish loading fails here instead of axe checking only the fallback.
      await page.getByRole('status').filter({ hasText: /Loading section|Bereich wird geladen/ }).waitFor({ state: 'detached', timeout: 15000 });
      await page.waitForTimeout(300);
      const found = await axeFindings(page);
      // Every enabled control of the page is in the Tab order (no tabindex=-1, no positive tabindex).
      const unreachable = await page.evaluate(() => [...document.querySelectorAll('button,input,select,textarea,a[href]')]
        .filter(el => !el.disabled && el.type !== 'hidden' && el.getClientRects().length > 0 && (el.tabIndex < 0 || el.tabIndex > 0))
        .map(el => el.outerHTML.slice(0, 80)));
      if (unreachable.length) found.push({ id: 'tab-order', impact: 'serious', nodes: unreachable.slice(0, 5) });
      if (found.length) findings[name] = found;
    }
    assert.deepEqual(findings, {}, JSON.stringify(findings, null, 1));
  });
}

test('phase H: keyboard reaches the sign-in fields and the menu, with a visible focus ring', async t => {
  const browser = await launchBrowser();
  if (!browser) return t.skip('no Chromium available (set COD4X_TEST_CHROMIUM)');
  t.after(() => browser.close());
  const backend = await startBackend();
  t.after(() => backend.stop());
  const ring = page => page.evaluate(() => {
    const el = document.activeElement, style = getComputedStyle(el);
    return { tag: el.tagName, label: el.labels?.[0]?.textContent || el.getAttribute('aria-label') || el.textContent.trim().slice(0, 40), outline: style.outlineStyle, width: parseFloat(style.outlineWidth) };
  });
  const { page } = await openApp(browser, { indexHtml: built.indexHtml, backend, onSignInPage: async signIn => {
    const first = await ring(signIn);
    assert.equal(first.tag, 'INPUT', 'the sign-in page opens with the focus on the first field');
    assert.match(first.label, /user/i, 'the field has its caption as label');
    assert.notEqual(first.outline, 'none', 'focus ring is visible');
    assert.ok(first.width >= 2, `focus ring is at least 2px (${first.width})`);
    await signIn.keyboard.press('Tab');
    const second = await ring(signIn);
    assert.equal(second.tag, 'INPUT');
    assert.match(second.label, /password/i);
  } });
  const nav = page.locator('nav button');
  const inNav = () => page.evaluate(() => document.activeElement?.closest('nav') !== null);
  for (let step = 0; step < 40 && !(await inNav()); step++) await page.keyboard.press('Tab');
  assert.equal(await inNav(), true, 'Tab reaches the main menu');
  const focused = await ring(page);
  assert.equal(focused.tag, 'BUTTON');
  assert.notEqual(focused.outline, 'none');
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.closest('nav') !== null), true, 'Tab moves along the menu');
  const target = nav.filter({ hasText: 'Audit' });
  await target.focus();
  await page.keyboard.press('Enter');
  await page.getByText('Logging & Audit Trail').waitFor({ timeout: 10000 });
  // Scrollable lists are reachable by keyboard.
  await nav.filter({ hasText: 'RCON Reference' }).click();
  assert.equal(await page.locator('[role="region"][tabindex="0"]').count() >= 1, true, 'RCON list is a focusable region');
});

test('phase H: an inline dialog takes the focus, closes on Escape and gives the focus back', async t => {
  const browser = await launchBrowser();
  if (!browser) return t.skip('no Chromium available (set COD4X_TEST_CHROMIUM)');
  t.after(() => browser.close());
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cod4x-dialog-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  await build({
    stdin: {
      contents: `import { createElement as h, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { HostKeyDialog } from './lib/remote-hosts.jsx';
function App() {
  const [open, setOpen] = useState(false);
  return h('div', null, h('button', { id: 'opener', onClick: () => setOpen(true) }, 'Add host'),
    open && h(HostKeyDialog, { de: false, host: { id: 'h1', host: 'example' }, fingerprint: { sha256Hex: 'ab'.repeat(32), sha256Base64: 'q'.repeat(43) + '=' }, confirmed: false, onConfirm() {}, onTrust() {}, onCancel: () => setOpen(false) }));
}
createRoot(document.getElementById('root')).render(h(App));`,
      resolveDir: ROOT, loader: 'jsx',
    },
    bundle: true, format: 'iife', outfile: path.join(dir, 'app.js'), jsx: 'automatic', logLevel: 'silent',
    define: { 'process.env.NODE_ENV': '"production"' },
  });
  fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><html lang="en"><body><div id="root"></div><script src="app.js"></script></body></html>');
  const page = await browser.newPage();
  await page.goto(pathToFileURL(path.join(dir, 'index.html')).href);
  await page.locator('#opener').focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Verify host key' });
  await dialog.waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('role')), 'dialog', 'focus moves into the dialog');
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => document.activeElement.id), 'opener', 'focus returns to the opener');
});

test('phase H: the phone web app (/remote/) has no serious or critical axe findings', async t => {
  const browser = await launchBrowser();
  if (!browser) return t.skip('no Chromium available (set COD4X_TEST_CHROMIUM)');
  t.after(() => browser.close());
  const bundle = await build({
    stdin: { contents: `import React from 'react'; import { renderToStaticMarkup } from 'react-dom/server'; import * as app from './lib/remote-app.jsx';
export const render = (name, props) => renderToStaticMarkup(React.createElement(app[name], props));`, resolveDir: ROOT, loader: 'jsx' },
    bundle: true, platform: 'node', format: 'esm', write: false, jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' }, logLevel: 'silent',
    banner: { js: `import { createRequire as a11yRequire } from 'node:module'; const require = a11yRequire(${JSON.stringify(pathToFileURL(path.join(ROOT, 'package.json')).href)});` },
  });
  const { render } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
  const info = { version: '4.18.32', sourceUrl: 'https://github.com/jackdemzy/cod4x-administration-tool' };
  const session = { user: { username: 'phone', role: 'operator' }, monitor: true };
  const servers = [{ id: 'main', name: 'Main', up: true, players: 3 }];
  const views = {
    'login en': ['en', render('RemoteLogin', { onLogin() {}, setLang() {} })],
    'login de with error': ['de', render('RemoteLogin', { onLogin() {}, setLang() {}, de: true, initialError: { code: 'REMOTE_LOGIN_REQUIRED' } })],
    'dashboard en': ['en', render('RemoteApp', { initialInfo: info, initialLang: 'en', initialSession: session })],
    'dashboard de': ['de', render('RemoteApp', { initialInfo: info, initialLang: 'de', initialSession: session })],
    'actions en': ['en', render('ActionsPanel', { initial: { allowed: true, servers } })],
  };
  for (const [name, [, markup]] of Object.entries(views)) assert.match(markup, /<(input|button)\b/, `${name} renders its controls`);
  const css = fs.readFileSync(path.join(ROOT, 'src', 'remote.css'), 'utf8');
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const findings = {};
  for (const [name, [lang, markup]] of Object.entries(views)) {
    await page.setContent(`<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><title>COD4X Monitor</title><style>${css}</style></head><body><div id="root">${markup}</div></body></html>`);
    const found = await axeFindings(page);
    if (found.length) findings[name] = found;
  }
  assert.deepEqual(findings, {}, JSON.stringify(findings, null, 1));
});

test('phase H: a wrong value marks its field and names the error at the field', async t => {
  const browser = await launchBrowser();
  if (!browser) return t.skip('no Chromium available (set COD4X_TEST_CHROMIUM)');
  t.after(() => browser.close());
  const backend = await startBackend();
  t.after(() => backend.stop());
  const { page } = await openApp(browser, { indexHtml: built.indexHtml, backend });
  await page.locator('nav button').filter({ hasText: 'Server Config' }).click();
  const clients = page.getByLabel('sv_maxclients', { exact: true });
  await clients.waitFor({ timeout: 10000 });
  await clients.fill('99');
  assert.equal(await clients.getAttribute('aria-invalid'), 'true');
  const described = await clients.evaluate(el => (el.getAttribute('aria-describedby') || '').split(' ').map(id => document.getElementById(id)?.textContent || '').join(' | '));
  assert.match(described, /1–64/, 'the error text is the field description');
  assert.match(await page.locator('[aria-live="polite"]').first().innerText(), /sv_maxclients: 1–64/, 'summary sits in a live region');
  await clients.fill('18');
  assert.equal(await clients.getAttribute('aria-invalid'), null, 'fixed value clears the mark');
  const customMod = page.getByLabel('Custom mod path', { exact: true });
  await customMod.fill('../outside');
  assert.equal(await customMod.getAttribute('aria-invalid'), 'true', 'a bad custom mod path marks its field');
  await customMod.fill('');
  assert.equal(await customMod.getAttribute('aria-invalid'), null);
});
