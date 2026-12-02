import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { REQUIRED_ENTRIES, asarPolicy, checkSums, cspFindings, desktopCspFindings, electronSupportFindings, formatSums, matchArtifacts, parseSums, remoteCspFindings, sha256File } from '../scripts/release-lib.mjs';

// Block 23 (4.18.30): SHA-256 sums, expected artifacts and the app.asar policy.
const VERIFY = fileURLToPath(new URL('../scripts/release-verify.mjs', import.meta.url));
const tmp = t => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cod4x-release-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })); return dir; };
const pkgJson = version => JSON.stringify({ version });

test('expected artifacts are matched by version, one file each', () => {
  const names = ['COD4X-CONTROL-Setup-4.18.30-x64.exe', 'COD4X-CONTROL-Portable-4.18.30-x64.exe', 'COD4X-CONTROL-Setup-4.18.29-x64.exe', 'SHA256SUMS'];
  assert.deepEqual(matchArtifacts(names, 'win', '4.18.30'), { files: names.slice(0, 2), missing: [], ambiguous: [] });
  assert.deepEqual(matchArtifacts(names.slice(1), 'win', '4.18.30').missing, ['Windows installer']);
  assert.deepEqual(matchArtifacts(['COD4X-CONTROL-4.18.30-x86_64.AppImage'], 'linux', '4.18.30').files, ['COD4X-CONTROL-4.18.30-x86_64.AppImage']);
  assert.deepEqual(matchArtifacts(['COD4X-CONTROL-4.18.30-x86_64.AppImage', 'COD4X-CONTROL-4.18.30-x64.AppImage'], 'linux', '4.18.30').ambiguous, ['Linux AppImage']);
  assert.throws(() => matchArtifacts([], 'mac', '4.18.30'), /UNKNOWN_PLATFORM/);
});

test('SHA256SUMS round-trips and catches a changed or missing file', t => {
  const dir = tmp(t);
  fs.writeFileSync(path.join(dir, 'a.exe'), 'alpha');
  fs.writeFileSync(path.join(dir, 'b.AppImage'), 'beta');
  const entries = ['a.exe', 'b.AppImage'].map(name => ({ name, sha256: sha256File(path.join(dir, name)) }));
  assert.equal(entries[0].sha256, '8ed3f6ad685b959ead7022518e1af76cd816f8e8ec7ccdda1ed4018e8f2223f8');
  const text = formatSums(entries);
  assert.deepEqual(parseSums(text), entries);
  assert.deepEqual(checkSums(dir, text), []);
  fs.writeFileSync(path.join(dir, 'a.exe'), 'alpha!');
  assert.deepEqual(checkSums(dir, text), ['a.exe: SHA-256 mismatch']);
  fs.rmSync(path.join(dir, 'b.AppImage'));
  assert.ok(checkSums(dir, text).includes('b.AppImage: missing'));
  assert.deepEqual(checkSums(dir, ''), ['SHA256SUMS is empty']);
  assert.throws(() => parseSums(`${'0'.repeat(64)}  ../evil.exe\n`), /SUMS_LINE_INVALID/);
});

test('app.asar policy requires the app files and refuses secrets, tests and build tools', () => {
  assert.deepEqual(asarPolicy(REQUIRED_ENTRIES, '4.18.30', pkgJson('4.18.30')), { ok: true, missing: [], forbidden: [], versionOk: true });
  const without = asarPolicy(REQUIRED_ENTRIES.filter(entry => entry !== '/dist/index.html'), '4.18.30', pkgJson('4.18.30'));
  assert.equal(without.ok, false);
  assert.deepEqual(without.missing, ['/dist/index.html']);
  const bad = ['/config/users.json', '/.env', '/.env.local', '/test/a.test.mjs', '/docs/RELEASE.md', '/node_modules/electron/index.js', '/node_modules/vite/package.json', '/data/x', '/server.key', '/credential-vault/v.json', '/node_modules/ssh2/test/fixtures/id_rsa', '/node_modules/ssh2/test/fixtures/id_rsa.ppk', '/cert.pfx', '/.npmrc', '/.git/config'];
  assert.deepEqual(asarPolicy([...REQUIRED_ENTRIES, ...bad], '4.18.30', pkgJson('4.18.30')).forbidden, bad);
  assert.equal(asarPolicy([...REQUIRED_ENTRIES, '/config/policy.json', '/node_modules/electron-to-chromium/package.json'], '4.18.30', pkgJson('4.18.30')).ok, true);
  assert.equal(asarPolicy(REQUIRED_ENTRIES, '4.18.30', pkgJson('4.18.29')).versionOk, false);
  assert.equal(asarPolicy(REQUIRED_ENTRIES, '4.18.30', 'not json').ok, false);
});

test('release-verify --check passes on intact sums and fails on a changed file', t => {
  const dir = tmp(t);
  fs.writeFileSync(path.join(dir, 'x.exe'), 'payload');
  fs.writeFileSync(path.join(dir, 'SHA256SUMS'), formatSums([{ name: 'x.exe', sha256: sha256File(path.join(dir, 'x.exe')) }]));
  const ok = spawnSync(process.execPath, [VERIFY, '--check', dir], { encoding: 'utf8' });
  assert.equal(ok.status, 0, ok.stderr);
  fs.appendFileSync(path.join(dir, 'x.exe'), '!');
  const bad = spawnSync(process.execPath, [VERIFY, '--check', dir], { encoding: 'utf8' });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /x\.exe: SHA-256 mismatch/);
});

test('release-verify refuses an unknown platform and a missing artifact', t => {
  const unknown = spawnSync(process.execPath, [VERIFY, '--platform', 'mac'], { encoding: 'utf8' });
  assert.equal(unknown.status, 2);
  const dir = tmp(t);
  const missing = spawnSync(process.execPath, [VERIFY, '--platform', 'linux', '--dir', dir], { encoding: 'utf8', cwd: fileURLToPath(new URL('..', import.meta.url)) });
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /missing artifact\(s\).*Linux AppImage/);
});

// Block 24 phase F: release-verify checks the policies of the packaged pages and the Electron line.
const remotePage = '<!doctype html><html><head><script type="module" src="./assets/remote.js"></script></head><body><div id="root"></div></body></html>';
const gatewaySource = fs.readFileSync(new URL('../lib/remote-gateway.mjs', import.meta.url), 'utf8');

test('phase F: the shipped remote gateway and desktop page pass the CSP checks', async () => {
  assert.deepEqual(remoteCspFindings({ html: remotePage, gatewaySource }), []);
  const { withDesktopCsp } = await import('../lib/desktop-csp.mjs');
  assert.deepEqual(desktopCspFindings(withDesktopCsp(remotePage)), []);
  assert.ok(REQUIRED_ENTRIES.includes('/lib/remote-gateway.mjs'), 'the gateway is read from app.asar');
});

test('phase F: a missing, unsent or weakened remote CSP is a finding', () => {
  assert.match(remoteCspFindings({ html: remotePage, gatewaySource: '' }).join('|'), /REMOTE_CSP not found.*does not send/);
  assert.match(remoteCspFindings({ html: remotePage, gatewaySource: gatewaySource.replace("res.setHeader('Content-Security-Policy', REMOTE_CSP)", '') }).join(), /does not send/);
  const weakened = gatewaySource.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'");
  assert.notEqual(weakened, gatewaySource);
  assert.match(remoteCspFindings({ html: remotePage, gatewaySource: weakened }).join(), /script-src allows 'unsafe-inline'/);
  assert.match(remoteCspFindings({ html: remotePage.replace('</body>', '<script>alert(1)</script></body>'), gatewaySource }).join(), /inline <script>/);
  assert.match(remoteCspFindings({ html: remotePage.replace('<div id="root">', '<div id="root" onclick="x()">'), gatewaySource }).join(), /inline event handler/);
  assert.match(remoteCspFindings({ html: '', gatewaySource }).join(), /no HTML/);
});

test('phase F: cspFindings requires the restrictive directives', async () => {
  const good = "default-src 'none'; script-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
  assert.deepEqual(cspFindings(good), []);
  assert.deepEqual(cspFindings(''), ['CSP: no policy']);
  for (const [policy, finding] of [
    [good.replace("default-src 'none'", 'default-src *'), /default-src/],
    [good.replace("script-src 'self'", "script-src 'self' https:"), /script-src allows https:/],
    [good.replace("script-src 'self'", "script-src 'self' 'unsafe-eval'"), /unsafe-eval/],
    [good.replace("script-src 'self'; ", ''), null],
    [good.replace("object-src 'none'; ", ''), /object-src/],
    [good.replace("base-uri 'none'; ", ''), /base-uri/],
    [good.replace("; frame-ancestors 'none'", ''), /frame-ancestors/],
  ]) {
    const findings = cspFindings(policy).join();
    if (finding) assert.match(findings, finding, policy); else assert.equal(findings, '', 'script-src falls back to default-src');
  }
  assert.deepEqual(cspFindings(good.replace("; frame-ancestors 'none'", ''), { frameAncestors: false }), []);
  // Review finding: keywords are case-insensitive, hosts are not an allowed script source, and a
  // repeated directive keeps its first value in the browser.
  assert.match(cspFindings(good.replace("script-src 'self'", "script-src 'self' 'UNSAFE-INLINE'")).join(), /script-src allows 'unsafe-inline'/);
  assert.match(cspFindings(good.replace("script-src 'self'", "script-src 'self' https://evil.example")).join(), /script-src allows https:\/\/evil\.example/);
  assert.deepEqual(cspFindings(good.replace("script-src 'self'", "SCRIPT-SRC 'SELF'")), []);
  // Codex finding: the element and attribute overrides are checked too.
  assert.match(cspFindings(`${good}; script-src-elem 'self' https://example.com`).join(), /script-src-elem allows https:\/\/example\.com/);
  assert.match(cspFindings(`${good}; script-src-attr 'unsafe-inline'`).join(), /script-src-attr allows 'unsafe-inline'/);
  assert.deepEqual(cspFindings(`${good}; script-src-elem 'self'; script-src-attr 'none'`), []);
  assert.match(cspFindings(good.replace("script-src 'self'", "script-src 'unsafe-inline'; script-src 'self'")).join(), /script-src appears twice.*script-src allows 'unsafe-inline'/);
  assert.match(desktopCspFindings(remotePage).join(), /no meta policy/);
  // Codex finding: character references and escapes are decoded before the browser applies them.
  const { withDesktopCsp } = await import('../lib/desktop-csp.mjs');
  const desktop = withDesktopCsp(remotePage);
  assert.match(desktopCspFindings(desktop.replace("script-src 'self'", "script-src&#32;https://evil.example")).join(), /character reference/);
  // Codex finding: a meta policy outside <head>, after a script, or twice does not protect the page.
  const metaTag = /<meta http-equiv="Content-Security-Policy"[^>]*>/.exec(desktop)[0];
  const moved = desktop.replace(metaTag, '').replace('<div id="root">', `${metaTag}<div id="root">`);
  assert.match(desktopCspFindings(moved).join(), /inside <head> before any script/);
  const late = desktop.replace(metaTag, '').replace('</head>', `${metaTag}</head>`);
  assert.match(desktopCspFindings(late).join(), /before any script/);
  assert.match(desktopCspFindings(desktop.replace(metaTag, metaTag + metaTag)).join(), /the only one/);
  // Codex findings: a commented-out tag, and a second header call that would override the policy.
  assert.match(desktopCspFindings(desktop.replace(metaTag, `<!--${metaTag}-->`)).join(), /HTML comment/);
  assert.match(remoteCspFindings({ html: remotePage.replace('<body>', '<body><!-- x -->'), gatewaySource }).join(), /HTML comment/);
  assert.match(remoteCspFindings({ html: remotePage, gatewaySource: `${gatewaySource}\nres.setHeader('Content-Security-Policy', 'default-src *');` }).join(), /more than once/);
  // Codex finding: the middleware must be mounted, and before any route.
  assert.match(remoteCspFindings({ html: remotePage, gatewaySource: gatewaySource.replace('app.use(securityHeaders);', '') }).join(), /first middleware/);
  assert.match(remoteCspFindings({ html: remotePage, gatewaySource: gatewaySource.replace('app.use(securityHeaders);', "app.get('/remote/', serve);\n  app.use(securityHeaders);") }).join(), /first middleware/);
  assert.match(remoteCspFindings({ html: remotePage, gatewaySource: gatewaySource.replace("script-src 'self'", "script-src\\x20'self'") }).join(), /escape sequence/);
});

test('phase F: Electron must be one of the three supported major versions', () => {
  assert.deepEqual(electronSupportFindings('45.2.3', 47), []);
  assert.deepEqual(electronSupportFindings('47.0.0', 47), []);
  assert.match(electronSupportFindings('44.0.0', 47).join(), /out of support \(supported: 45 to 47\)/);
  assert.match(electronSupportFindings('x', 47).join(), /not readable/);
  // Codex finding: the upper bound and prereleases.
  assert.match(electronSupportFindings('48.0.0-beta.1', 47).join(), /prerelease/);
  assert.match(electronSupportFindings('47.0.0-alpha.3', 47).join(), /prerelease/);
  assert.match(electronSupportFindings('48.0.0', 47).join(), /newer than LATEST_ELECTRON_MAJOR 47; raise it/);
  const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.deepEqual(electronSupportFindings(String(pkg.devDependencies.electron).replace(/^[^\d]*/, '')), [], 'the pinned Electron is supported');
});

// Block 24 phase G: size budget.
test('phase G: budgetFindings allows exactly 10 % growth and flags one byte more', async () => {
  const { budgetFindings, startScriptOf, RELEASE_BUDGET } = await import('../scripts/release-lib.mjs');
  const budget = { startBundleBytes: 1000, asarBytes: 2000 };
  assert.deepEqual(budgetFindings({ startBundleBytes: 1100, asarBytes: 2200 }, budget), []);
  assert.match(budgetFindings({ startBundleBytes: 1101, asarBytes: 2200 }, budget).join(), /startBundleBytes 1101 bytes is over the budget 1000 \+ 10 % \(1100\)/);
  assert.match(budgetFindings({ startBundleBytes: 1000, asarBytes: 2201 }, budget).join(), /asarBytes 2201/);
  assert.match(budgetFindings({ startBundleBytes: null, asarBytes: 1 }, budget).join(), /startBundleBytes: size not measured/);
  assert.match(budgetFindings({ startBundleBytes: 1, asarBytes: 1 }, { startBundleBytes: 1, asarBytes: 0 }).join(), /asarBytes: no budget set/);
  assert.equal(startScriptOf('<script type="module" crossorigin src="./assets/index-AbC123.js"></script>'), 'assets/index-AbC123.js');
  assert.equal(startScriptOf('<html></html>'), null);
  for (const platform of ['linux', 'win']) assert.ok(RELEASE_BUDGET.asarBytes[platform] > 0, `asar budget for ${platform}`);
});
