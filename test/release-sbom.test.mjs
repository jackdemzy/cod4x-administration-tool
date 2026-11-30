import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { BUNDLED_RUNTIME, SBOM_FILE, sbomFindings, sbomFromLock } from '../scripts/release-lib.mjs';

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

test('sbomFromLock lists exactly the production lock entries with purl, hashes, licenses and resolved edges', () => {
  const sha = Buffer.alloc(64, 1).toString('base64');
  const fullLock = { packages: {
    '': { name: 'cod4x-control-installer', version: '4.18.32' },
    'node_modules/express': { version: '5.3.0', integrity: `sha512-${sha}`, license: 'MIT', resolved: 'https://registry.npmjs.org/express/-/express-5.3.0.tgz', dependencies: { accepts: '^2.0.0', tar: '^6' } },
    'node_modules/express/node_modules/tar': { version: '6.2.1', license: '(MIT OR ISC)' },
    'node_modules/tar': { version: '7.5.1', license: 'ISC' },
    'node_modules/accepts': { version: '2.0.0', optional: true },
    'node_modules/@scope/pkg': { version: '1.0.0', peerDependencies: { express: '^5' } },
    'node_modules/legacy': { version: '0.1.0' },
    'node_modules/electron': { version: '45.2.3', dev: true },
    'node_modules/linked': { link: true, resolved: 'packages/linked' },
  } };
  const root = { name: 'cod4x-control-installer', version: '4.18.32', license: 'AGPL-3.0-or-later', dependencies: { express: '^5.3.0', tar: '^7.4.3', '@scope/pkg': '^1' } };
  const installed = { 'node_modules/legacy': { licenses: [{ type: 'MIT' }, { type: 'Apache-2.0' }] }, 'node_modules/electron': { license: 'MIT' } };
  const bom = sbomFromLock(root, fullLock, { timestamp: '2026-11-30T00:00:00.000Z', serialNumber: 'urn:uuid:00000000-0000-4000-8000-000000000000', readInstalled: key => installed[key] ?? null });
  assert.equal(bom.bomFormat, 'CycloneDX');
  assert.equal(bom.specVersion, '1.5');
  assert.deepEqual(bom.components.map(c => c['bom-ref']), ['node_modules/express', 'node_modules/express/node_modules/tar', 'node_modules/tar', 'node_modules/accepts', 'node_modules/@scope/pkg', 'node_modules/legacy', 'bundled:electron']);
  const [express, nestedTar, , accepts, scoped, legacy, electron] = bom.components;
  assert.deepEqual(legacy.licenses, [{ expression: '(MIT OR Apache-2.0)' }]);
  assert.deepEqual(accepts.licenses, [{ license: { name: 'NOASSERTION' } }]);
  assert.deepEqual([electron.type, electron.version, electron.purl, electron.licenses], ['framework', '45.2.3', 'pkg:npm/electron@45.2.3', [{ license: { id: 'MIT' } }]]);
  assert.deepEqual(electron.properties, [{ name: BUNDLED_RUNTIME, value: 'true' }]);
  assert.deepEqual(bom.dependencies.find(d => d.ref === 'node_modules/@scope/pkg').dependsOn, ['node_modules/express']);
  assert.equal(express.purl, 'pkg:npm/express@5.3.0');
  assert.deepEqual(express.hashes, [{ alg: 'SHA-512', content: '01'.repeat(64) }]);
  assert.deepEqual(express.licenses, [{ license: { id: 'MIT' } }]);
  assert.deepEqual(nestedTar.licenses, [{ expression: '(MIT OR ISC)' }]);
  assert.equal(nestedTar.name, 'tar');
  assert.equal(accepts.scope, 'optional');
  assert.equal(scoped.purl, 'pkg:npm/%40scope/pkg@1.0.0');
  assert.equal(scoped.name, '@scope/pkg');
  assert.deepEqual(bom.dependencies[0], { ref: 'cod4x-control-installer@4.18.32', dependsOn: ['node_modules/express', 'node_modules/tar', 'node_modules/@scope/pkg', 'bundled:electron'] });
  assert.deepEqual(bom.dependencies.find(d => d.ref === 'node_modules/express').dependsOn, ['node_modules/accepts', 'node_modules/express/node_modules/tar']);
  assert.deepEqual(sbomFindings(bom, root, fullLock), []);
});

test('sbomFromLock on the real lock file covers every production package and passes its own check', () => {
  const realLock = JSON.parse(fs.readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8'));
  const realPkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const bom = sbomFromLock(realPkg, realLock);
  const production = Object.entries(realLock.packages).filter(([key, entry]) => key.startsWith('node_modules/') && !entry.dev && !entry.link);
  assert.equal(bom.components.length, production.length + 1, 'production packages plus the bundled Electron runtime');
  for (const name of Object.keys(realPkg.dependencies)) assert.ok(bom.components.some(c => c['bom-ref'] === `node_modules/${name}`), name);
  assert.ok(!bom.components.some(c => c.name === 'vite' || c.name === 'electron-builder'));
  assert.equal(bom.components.find(c => c.name === 'electron')?.version, realLock.packages['node_modules/electron'].version);
  assert.ok(bom.dependencies.find(d => d.ref === 'node_modules/express-rate-limit').dependsOn.includes('node_modules/express'), 'peer edge express-rate-limit -> express');
  assert.deepEqual(sbomFindings(bom, realPkg, realLock), []);
});
