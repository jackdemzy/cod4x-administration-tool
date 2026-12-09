import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { backend } from './support/security-backend.mjs';

// Every place that names the app version names the one in package.json. The health route said
// "4.18.0" for many releases because it carried its own literal.
const read = file => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const { version } = JSON.parse(read('package.json'));

test('package-lock, BUILD_INFO, changelog and preflight belong to the package version', () => {
  const lock = JSON.parse(read('package-lock.json'));
  assert.equal(lock.version, version);
  assert.equal(lock.packages[''].version, version);
  assert.equal(JSON.parse(read('BUILD_INFO.json')).version, version);
  assert.equal(JSON.parse(read('BUILD_INFO.json')).validation, `preflight-${version}`);
  assert.ok(existsSync(new URL(`../CHANGELOG-${version}.md`, import.meta.url)), `CHANGELOG-${version}.md missing`);
  assert.ok(existsSync(new URL(`../scripts/preflight-${version}.mjs`, import.meta.url)), `scripts/preflight-${version}.mjs missing`);
});

test('the version shown in the desktop UI is the package version', () => {
  const ui = read('cod4x-control-improved.jsx');
  assert.ok(ui.includes(`<span className="topbar-version">${version}</span>`), 'top bar');
  assert.ok(ui.includes(`<span>COD4X CONTROL ${version}</span>`), 'footer');
});

test('the health route reports the package version', async t => {
  const { call } = await backend(t);
  const health = await call('/api/installer/health');
  assert.equal(health.status, 200);
  assert.equal(health.json?.runtimeVersion, version);
});

// Component versions (lib/component-versions.mjs), checked against the official sources on 2026-11-30.
test('component versions: CoD4x server releases only, legacy labels are migrated', async () => {
  const v = await import('../lib/component-versions.mjs');
  assert.deepEqual(v.COD4X_SERVER_VERSIONS, ['21.2', '21.3']);
  assert.equal(v.DEFAULT_COD4X_VERSION, '21.3');
  assert.deepEqual(['21.2', '21.3', '21.4', '21.5', '99.0'].map(v.normalizeCod4xVersion), ['21.2', '21.3', '21.3', '21.3', '99.0']);
  assert.deepEqual(['21.4', '21.5', '20.1'].map(v.isCod4xServerVersion), [true, true, false]);
  assert.ok(!v.FPS_PROMOD_VERSIONS.includes('3.00') && !v.FPS_PROMOD_VERSIONS.includes('3.02'));
  assert.equal(v.FPS_PROMOD_VERSIONS.at(-1), '2.93');
  assert.deepEqual(['3.00', '3.02', '2.85', 'custom'].map(v.normalizeFpsPromodVersion), ['custom', 'custom', '2.85', 'custom']);
  assert.equal(v.fpsPromodEnvName('2.93'), 'FPS_293');
  assert.equal(v.FPSAC_VERSION, '9.4.0');
  assert.deepEqual([{}, { FPSAC_VERSION: '9.4.0' }, { FPSAC_VERSION: '9.9.9' }].map(v.configuredFpsacVersion), ['9.2.0', '9.4.0', '9.2.0']);
});

test('component versions: the shipped policy, .env.example and the backend catalogs use the same lists', async t => {
  const v = await import('../lib/component-versions.mjs');
  assert.deepEqual(JSON.parse(read('config/policy.json')).security.allowedCod4xVersions, v.COD4X_SERVER_VERSIONS);
  const env = read('.env.example');
  for (const version of v.FPS_PROMOD_VERSIONS) assert.match(env, new RegExp(`^${v.fpsPromodEnvName(version)}_URL=$`, 'm'));
  assert.doesNotMatch(env, /COD4X_21[45]_|FPS_30[02]_/);
  const { call } = await backend(t);
  const owner = (await call('/api/auth/init', { body: { username: 'owner', password: `owner-${'x'.repeat(8)}-Kq7Aa9!` } })).json.token;
  assert.deepEqual((await call('/api/fpschallenge/catalog', { token: owner })).json.versions.map(entry => entry.id), v.FPS_PROMOD_VERSIONS);
  const fpsac = (await call('/api/fpschallenge/anticheat/catalog', { token: owner })).json;
  // Without FPSAC_VERSION the configured artifact is the 9.2.0 of earlier releases, not relabeled as 9.4.0.
  assert.deepEqual([fpsac.latest, fpsac.configured, fpsac.versions.map(entry => entry.id)], [v.FPSAC_VERSION, '9.2.0', ['9.2.0']]);
  assert.equal((await call('/api/fpschallenge/anticheat/download/9.4.0', { token: owner })).status, 404);
  assert.deepEqual((await call('/api/policy', { token: owner })).json.policy.security.allowedCod4xVersions, v.COD4X_SERVER_VERSIONS);
  // A saved choice of an earlier release is accepted under its new label.
  const legacy = (await call('/api/security/status?path=./server&cod4x=21.5', { token: owner })).json;
  assert.equal(legacy.cod4x, '21.3');
  assert.ok(legacy.checks.find(check => check.id === 'version').pass);
});

test('the desktop UI offers no CoD4x 21.4/21.5 server and no FPS Promod 3.00/3.02', () => {
  for (const file of ['cod4x-control-improved.jsx', 'lib/restore-points-panel.jsx', 'lib/remote-hosts.jsx']) {
    const source = read(file);
    assert.doesNotMatch(source, /["']21\.[45]["']|["']3\.0[02]["']|9\.2\.0/, file);
  }
});

test('diagnostics count a core manifest of an earlier release (21.5) as 21.3', async t => {
  const { call, root } = await backend(t);
  const owner = (await call('/api/auth/init', { body: { username: 'owner', password: `owner-${'x'.repeat(8)}-Kq7Aa9!` } })).json.token;
  const target = path.join(root, 'installations', 'server');
  await fs.mkdir(target, { recursive: true });
  await fs.writeFile(path.join(target, 'cod4x-control-manifest.json'), JSON.stringify({ cod4x: '21.5', executable: 'cod4x18_dedrun' }));
  const checks = (await call('/api/diagnostics?path=./server&cod4x=21.3', { token: owner })).json.checks;
  assert.equal(checks.find(check => check.id === 'manifest')?.status, 'pass', JSON.stringify(checks));
});
