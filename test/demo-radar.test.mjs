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

test('demo radar bundle needs no eval (its CSP forbids it)', {timeout: 120000}, async () => {
  const {spawnSync} = await import('node:child_process');
  const os = await import('node:os');
  const path = await import('node:path');
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'demo-radar-'));
  try {
    const run = spawnSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '-c', 'vite.demo-radar.config.js', '--outDir', out, '--emptyOutDir'], {encoding: 'utf8'});
    assert.equal(run.status, 0, run.stdout + run.stderr);
    for (const f of fs.readdirSync(path.join(out, 'assets')).filter(n => n.endsWith('.js'))) {
      const code = fs.readFileSync(path.join(out, 'assets', f), 'utf8');
      assert.doesNotMatch(code, /(^|[^\w.$])Function\(|\beval\(/, f);
    }
  } finally { fs.rmSync(out, {recursive: true, force: true}); }
});
