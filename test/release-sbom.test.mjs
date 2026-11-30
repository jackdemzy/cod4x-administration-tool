import test from 'node:test';
import assert from 'node:assert/strict';
import { SBOM_FILE, sbomFindings } from '../scripts/release-lib.mjs';

// Block 24 (4.18.32), task A3: the CycloneDX SBOM shipped with a release lists every production
// dependency at the version of the lock file and no development package.
const pkg = { dependencies: { express: '^5.3.0', tar: '^7.4.3' } };
const lock = { packages: {
  'node_modules/express': { version: '5.3.0' },
  'node_modules/tar': { version: '7.5.1' },
  'node_modules/accepts': { version: '2.0.0' },
  'node_modules/electron': { version: '45.2.3', dev: true },
  'node_modules/vite': { version: '8.3.5', dev: true },
} };
const component = (name, version) => ({ name, version, purl: `pkg:npm/${name}@${version}` });
const sbom = components => ({ bomFormat: 'CycloneDX', specVersion: '1.5', components });
const good = () => sbom([component('express', '5.3.0'), component('tar', '7.5.1'), component('accepts', '2.0.0')]);

test('SBOM file name carries the platform', () => {
  assert.equal(SBOM_FILE('win'), 'sbom-win.cdx.json');
  assert.equal(SBOM_FILE('linux'), 'sbom-linux.cdx.json');
});

test('a complete production SBOM has no findings', () => {
  assert.deepEqual(sbomFindings(good(), pkg, lock), []);
});

test('missing dependency, wrong version, dev package and wrong format are findings', () => {
  assert.deepEqual(sbomFindings(sbom([component('tar', '7.5.1')]), pkg, lock), ['missing express']);
  assert.deepEqual(sbomFindings(sbom([component('express', '5.2.0'), component('tar', '7.5.1')]), pkg, lock), ['express is 5.2.0, lock file has 5.3.0']);
  assert.deepEqual(sbomFindings(sbom([...good().components, component('electron', '45.2.3')]), pkg, lock), ['dev package electron']);
  assert.deepEqual(sbomFindings({ ...good(), bomFormat: 'SPDX' }, pkg, lock), ['not a CycloneDX document']);
  assert.deepEqual(sbomFindings(null, pkg, lock), ['not a CycloneDX document']);
  assert.deepEqual(sbomFindings({ bomFormat: 'CycloneDX' }, pkg, lock), ['missing express', 'missing tar']);
});
