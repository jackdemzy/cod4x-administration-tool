import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// Block 24 (4.18.32), phase A: workflow audit (zizmor), OpenSSF Scorecard and build provenance.
const read = name => fs.readFileSync(new URL(`../.github/workflows/${name}`, import.meta.url), 'utf8');
const ci = read('ci.yml');
const release = read('release.yml');
const scorecard = read('scorecard.yml');
const job = (text, name) => { const start = text.indexOf(`\n  ${name}:\n`); assert.ok(start >= 0, `job ${name}`); const next = text.slice(start + 1).search(/\n  [a-z][\w-]*:\n/); return next < 0 ? text.slice(start) : text.slice(start, start + 1 + next); };
const uses = text => [...text.matchAll(/uses: ([^\s#]+)/g)].map(match => match[1]);

test('every action in every workflow is pinned to a full commit SHA', () => {
  for (const name of fs.readdirSync(new URL('../.github/workflows/', import.meta.url))) {
    for (const ref of uses(read(name))) assert.match(ref, /@[0-9a-f]{40}$/, `${name}: ${ref}`);
  }
});

test('zizmor job: pinned version, SARIF upload, gate at severity medium, minimal rights', () => {
  const zizmor = job(ci, 'zizmor');
  assert.match(zizmor, /permissions:\n      contents: read\n      security-events: write\n/);
  assert.match(zizmor, /persist-credentials: false/);
  assert.match(zizmor, /pipx run zizmor==\d+\.\d+\.\d+ --format sarif --no-exit-codes \.github\/workflows > zizmor\.sarif/);
  assert.match(zizmor, /github\/codeql-action\/upload-sarif@[0-9a-f]{40}/);
  assert.match(zizmor, /category: zizmor/);
  assert.match(zizmor, /pipx run zizmor==\d+\.\d+\.\d+ --min-severity medium \.github\/workflows/);
  const versions = new Set([...zizmor.matchAll(/zizmor==(\d+\.\d+\.\d+)/g)].map(match => match[1]));
  assert.equal(versions.size, 1, 'one zizmor version for both steps');
});

test('Scorecard: weekly and on main, no rights at the top, only the needed ones in the job, results published', () => {
  assert.match(scorecard, /schedule:\n    - cron: '[^']+'/);
  assert.match(scorecard, /push:\n    branches: \[main\]/);
  assert.match(scorecard, /^permissions: \{\}$/m);
  const analysis = job(scorecard, 'analysis');
  const rights = [...analysis.matchAll(/^      ([a-z-]+): (read|write)$/gm)].map(match => `${match[1]}: ${match[2]}`).sort();
  assert.deepEqual(rights, ['actions: read', 'contents: read', 'id-token: write', 'security-events: write']);
  assert.match(analysis, /ossf\/scorecard-action@[0-9a-f]{40}/);
  assert.match(analysis, /publish_results: true/);
  assert.match(analysis, /persist-credentials: false/);
  assert.doesNotMatch(scorecard, /pull_request_target/);
});

test('release build never restores a package cache (zizmor cache-poisoning)', () => {
  assert.doesNotMatch(release, /cache: npm/);
  assert.match(release, /package-manager-cache: false/);
});

test('provenance: only in the tag-only draft job, with OIDC and attestation rights, for installers and SBOMs', () => {
  const build = job(release, 'build');
  const draft = job(release, 'draft-release');
  assert.doesNotMatch(build, /id-token|attestations|attest-build-provenance/);
  assert.match(draft, /if: startsWith\(github\.ref, 'refs\/tags\/'\)/);
  assert.match(draft, /id-token: write/);
  assert.match(draft, /attestations: write/);
  assert.match(draft, /actions\/attest-build-provenance@[0-9a-f]{40}/);
  for (const subject of ['upload/*.exe', 'upload/*.AppImage', 'upload/sbom-*.cdx.json', 'upload/SHA256SUMS', 'upload/release-manifest-*.json']) assert.ok(draft.includes(subject), subject);
  assert.ok(draft.indexOf('Attest build provenance') < draft.indexOf('Create draft release'), 'attest before the draft is created');
});

test('SBOMs travel with the release artifacts', () => {
  assert.match(job(release, 'build'), /dist-installer\/sbom-\*\.cdx\.json/);
  assert.match(job(release, 'draft-release'), /cp release-win\/sbom-win\.cdx\.json release-linux\/sbom-linux\.cdx\.json \.\.\/upload\//);
});
