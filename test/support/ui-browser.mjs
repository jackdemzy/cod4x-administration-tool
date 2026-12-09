// Block 24 phases G and H: the built desktop page in a real Chromium against a real backend.
// The page is loaded from file:// like Electron loads it; its requests to 127.0.0.1:8787 are
// forwarded to a backend on a free port with the desktop header Electron would add.
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const APP_ORIGIN = 'http://127.0.0.1:8787';

// A Chromium to drive: COD4X_TEST_CHROMIUM, the Playwright browser of this machine, or an installed
// Chrome (GitHub runners have one). null when there is none; the caller skips. With
// COD4X_REQUIRE_BROWSER=1 (the CI accessibility job) a missing browser is an error, not a skip.
export async function launchBrowser() {
  const browser = await findBrowser();
  if (!browser && process.env.COD4X_REQUIRE_BROWSER === '1') throw new Error('no Chromium found, but COD4X_REQUIRE_BROWSER=1');
  return browser;
}

async function findBrowser() {
  let chromium;
  try { ({ chromium } = await import('playwright-core')); } catch { return null; }
  const candidates = [];
  if (process.env.COD4X_TEST_CHROMIUM) candidates.push({ executablePath: process.env.COD4X_TEST_CHROMIUM });
  for (const base of ['/opt/pw-browsers']) {
    try {
      for (const dir of fs.readdirSync(base).filter(name => /^chromium-\d+$/.test(name)).sort().reverse()) {
        for (const sub of ['chrome-linux64/chrome', 'chrome-linux/chrome']) if (fs.existsSync(path.join(base, dir, sub))) candidates.push({ executablePath: path.join(base, dir, sub) });
      }
    } catch {}
  }
  candidates.push({ channel: 'chrome' });
  for (const options of candidates) {
    try { return await chromium.launch({ ...options, headless: true, args: ['--no-sandbox', '--allow-file-access-from-files'] }); } catch {}
  }
  return null;
}

// Builds the desktop page into a temporary folder (the checked-in dist/ may be stale or absent).
export async function buildDesktopPage(outDir) {
  const { build } = await import('vite');
  await build({ root: ROOT, configFile: path.join(ROOT, 'vite.config.js'), logLevel: 'silent', build: { outDir, emptyOutDir: true } });
  return path.join(outDir, 'index.html');
}

const freePort = () => new Promise((resolve, reject) => {
  const server = net.createServer().once('error', reject).listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)); });
});

export async function startBackend() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cod4x-ui-')));
  const port = await freePort();
  const token = crypto.randomBytes(32).toString('hex');
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^COD4X_/i.test(key)));
  Object.assign(env, { PORT: String(port), HOST: '127.0.0.1', COD4X_DATA_ROOT: path.join(root, 'data'), COD4X_INSTALL_ROOT: path.join(root, 'installations'), COD4X_RUNTIME_ROOT: root, COD4X_DESKTOP_CLIENT_TOKEN: token });
  const child = spawn(process.execPath, [path.join(ROOT, 'installer-server.mjs')], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let diagnostics = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { diagnostics = (diagnostics + chunk).slice(-8000); });
  const closed = new Promise(resolve => child.once('close', resolve));
  const url = `http://127.0.0.1:${port}`;
  const stop = async () => {
    if (child.exitCode === null) { child.kill('SIGTERM'); await closed; }
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  };
  for (let attempt = 0; attempt < 300; attempt++) {
    if (child.exitCode !== null) break;
    try { if ((await fetch(`${url}/api/auth/status`, { signal: AbortSignal.timeout(500) })).ok) return { url, token, stop, diagnostics: () => diagnostics }; } catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  await stop();
  throw new Error(`backend did not start: ${diagnostics}`);
}

// Playwright's request context keeps idle sockets to the backend open longer than Node's HTTP
// keep-alive timeout (5 s). Under CI load a request can be written onto a socket the backend is
// closing at that moment, which fails with ECONNRESET ("socket hang up") before the backend saw it.
// Idempotent requests are sent again on a fresh socket; anything else fails as before.
async function fetchWithReconnect(route, options, method) {
  const idempotent = ['GET', 'HEAD', 'OPTIONS'].includes(String(method).toUpperCase());
  for (let attempt = 1; ; attempt++) {
    try { return await route.fetch(options); }
    catch (error) {
      if (!idempotent || attempt >= 3 || !/ECONNRESET|socket hang up/i.test(String(error?.message || error))) throw error;
    }
  }
}

// Opens the page signed in as a fresh administrator; onSignInPage(page) runs on the sign-in form first. Collects console errors and CSP reports.
export async function openApp(browser, { indexHtml, backend, lang = 'en', onSignInPage = null, viewport = { width: 1400, height: 900 } }) {
  const context = await browser.newContext({ viewport });
  await context.addInitScript(value => { try { localStorage.setItem('cod4x.ui.lang', value); } catch {} }, lang);
  await context.route(`${APP_ORIGIN}/**`, async route => {
    const request = route.request();
    const target = backend.url + request.url().slice(APP_ORIGIN.length);
    // Chromium sends "file://" as the origin of a file page where Electron sends "null"; the shim
    // translates both ways so the backend's real origin check runs unchanged.
    const headers = { ...request.headers(), 'x-cod4x-desktop': backend.token };
    if (headers.origin === 'file://') headers.origin = 'null';
    const response = await fetchWithReconnect(route, { url: target, headers }, request.method());
    const responseHeaders = response.headers();
    if (responseHeaders['access-control-allow-origin'] === 'null') responseHeaders['access-control-allow-origin'] = 'file://';
    await route.fulfill({ response, headers: responseHeaders });
  });
  const page = await context.newPage();
  const errors = [];
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('pageerror', error => errors.push(String(error)));
  await page.goto(pathToFileURL(indexHtml).href);
  await page.locator('input[autocomplete="username"]').waitFor({ timeout: 15000 });
  if (onSignInPage) await onSignInPage(page);
  const password = `Ui-${crypto.randomBytes(12).toString('hex')}-9!`;
  await page.locator('input[autocomplete="username"]').fill('uiadmin');
  await page.locator('input[type="password"]').first().fill(password);
  await page.locator('form button[type="submit"]').click();
  await page.locator('nav').waitFor({ timeout: 15000 });
  return { context, page, errors };
}
