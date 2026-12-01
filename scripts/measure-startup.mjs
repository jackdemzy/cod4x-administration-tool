// Block 24 phase G: startup time of the backend and size of the built bundles.
//   npm run build && node scripts/measure-startup.mjs [--runs 5] [--out perf/before.json]
// The backend is started like the desktop app starts it (fresh data root, loopback, desktop
// token) and timed from spawn until /api/auth/status answers 200. The page is timed in Chromium
// until its first render. Bundle sizes are raw and gzip.
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  if (!sorted.length) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function bundleSizes(dir) {
  const out = [];
  const walk = current => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(js|css|html)$/.test(entry.name)) {
        const data = fs.readFileSync(full);
        out.push({ file: path.relative(dir, full).split(path.sep).join('/'), bytes: data.length, gzip: zlib.gzipSync(data, { level: 9 }).length });
      }
    }
  };
  walk(dir);
  return out.sort((a, b) => a.file.localeCompare(b.file));
}

const freePort = () => new Promise((resolve, reject) => {
  const server = net.createServer().once('error', reject).listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)); });
});

export async function measureBackend({ runs = 5 } = {}) {
  const times = [];
  for (let run = 0; run < runs; run++) {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cod4x-startup-')));
    const port = await freePort();
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^COD4X_/i.test(key)));
    Object.assign(env, { PORT: String(port), HOST: '127.0.0.1', COD4X_DATA_ROOT: path.join(root, 'data'), COD4X_INSTALL_ROOT: path.join(root, 'installations'), COD4X_RUNTIME_ROOT: root, COD4X_DESKTOP_CLIENT_TOKEN: crypto.randomBytes(32).toString('hex') });
    const started = performance.now();
    const child = spawn(process.execPath, [path.join(ROOT, 'installer-server.mjs')], { cwd: root, env, stdio: 'ignore', windowsHide: true });
    const closed = new Promise(resolve => child.once('close', resolve));
    try {
      for (;;) {
        if (child.exitCode !== null) throw new Error('backend exited during startup');
        if (performance.now() - started > 30_000) throw new Error('backend did not answer within 30 s');
        try { if ((await fetch(`http://127.0.0.1:${port}/api/auth/status`, { signal: AbortSignal.timeout(500) })).ok) break; } catch {}
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      times.push(Math.round(performance.now() - started));
    } finally {
      child.kill('SIGTERM');
      await closed;
      fs.rmSync(root, { recursive: true, force: true });
    }
  }
  return { healthMs: median(times), runs: times };
}

// Time from navigation until the React root has rendered its first element (parse, execute and
// first render of the start bundle), median of `runs`, in a headless Chromium. No backend is
// needed: the first screen ("loading") renders before any request returns.
export async function measureRenderer({ indexHtml, runs = 5, executablePath = process.env.COD4X_TEST_CHROMIUM } = {}) {
  let chromium;
  try { ({ chromium } = await import('playwright-core')); } catch { return null; }
  const candidates = [executablePath && { executablePath }, ...fs.existsSync('/opt/pw-browsers') ? fs.readdirSync('/opt/pw-browsers').filter(name => /^chromium-\d+$/.test(name)).map(name => ({ executablePath: path.join('/opt/pw-browsers', name, 'chrome-linux64', 'chrome') })) : [], { channel: 'chrome' }].filter(Boolean);
  let browser = null;
  for (const options of candidates) { try { browser = await chromium.launch({ ...options, args: ['--no-sandbox', '--allow-file-access-from-files'] }); break; } catch {} }
  if (!browser) return null;
  try {
    const times = [];
    for (let run = 0; run < runs; run++) {
      const page = await (await browser.newContext()).newPage();
      await page.goto(pathToFileURL(indexHtml).href, { waitUntil: 'commit' });
      await page.waitForFunction(() => document.getElementById('root')?.firstElementChild, null, { timeout: 15000 });
      times.push(Math.round(await page.evaluate(() => performance.now())));
      await page.context().close();
    }
    return { firstRenderMs: median(times), runs: times };
  } finally { await browser.close(); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = name => { const index = process.argv.indexOf(name); return index > 0 ? process.argv[index + 1] : null; };
  const runs = Number(arg('--runs') || 5);
  const backend = await measureBackend({ runs });
  const renderer = await measureRenderer({ indexHtml: path.join(ROOT, 'dist', 'index.html'), runs });
  const bundles = { desktop: bundleSizes(path.join(ROOT, 'dist')).filter(entry => !entry.file.startsWith('remote/')), remote: bundleSizes(path.join(ROOT, 'dist', 'remote')) };
  const result = { node: process.version, platform: `${process.platform}-${process.arch}`, cpus: os.cpus().length, backend, renderer, bundles };
  const out = arg('--out');
  if (out) { fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true }); fs.writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`); }
  console.log(JSON.stringify(result, null, 2));
}
