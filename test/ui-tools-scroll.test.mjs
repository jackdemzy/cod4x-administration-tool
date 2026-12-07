import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildDesktopPage, launchBrowser, openApp, startBackend } from './support/ui-browser.mjs';

// Native test run (main c302734): a click on "Tools" scrolled the whole window down to the GSC assistant
// and the side menu out of view. Cause: the assistant's auto-scroll used scrollIntoView, which scrolls every
// scrollable ancestor (the document too), not only the message list. Window size played no part: the Tools
// page is always taller than the window. Checked here from a small window up to a maximized 1440p one.
const VIEWPORTS = [{ width: 1024, height: 640 }, { width: 1400, height: 900 }, { width: 1920, height: 1080 }, { width: 2560, height: 1440 }];

let built;
test.before(async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cod4x-tools-scroll-'));
  built = { outDir, indexHtml: await buildDesktopPage(outDir) };
});
test.after(() => { if (built) fs.rmSync(built.outDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });

test('opening Tools keeps the window at the top and the side menu in view, at every window size', async t => {
  const browser = await launchBrowser();
  if (!browser) return t.skip('no Chromium available (set COD4X_TEST_CHROMIUM)');
  t.after(() => browser.close());
  for (const viewport of VIEWPORTS) {
    // A fresh backend per window size: the first sign-in sets up the administrator.
    const backend = await startBackend();
    const { context, page } = await openApp(browser, { indexHtml: built.indexHtml, backend, viewport });
    try {
      const buttons = page.locator('nav button');
      // element.click(): Playwright's click first scrolls a partly hidden button into view (windows-latest
      // at 1024x640: 2 px), which would hide what the page itself does.
      await buttons.last().evaluate(button => button.click());
      await page.getByRole('status').filter({ hasText: /Loading section|Bereich wird geladen/ }).waitFor({ state: 'detached', timeout: 15000 });
      await page.locator('input[aria-label]').last().waitFor({ timeout: 15000 });
      await page.waitForTimeout(800); // longer than a smooth scroll would take
      const state = await page.evaluate(() => {
        // The page frame must stay put; only the assistant's message list may scroll.
        const scrolled = [['document', document.scrollingElement], ...['.app-shell', '.app-sidebar', '.app-main'].map(sel => [sel, document.querySelector(sel)])]
          .filter(([, el]) => el && el.scrollTop > 0).map(([name, el]) => `${name} ${el.scrollTop}`);
        const nav = document.querySelector('nav').getBoundingClientRect();
        return { scrollY: window.scrollY, scrolled, navTop: nav.top };
      });
      const label = `${viewport.width}x${viewport.height}`;
      assert.equal(state.scrollY, 0, `${label}: window scrolled`);
      assert.ok(state.navTop >= 0 && state.navTop < viewport.height, `${label}: side menu out of view (top ${state.navTop})`);
      assert.deepEqual(state.scrolled, [], `${label}: scrolled page frame`);
    } finally { await context.close(); await backend.stop(); }
  }
});
