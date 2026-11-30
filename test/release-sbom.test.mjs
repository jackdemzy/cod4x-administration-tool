import test from 'node:test';
import assert from 'node:assert/strict';
import { SBOM_FILE, productionSbom, sbomFindings } from '../scripts/release-lib.mjs';

// Block 24 (4.18.32), task A3: the CycloneDX SBOM shipped with a release lists every production
// package of the lock file (direct and transitive) at its locked version and no development package.
const pkg = { dependencies: { express: '^5.3.0', tar: '^7.4.3' } };
const lock = { packages: {
  '': { name: 'cod4x-control-installer' },
  'node_modules/express': { version: '5.3.0' },
  'node_modules/tar': { version: '7.5.1' },
  'node_modules/accepts': { version: '2.0.0' },
  'node_modules/electron': { version: '45.2.3', dev: true },
  'node_modules/vite': { version: '8.3.5', dev: true },
} };
const component = (name, version, path = `node_modules/${name}`) => ({ 'bom-ref': `${name}@${version}`, name, version, properties: [{ name: 'cdx:npm:package:path', value: path }] });
const sbom = components => ({ bomFormat: 'CycloneDX', specVersion: '1.5', metadata: { component: { 'bom-ref': 'root@1' } }, components });
const good = () => sbom([component('express', '5.3.0'), component('tar', '7.5.1'), component('accepts', '2.0.0')]);

test('SBOM file name carries the platform', () => {
  assert.equal(SBOM_FILE('win'), 'sbom-win.cdx.json');
  assert.equal(SBOM_FILE('linux'), 'sbom-linux.cdx.json');
});

test('a complete production SBOM has no findings', () => {
  assert.deepEqual(sbomFindings(good(), pkg, lock), []);
});

test('missing direct or transitive package, wrong version, dev package and wrong format are findings', () => {
  assert.deepEqual(sbomFindings(sbom([component('tar', '7.5.1'), component('accepts', '2.0.0')]), pkg, lock), ['missing express']);
  assert.deepEqual(sbomFindings(sbom([component('express', '5.3.0'), component('tar', '7.5.1')]), pkg, lock), ['missing node_modules/accepts']);
  assert.deepEqual(sbomFindings(sbom([component('express', '5.2.0'), component('tar', '7.5.1'), component('accepts', '2.0.0')]), pkg, lock), ['express is 5.2.0, lock file has 5.3.0']);
  assert.deepEqual(sbomFindings(sbom([...good().components, component('electron', '45.2.3')]), pkg, lock), ['dev package electron']);
  assert.deepEqual(sbomFindings({ ...good(), bomFormat: 'SPDX' }, pkg, lock), ['not a CycloneDX document']);
  assert.deepEqual(sbomFindings(null, pkg, lock), ['not a CycloneDX document']);
  assert.deepEqual(sbomFindings({ bomFormat: 'CycloneDX' }, pkg, lock), ['missing express', 'missing tar', 'missing node_modules/accepts']);
});

test('a nested copy of a direct dependency neither hides nor replaces it', () => {
  const nestedLock = { packages: { ...lock.packages, 'node_modules/accepts/node_modules/tar': { version: '6.2.1' } } };
  const nested = component('tar', '6.2.1', 'node_modules/accepts/node_modules/tar');
  assert.deepEqual(sbomFindings(sbom([...good().components, nested]), pkg, nestedLock), []);
  assert.deepEqual(sbomFindings(sbom([component('express', '5.3.0'), component('accepts', '2.0.0'), nested]), pkg, nestedLock), ['missing tar']);
});

test('productionSbom keeps the lock file production packages and prunes dependency edges to dropped ones', () => {
  const full = sbom([...good().components, component('electron', '45.2.3'), component('vite', '8.3.5')]);
  full.dependencies = [
    { ref: 'root@1', dependsOn: ['express@5.3.0', 'tar@7.5.1', 'electron@45.2.3'] },
    { ref: 'express@5.3.0', dependsOn: ['accepts@2.0.0'] },
    { ref: 'electron@45.2.3', dependsOn: [] },
  ];
  const prod = productionSbom(full, lock);
  assert.deepEqual(prod.components.map(({ name }) => name), ['express', 'tar', 'accepts']);
  assert.deepEqual(prod.dependencies, [{ ref: 'root@1', dependsOn: ['express@5.3.0', 'tar@7.5.1'] }, { ref: 'express@5.3.0', dependsOn: ['accepts@2.0.0'] }]);
  assert.deepEqual(sbomFindings(prod, pkg, lock), []);
});
