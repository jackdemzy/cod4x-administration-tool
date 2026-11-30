import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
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
