// Block 24 phase D: build the upgrade fixtures in test/fixtures/upgrade/<stand>/ from old
// releases. For each stand the script checks out the release (git worktree), installs its
// production dependencies, runs THAT release's backend and fills it through its own HTTP API:
// administrator, vault, two instances with an RCON password, a config profile, restore points
// where the release has them. The data root is then copied with the temp path replaced by
// @@ROOT@@ (the test puts it back at the same fixed path), so test/upgrade.test.mjs can start
// today's backend on it.
//
//   node scripts/make-upgrade-fixtures.mjs [stand ...]      (Linux, needs git and npm)
//
// All secrets are fixture-only: administrator UPGRADE_ADMIN, vault passphrase VAULT_PASSPHRASE.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { claimFixedRoot, FIXED_ROOT_MARKER } from '../test/support/e2e-backend.mjs';

const run = promisify(execFile);
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(REPO, 'test', 'fixtures', 'upgrade');

export const UPGRADE_ADMIN = Object.freeze({ username: 'upgradeAdmin', password: 'Upgrade-fixture-only-1A!' });
export const VAULT_PASSPHRASE = 'upgrade-fixture-only';
export const RCON_PASSWORD = 'UpgradeRcon12345';
export const ROOT_PLACEHOLDER = '@@ROOT@@';

// Releases as they were tagged in main's history (package.json version of that commit).
export const STANDS = Object.freeze([
  { name: '4.18.3', sha: 'c4c4de6', note: 'oldest release in the repository' },
  { name: '4.18.3-minimal', sha: 'c4c4de6', minimal: true, note: 'instances only: no vault, no profile' },
  { name: '4.18.22', sha: '4304d67', note: 'multi-server' },
  { name: '4.18.25', sha: 'fe62ef2', note: 'Docker and remote Linux' },
  { name: '4.18.27', sha: '8925ecb', note: 'restore points' },
  { name: '4.18.31', sha: 'e6b562b', note: 'last release before the component-version migration (#84)' },
]);

// Linux only: the instances in the fixtures are Linux instances with Linux paths.
export const upgradeRoot = name => path.join('/tmp', `cod4x-upgrade-${name}`);

const freePort = async () => {
  const server = net.createServer();
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const { port } = server.address();
  await new Promise(resolve => server.close(resolve));
  return port;
};

async function startBackend(serverFile, root) {
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^COD4X_/i.test(key)));
  Object.assign(env, { PORT: String(port), HOST: '127.0.0.1', COD4X_DATA_ROOT: path.join(root, 'data'), COD4X_INSTALL_ROOT: path.join(root, 'installations'), COD4X_RUNTIME_ROOT: root, COD4X_DESKTOP_CLIENT_TOKEN: crypto.randomBytes(32).toString('hex') });
  const child = spawn(process.execPath, [serverFile], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { output = (output + chunk).slice(-8000); });
  const closed = new Promise(resolve => child.once('close', resolve));
  for (let attempt = 0; attempt < 150 && child.exitCode === null; attempt++) {
    try { if ((await fetch(`${url}/api/auth/status`, { signal: AbortSignal.timeout(500) })).ok) break; } catch {}
    await delay(100);
  }
  let token = null;
  const request = async (route, body, method = body ? 'POST' : 'GET') => {
    const response = await fetch(`${url}${route}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(route === '/api/auth/init' ? { 'X-COD4X-Desktop': env.COD4X_DESKTOP_CLIENT_TOKEN } : {}) /* low finding 2 */ }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20000) });
    return { status: response.status, json: await response.json().catch(() => null) };
  };
  const stop = async () => { if (child.exitCode === null) { child.kill('SIGTERM'); await closed; } };
  return { request, stop, setToken: value => { token = value; }, output: () => output };
}

const ok = (response, what) => assert.ok(response.status >= 200 && response.status < 300, `${what}: HTTP ${response.status} ${JSON.stringify(response.json)}`);

async function fill(backend, root, stand) {
  const { request } = backend;
  const init = await request('/api/auth/init', UPGRADE_ADMIN);
  ok(init, 'admin init');
  backend.setToken(init.json.token);
  const baseGame = path.join(root, 'game');
  for (const dir of ['main', 'zone/english']) await fs.mkdir(path.join(baseGame, dir), { recursive: true });
  await fs.writeFile(path.join(baseGame, 'main', 'iw_00.iwd'), 'structural test fixture');
  await fs.writeFile(path.join(baseGame, 'zone', 'english', 'common_mp.ff'), 'structural test fixture');
  await fs.writeFile(path.join(baseGame, 'zone', 'localized.ff'), 'structural test fixture');
  const core = path.join(root, 'core', 'cod4x18_dedrun');
  await fs.mkdir(path.dirname(core), { recursive: true });
  await fs.writeFile(core, '#!/bin/sh\n# upgrade fixture core, never started\nexit 0\n', { mode: 0o755 });

  const legacyLabels = stand.sha === 'e6b562b';
  const instances = [
    { id: 'upgrade-a', port: 28960, version: legacyLabels ? '21.4' : '21.2' },
    { id: 'upgrade-b', port: 28961, version: legacyLabels ? '21.5' : '21.2' },
  ];
  for (const instance of instances) {
    ok(await request('/api/instances', { id: instance.id, name: instance.id, platform: 'linux', serverCore: { executablePath: core, version: instance.version }, basePath: baseGame, port: instance.port }), `create ${instance.id}`);
  }
  const expected = { instances: instances.map(({ id, port, version }) => ({ id, port, savedCoreLabel: version })), vaultEntries: [], restorePoints: 0, profiles: [] };
  if (stand.minimal) return expected;

  const vault = await request('/api/credentials/vault/initialize', { passphrase: VAULT_PASSPHRASE });
  ok(vault, 'vault init');
  if (vault.json?.vault?.locked !== false) ok(await request('/api/credentials/vault/unlock', { passphrase: VAULT_PASSPHRASE }), 'vault unlock');
  const credentials = await request('/api/instances/upgrade-a/credentials');
  ok(credentials, 'read credentials');
  ok(await request('/api/instances/upgrade-a/credentials/rcon', { expectedSha256: credentials.json.credentials.sha256, value: RCON_PASSWORD }), 'set rcon');
  expected.vaultEntries.push({ instance: 'upgrade-a', kind: 'rcon' });

  const profile = { name: 'upgrade-profile', config: { sv_hostname: 'Upgrade fixture', sv_maxclients: 18 } };
  const saved = await request('/api/config/profiles/save', profile);
  if (saved.status < 300) expected.profiles.push(profile.name);
  else console.warn(`  profile not saved (${saved.status} ${JSON.stringify(saved.json)}); left out of the fixture`);

  // The standard server: the operator adopts the core. 4.18.31 still accepted the labels that
  // #84 migrates (CoD4x 21.5, FPS Promod 3.00).
  const adopt = { path: path.join(root, 'legacy-home'), executablePath: core, baseGamePath: baseGame, cod4x: legacyLabels ? '21.5' : '21.2', fpsPromod: legacyLabels ? '3.00' : 'custom', platform: 'linux' };
  const adopted = await request('/api/runtime/adopt', adopt);
  if (adopted.status < 300) expected.runtime = { savedCod4x: adopt.cod4x, savedFpsPromod: adopt.fpsPromod };
  else console.warn(`  runtime adopt refused (${adopted.status} ${JSON.stringify(adopted.json)})`);

  const point = await request('/api/instances/upgrade-a/restore-points', {});
  if (point.status < 300) expected.restorePoints = 1;
  else if (point.status !== 404) console.warn(`  restore point refused (${point.status} ${JSON.stringify(point.json)})`);
  return expected;
}

// Copies every file below `from`, replacing the absolute temp root with the placeholder in
// text files. Logs carry no state to migrate. alerts.json holds a freshly generated Web Push
// (VAPID) private key; it stays out so no key material is committed (the backend makes a new one).
const SKIP_FILES = new Set(['alerts.json', FIXED_ROOT_MARKER]);
async function copyTree(from, to, root) {
  await fs.mkdir(to, { recursive: true });
  for (const entry of await fs.readdir(from, { withFileTypes: true })) {
    const source = path.join(from, entry.name), target = path.join(to, entry.name);
    if (entry.isDirectory()) { if (entry.name !== 'node_modules') await copyTree(source, target, root); continue; }
    if (!entry.isFile() || /\.log$/.test(entry.name) || SKIP_FILES.has(entry.name)) continue;
    const bytes = await fs.readFile(source);
    const text = bytes.toString('utf8');
    const isText = !bytes.includes(0) && Buffer.from(text, 'utf8').equals(bytes);
    await fs.writeFile(target, isText ? text.split(root).join(ROOT_PLACEHOLDER) : bytes);
  }
}

async function makeStand(stand) {
  const work = await fs.mkdtemp(path.join(os.tmpdir(), 'cod4x-upgrade-src-'));
  // A fixed root: CONTROL binds vault entries to the instance's home path (id, home, createdAt),
  // so the upgrade test must start today's backend on exactly the path the old release used.
  const root = upgradeRoot(stand.name);
  await claimFixedRoot(root);
  try {
    await run('git', ['-C', REPO, 'worktree', 'add', '--detach', work, stand.sha]);
    const version = JSON.parse(await fs.readFile(path.join(work, 'package.json'), 'utf8')).version;
    assert.equal(version, stand.name.replace(/-.*$/, ''), `${stand.sha} is ${version}`);
    await run('npm', ['ci', '--omit', 'dev', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: work, env: { ...process.env, ELECTRON_SKIP_BINARY_DOWNLOAD: '1' }, maxBuffer: 32 * 1024 * 1024 });
    const backend = await startBackend(path.join(work, 'installer-server.mjs'), root);
    let expected;
    try { expected = await fill(backend, root, stand); }
    catch (error) { throw new Error(`${stand.name}: ${error.message}\n${backend.output()}`); }
    finally { await backend.stop(); }
    const out = path.join(OUT, stand.name);
    await fs.rm(out, { recursive: true, force: true });
    await copyTree(root, path.join(out, 'root'), root);
    await fs.writeFile(path.join(out, 'expected.json'), `${JSON.stringify({ stand: stand.name, commit: stand.sha, note: stand.note, root, admin: UPGRADE_ADMIN.username, ...expected }, null, 2)}\n`);
    console.log(`${stand.name}: ${expected.instances.length} instances, ${expected.vaultEntries.length} vault entries, ${expected.restorePoints} restore points, ${expected.profiles.length} profiles`);
  } finally {
    await run('git', ['-C', REPO, 'worktree', 'remove', '--force', work]).catch(() => {});
    await fs.rm(work, { recursive: true, force: true });
    await fs.rm(root, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const wanted = process.argv.slice(2);
  for (const stand of STANDS.filter(item => !wanted.length || wanted.includes(item.name))) await makeStand(stand);
}
