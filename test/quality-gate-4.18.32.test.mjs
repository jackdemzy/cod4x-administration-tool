import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

// Block 24 phase I: the quality gate passes on the repository and fails when one check is taken out.
const ROOT = path.resolve(import.meta.dirname, '..');
const FILES = ['.github/workflows/ci.yml', '.github/workflows/scorecard.yml', '.github/workflows/release.yml', 'scripts/release-verify.mjs', 'scripts/release-lib.mjs', 'package.json', 'coverage/baseline.json',
  'test/support/fuzz.js', 'test/fuzz-parsers.test.mjs', 'test/fuzz-support.test.mjs', 'test/upgrade.test.mjs', 'test/load-smoke.test.mjs', 'test/load-lib.test.mjs', 'test/a11y.test.mjs', 'test/lazy-sections.test.mjs', 'test/coverage-gaps-4.18.32.test.mjs'];
const gate = dir => spawnSync(process.execPath, [path.join(ROOT, 'scripts/verify-4.18.32-quality-gate.mjs'), dir], { encoding: 'utf8' });

function copy(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cod4x-gate-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  for (const file of FILES) { fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); fs.copyFileSync(path.join(ROOT, file), path.join(dir, file)); }
  return dir;
}
const edit = (dir, file, change) => fs.writeFileSync(path.join(dir, file), change(fs.readFileSync(path.join(dir, file), 'utf8')));

test('quality gate passes on a copy of the repository', t => {
  const run = gate(copy(t));
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.match(run.stdout, /4\.18\.32 quality gate PASS/);
});

for (const [name, file, change, expected] of [
  ['no accessibility job', '.github/workflows/ci.yml', text => text.replace(/^  a11y:\n[\s\S]*?(?=^  zizmor:)/m, ''), 'CI job a11y'],
  ['a11y job without the browser requirement', '.github/workflows/ci.yml', text => text.replace('COD4X_REQUIRE_BROWSER: "1"', 'COD4X_REQUIRE_BROWSER: "0"'), 'CI job a11y'],
  ['a11y test step commented out', '.github/workflows/ci.yml', text => text.replace(/^(\s+)(run: node --test test\/a11y)/m, '$1# $2'), 'CI job a11y'],
  ['lazy-section test dropped from the browser job', '.github/workflows/ci.yml', text => text.replace(' test/lazy-sections.test.mjs', ''), 'CI job a11y'],
  ['zizmor gate allowed to fail', '.github/workflows/ci.yml', text => text.replace(/^(  zizmor:\n)/m, '$1    continue-on-error: true\n'), 'CI job zizmor'],
  ['a11y job disabled by an expression', '.github/workflows/ci.yml', text => text.replace(/^(  a11y:\n)/m, '$1    if: ${{ false }}\n'), 'CI job a11y'],
  ['coverage job allowed to fail by an expression', '.github/workflows/ci.yml', text => text.replace(/^(  coverage:\n)/m, '$1    continue-on-error: ${{ true }}\n'), 'CI job coverage'],
  ['coverage job without the baseline comparison', '.github/workflows/ci.yml', text => text.replace('run: npm run coverage:check', 'run: echo skipped'), 'CI job coverage'],
  ['no SBOM check', 'scripts/release-verify.mjs', text => text.replaceAll('sbomFindings(', 'sbomIgnored('), 'SBOM'],
  ['no size budget', 'scripts/release-verify.mjs', text => text.replaceAll('budgetFindings(', 'budgetIgnored('), 'size budget'],
  ['no provenance', '.github/workflows/release.yml', text => text.replace(/uses: actions\/attest-build-provenance@\S+/, 'run: echo none'), 'provenance'],
  ['unpinned axe-core', 'package.json', text => text.replace(/"axe-core": "[^"]+"/, '"axe-core": "^4.14.1"'), 'pinned'],
]) {
  test(`quality gate fails with ${name}`, t => {
    const dir = copy(t);
    edit(dir, file, change);
    const run = gate(dir);
    assert.equal(run.status, 1, run.stdout);
    assert.match(run.stdout, new RegExp(`FAIL [^\\n]*${expected}`));
  });
}

test('quality gate fails when a test file of the block is missing', t => {
  const dir = copy(t);
  fs.rmSync(path.join(dir, 'test/load-smoke.test.mjs'));
  const run = gate(dir);
  assert.equal(run.status, 1);
  assert.match(run.stdout, /FAIL load smoke test/);
});
