import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {withDemoRadarCsp, DEMO_RADAR_CSP, DESKTOP_CSP} from '../lib/desktop-csp.mjs';
import {MENU_LABELS, MENU_GUIDE} from '../lib/overview-guide.mjs';

test('demo radar page gets a CSP without any outside connection', () => {
  const html = withDemoRadarCsp('<html><head></head></html>');
  assert.match(html, /Content-Security-Policy/);
  assert.doesNotMatch(DEMO_RADAR_CSP, /https?:|unsafe/);
  assert.throws(() => withDemoRadarCsp(html), /CSP_INJECTION_FAILED/);
});

test('desktop page may frame only itself', () => {
  assert.match(DESKTOP_CSP, /frame-src 'self'/);
});

test('demo radar menu entry is described and its license files ship', () => {
  assert.ok(MENU_LABELS.demoradar);
  assert.ok(MENU_GUIDE.some(([id]) => id === 'demoradar'));
  for (const f of ['LICENSE', 'NOTICE.md', 'LICENSES/AGPL-3.0.txt']) assert.ok(fs.existsSync(new URL('../demo-radar/' + f, import.meta.url)), f);
});
