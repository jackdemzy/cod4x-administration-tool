import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { PLATFORMS, RELEASE_BUDGET, SBOM_FILE, WINDOWS_APP_EXE, asarPolicy, budgetFindings, desktopCspFindings, startScriptOf, electronSupportFindings, remoteCspFindings, authenticodeOfFile, checkSums, formatSums, fuseFindings, manifest, matchArtifacts, sbomFromLock, sbomFindings, sha256File, unpackedDir } from './release-lib.mjs';

// Block 23 (4.18.30): artifact verification of a release build.
//   node scripts/release-verify.mjs --platform win|linux [--dir dist-installer]
//     checks the expected artifacts and the packaged app.asar, then writes SHA256SUMS and
//     release-manifest.json next to the artifacts.
//     --require-signed (win): every exe and the packaged app exe must carry an Authenticode signature.
//   node scripts/release-verify.mjs --check <folder>
//     only recomputes the hashes listed in <folder>/SHA256SUMS (for downloaded releases).
const args = process.argv.slice(2);
const option = name => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : undefined; };
const fail = (message, code = 1) => { console.error(`Release verification FAIL: ${message}`); process.exit(code); };

if (args.includes('--check')) {
  const dir = option('--check');
  if (!dir) fail('--check needs a folder', 2);
  const sums = path.join(dir, 'SHA256SUMS');
  if (!fs.existsSync(sums)) fail(`${sums} not found`);
  const failures = checkSums(dir, fs.readFileSync(sums, 'utf8'));
  if (failures.length) fail(failures.join('; '));
  console.log(`PASS SHA-256 of every file in ${sums}`);
  process.exit(0);
}

const platform = option('--platform');
if (!PLATFORMS.includes(platform)) fail(`--platform must be one of ${PLATFORMS.join(', ')}`, 2);
if (args.includes('--require-signed') && platform !== 'win') fail('--require-signed applies to --platform win only', 2);
const dir = path.resolve(option('--dir') || 'dist-installer');
const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const version = pkg.version;
if (!fs.existsSync(dir)) fail(`${dir} not found`);

const { files, missing, ambiguous } = matchArtifacts(fs.readdirSync(dir), platform, version);
if (missing.length) fail(`missing artifact(s) for ${version}: ${missing.join(', ')}`);
if (ambiguous.length) fail(`more than one file for: ${ambiguous.join(', ')}`);
for (const name of files) {
  const { size } = fs.statSync(path.join(dir, name));
  if (size < 1024 * 1024) fail(`${name} is only ${size} bytes`);
  console.log(`PASS artifact ${name} (${size} bytes)`);
}

// Code signing: report the state of every Windows exe; with --require-signed an unsigned one fails.
if (platform === 'win') {
  const requireSigned = args.includes('--require-signed');
  const exes = [...files.map(name => path.join(dir, name)), path.join(dir, unpackedDir(platform), WINDOWS_APP_EXE)];
  for (const exe of exes) {
    if (!fs.existsSync(exe)) fail(`${exe} not found`);
    const { pe, signed } = authenticodeOfFile(exe);
    if (!pe) fail(`${path.basename(exe)} is not a PE file`);
    if (!signed && requireSigned) fail(`${path.basename(exe)} has no Authenticode signature`);
    console.log(`${signed ? 'PASS' : 'INFO'} ${path.basename(exe)}: ${signed ? 'Authenticode signature present' : 'not signed'}`);
  }
}

const archive = path.join(dir, unpackedDir(platform), 'resources', 'app.asar');
if (!fs.existsSync(archive)) fail(`${archive} not found`);
const asar = createRequire(import.meta.url)('@electron/asar');
const entries = asar.listPackage(archive, { isPack: false });
const policy = asarPolicy(entries, version, asar.extractFile(archive, 'package.json').toString('utf8'));
if (policy.missing.length) fail(`app.asar lacks: ${policy.missing.join(', ')}`);
if (policy.forbidden.length) fail(`app.asar contains forbidden entries: ${policy.forbidden.slice(0, 20).join(', ')}`);
if (!policy.versionOk) fail(`package.json in app.asar is not version ${version}`);
console.log(`PASS app.asar content (${entries.length} entries, version ${version})`);

// Block 24 phase F: the packaged pages keep their Content-Security-Policy.
// @electron/asar looks entries up with the platform's separator (backslashes on Windows).
const fromAsar = file => asar.extractFile(archive, path.join(...file.split('/'))).toString('utf8');
const remoteCsp = remoteCspFindings({ html: fromAsar('dist/remote/remote.html'), gatewaySource: fromAsar('lib/remote-gateway.mjs') });
if (remoteCsp.length) fail(remoteCsp.join('; '));
console.log('PASS remote CSP (gateway header, no inline scripts in dist/remote/remote.html)');
const desktopCsp = desktopCspFindings(fromAsar('dist/index.html'));
if (desktopCsp.length) fail(desktopCsp.join('; '));
console.log('PASS desktop CSP (meta policy in dist/index.html, no inline scripts)');

// Block 24 phase G: size budget of the start bundle and app.asar.
const startScript = startScriptOf(fromAsar('dist/index.html'));
const sizes = { startBundleBytes: startScript ? asar.extractFile(archive, path.join('dist', ...startScript.split('/'))).length : null, asarBytes: fs.statSync(archive).size };
console.log(`INFO sizes: start bundle ${sizes.startBundleBytes} bytes (${startScript}), app.asar ${sizes.asarBytes} bytes`);
const budget = budgetFindings(sizes, { startBundleBytes: RELEASE_BUDGET.startBundleBytes, asarBytes: RELEASE_BUDGET.asarBytes[platform] });
if (budget.length) fail(budget.join('; '));
console.log('PASS size budget (start bundle and app.asar within 10 % of RELEASE_BUDGET)');

// Issue #67 (A6-8): the packaged executable carries the release fuses.
const appExe = path.join(dir, unpackedDir(platform), platform === 'win' ? WINDOWS_APP_EXE : pkg.build?.linux?.executableName || 'cod4x-control');
if (!fs.existsSync(appExe)) fail(`${appExe} not found`);
const fuses = fuseFindings(await createRequire(import.meta.url)('@electron/fuses').getCurrentFuseWire(appExe));
if (fuses.length) fail(`Electron fuses of ${path.basename(appExe)}: ${fuses.join('; ')}`);
console.log(`PASS Electron fuses of ${path.basename(appExe)} (RunAsNode, NODE_OPTIONS and --inspect off; asar integrity and only app.asar on)`);

// Block 24 (4.18.32), task A3: CycloneDX SBOM of the production dependencies from the lock file.
const lock = JSON.parse(fs.readFileSync('package-lock.json', 'utf8'));
const readInstalled = key => { try { return JSON.parse(fs.readFileSync(path.join(key, 'package.json'), 'utf8')); } catch { return null; } };
const sbom = sbomFromLock(pkg, lock, { readInstalled });
const sbomProblems = sbomFindings(sbom, pkg, lock);
if (sbomProblems.length) fail(`SBOM: ${sbomProblems.join('; ')}`);
fs.writeFileSync(path.join(dir, SBOM_FILE(platform)), `${JSON.stringify(sbom, null, 2)}\n`);
console.log(`PASS SBOM ${SBOM_FILE(platform)} (CycloneDX ${sbom.specVersion}, ${sbom.components.length} production components)`);

const entriesWithHash = [...files, SBOM_FILE(platform)].map(name => ({ name, size: fs.statSync(path.join(dir, name)).size, sha256: sha256File(path.join(dir, name)) }));
const commit = (spawnSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout || '').trim() || process.env.GITHUB_SHA || null;
let electron = null;
try { electron = JSON.parse(fs.readFileSync('node_modules/electron/package.json', 'utf8')).version; } catch {}
// Block 24 phase F: the bundled Electron is one of the three supported major versions.
const support = electronSupportFindings(electron);
if (support.length) fail(support.join('; '));
console.log(`PASS Electron support window (${electron})`);
fs.writeFileSync(path.join(dir, 'SHA256SUMS'), formatSums(entriesWithHash));
fs.writeFileSync(path.join(dir, 'release-manifest.json'), `${JSON.stringify(manifest({ version, commit, platform, entries: entriesWithHash, electron }), null, 2)}\n`);
const recheck = checkSums(dir, fs.readFileSync(path.join(dir, 'SHA256SUMS'), 'utf8'));
if (recheck.length) fail(recheck.join('; '));
for (const { name, sha256 } of entriesWithHash) console.log(`SHA-256 ${sha256}  ${name}`);
console.log(`Release verification PASS (${platform} ${version})`);
