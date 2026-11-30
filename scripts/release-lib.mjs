import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

// Block 23 (4.18.30): pure helpers of the release pipeline and the artifact verification.
// No build is needed to test them; scripts/release-verify.mjs wires them to real files.

const escape = value => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const PLATFORMS = ['win', 'linux'];

// One file per artifact, matched by name (electron-builder writes x64 or x86_64 depending on target).
export function artifactPatterns(platform, version) {
  const v = escape(version);
  if (platform === 'win') return [
    { label: 'Windows installer', pattern: new RegExp(`^COD4X-CONTROL-Setup-${v}-x64\\.exe$`) },
    { label: 'Windows portable', pattern: new RegExp(`^COD4X-CONTROL-Portable-${v}-x64\\.exe$`) },
  ];
  if (platform === 'linux') return [
    { label: 'Linux AppImage', pattern: new RegExp(`^COD4X-CONTROL-${v}-(x64|x86_64)\\.AppImage$`) },
  ];
  throw new Error(`UNKNOWN_PLATFORM ${platform}`);
}

export const unpackedDir = platform => (platform === 'win' ? 'win-unpacked' : 'linux-unpacked');

// Returns { files: [name], missing: [label], ambiguous: [label] } for the names in a folder.
export function matchArtifacts(names, platform, version) {
  const files = [], missing = [], ambiguous = [];
  for (const { label, pattern } of artifactPatterns(platform, version)) {
    const hits = names.filter(name => pattern.test(name));
    if (hits.length === 0) missing.push(label);
    else if (hits.length > 1) ambiguous.push(label);
    else files.push(hits[0]);
  }
  return { files, missing, ambiguous };
}

export function sha256File(file) {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(file, 'r');
  try {
    const buffer = Buffer.alloc(1 << 20);
    for (let read; (read = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0;) hash.update(buffer.subarray(0, read));
  } finally { fs.closeSync(fd); }
  return hash.digest('hex');
}

// Same format as GNU sha256sum, so `sha256sum -c SHA256SUMS` works on Linux.
export const formatSums = entries => entries.map(({ name, sha256 }) => `${sha256}  ${name}\n`).join('');

export function parseSums(text) {
  const entries = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const match = /^([0-9a-f]{64}) [ *](.+)$/.exec(line);
    if (!match || match[2].includes('/') || match[2].includes('\\') || match[2] === '..') throw new Error(`SUMS_LINE_INVALID ${line}`);
    entries.push({ sha256: match[1], name: match[2] });
  }
  return entries;
}

// Recomputes every listed hash; returns the names that do not match or are missing.
export function checkSums(dir, text) {
  const failures = [];
  const entries = parseSums(text);
  if (!entries.length) failures.push('SHA256SUMS is empty');
  for (const { name, sha256 } of entries) {
    const file = path.join(dir, name);
    if (!fs.existsSync(file)) failures.push(`${name}: missing`);
    else if (sha256File(file) !== sha256) failures.push(`${name}: SHA-256 mismatch`);
  }
  return failures;
}

export const manifest = ({ version, commit, platform, entries, node = process.versions.node, electron = null, created = new Date().toISOString() }) => ({
  product: 'COD4X CONTROL', version, platform, commit, created, node, electron,
  files: entries.map(({ name, size, sha256 }) => ({ name, size, sha256 })),
});

// Packaged app content (paths as @electron/asar lists them, with a leading slash).
export const REQUIRED_ENTRIES = [
  '/package.json', '/installer-server.mjs', '/electron-main.cjs', '/electron-preload.cjs', '/LICENSE',
  '/dist/index.html', '/dist/remote/remote.html', '/lib/electron-navigation-policy.cjs', '/lib/capped-log.cjs',
  '/node_modules/express/package.json', '/node_modules/ssh2/package.json', '/node_modules/tar/package.json',
  '/node_modules/adm-zip/package.json', '/node_modules/express-rate-limit/package.json',
  '/node_modules/react/package.json', '/node_modules/react-dom/package.json',
];

export const FORBIDDEN_ENTRIES = [
  /(^|\/)\.env(\.|$)/,
  /^\/config\/(users|auth-user)\.json$/,
  /^\/(data|credential-vault|backups|servers|installations|monitor|logs|test|docs|scripts|src)(\/|$)/,
  // Private keys and certificates, with or without the usual extension (ssh2 ships test keys such as
  // id_rsa and id_rsa.ppk; they must never reach the package). A dependency that really needs such a
  // file has to be allowed here explicitly, with a reason.
  /\.(pem|key|ppk|p12|pfx)$/i,
  /(^|\/)id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/,
  /(^|\/)\.npmrc$/,
  /(^|\/)\.git(\/|$)/,
  /(^|\/)remembered-login\.json$/,
  /^\/node_modules\/(electron|electron-builder|app-builder-lib|vite|@vitejs|esbuild)(\/|$)/,
];

export function asarPolicy(entries, version, packageJsonText) {
  const set = new Set(entries.map(entry => entry.replace(/\\/g, '/')));
  const missing = REQUIRED_ENTRIES.filter(entry => !set.has(entry));
  const forbidden = [...set].filter(entry => FORBIDDEN_ENTRIES.some(pattern => pattern.test(entry)));
  let versionOk = false;
  try { versionOk = JSON.parse(packageJsonText).version === version; } catch {}
  return { ok: !missing.length && !forbidden.length && versionOk, missing, forbidden, versionOk };
}

// Code signing (Windows): is there an Authenticode signature in a PE file? Reads only the headers:
// the certificate table is data directory 4 of the optional header (PE32 and PE32+). This says
// "signed or not"; whether the signature is valid and trusted is checked on Windows with
// Get-AuthenticodeSignature in the Release workflow.
export const WINDOWS_APP_EXE = 'COD4X CONTROL.exe';

export function authenticodeInfo(header, fileSize) {
  const none = { pe: false, signed: false };
  if (!Buffer.isBuffer(header) || header.length < 0x40 || header.readUInt16LE(0) !== 0x5a4d) return none;
  const pe = header.readUInt32LE(0x3c);
  if (pe + 26 > header.length || header.readUInt32LE(pe) !== 0x00004550) return none;
  const optional = pe + 24;
  const magic = header.readUInt16LE(optional);
  const directories = magic === 0x20b ? optional + 112 : magic === 0x10b ? optional + 96 : -1;
  if (directories < 0 || directories + 40 > header.length) return none;
  if (header.readUInt32LE(directories - 4) < 5) return { pe: true, signed: false };
  const offset = header.readUInt32LE(directories + 32);
  const size = header.readUInt32LE(directories + 36);
  return { pe: true, signed: offset > 0 && size >= 8 && offset + size <= fileSize, offset, size };
}

export function authenticodeOfFile(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const header = Buffer.alloc(4096);
    const read = fs.readSync(fd, header, 0, header.length, 0);
    return authenticodeInfo(header.subarray(0, read), fs.fstatSync(fd).size);
  } finally { fs.closeSync(fd); }
}

// Issue #67 (A6-8): Electron fuses of the packaged executable, as @electron/fuses reads the fuse wire
// (index -> 48 "0" off, 49 "1" on). RunAsNode, NODE_OPTIONS and --inspect are off, so the signed binary
// runs no foreign script; asar integrity and "only app.asar" make a changed app.asar fail to load
// (Electron checks asar integrity on Windows and macOS; on Linux the fuse is set but has no effect).
// GrantFileProtocolExtraPrivileges stays on: the window is the file:// page dist/index.html.
export const RELEASE_FUSES = Object.freeze([
  ['RunAsNode', 0, false],
  ['EnableCookieEncryption', 1, true],
  ['EnableNodeOptionsEnvironmentVariable', 2, false],
  ['EnableNodeCliInspectArguments', 3, false],
  ['EnableEmbeddedAsarIntegrityValidation', 4, true],
  ['OnlyLoadAppFromAsar', 5, true],
]);

export function fuseFindings(wire) {
  if (!wire || String(wire.version) !== '1') return ['fuse wire version 1 not found'];
  return RELEASE_FUSES.filter(([, index, on]) => wire[index] !== (on ? 49 : 48)).map(([name, index, on]) => `${name} should be ${on ? 'on' : 'off'} (wire ${wire[index] ?? 'missing'})`);
}

// npm runs through node itself (no shell on Windows): npm_execpath under `npm run`, otherwise the npm
// that ships next to this Node (Windows: <node dir>\node_modules\npm; Linux: <prefix>/lib/node_modules/npm).
export function findNpmCli(env = process.env, execPath = process.execPath) {
  return [
    env.npm_execpath,
    path.join(path.dirname(execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    path.join(path.dirname(execPath), '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  ].find(candidate => candidate && /npm-cli\.js$/.test(candidate) && fs.existsSync(candidate)) || null;
}

// Block 24 (4.18.32), task A3: CycloneDX SBOM of the production dependencies. npm 10.9 drops packages
// from `npm sbom --omit dev` (23 of 84 for 4.18.31, among them the direct dependency tar), so the
// complete SBOM (`npm sbom --sbom-format cyclonedx --package-lock-only`) is filtered here by the lock
// file: a component stays when its lock entry (property cdx:npm:package:path) is not marked dev.
// One file per platform: npm stamps a timestamp and serial number, so two builds never match.
export const SBOM_FILE = platform => `sbom-${platform}.cdx.json`;

const lockPath = component => component?.properties?.find(({ name }) => name === 'cdx:npm:package:path')?.value;
const productionLockPaths = lock => Object.entries(lock.packages || {}).filter(([key]) => key.startsWith('node_modules/') || key.includes('/node_modules/')).filter(([, entry]) => !entry.dev && !entry.link).map(([key]) => key);

export function productionSbom(sbom, lock) {
  const keep = new Set(productionLockPaths(lock));
  const components = (sbom.components || []).filter(component => keep.has(lockPath(component)));
  const refs = new Set([sbom.metadata?.component?.['bom-ref'], ...components.map(component => component['bom-ref'])]);
  const dependencies = (sbom.dependencies || []).filter(({ ref }) => refs.has(ref)).map(entry => ({ ...entry, dependsOn: (entry.dependsOn || []).filter(ref => refs.has(ref)) }));
  return { ...sbom, components, dependencies };
}

export function sbomFindings(sbom, pkg, lock) {
  if (!sbom || sbom.bomFormat !== 'CycloneDX') return ['not a CycloneDX document'];
  const components = Array.isArray(sbom.components) ? sbom.components : [];
  const byPath = new Map(components.map(component => [lockPath(component), component]));
  const findings = [];
  for (const name of Object.keys(pkg.dependencies || {})) {
    const key = `node_modules/${name}`;
    const locked = lock.packages?.[key]?.version;
    // By lock path, not by name: a nested copy of the same package (node_modules/x/node_modules/tar)
    // must not stand in for the direct dependency.
    const listed = byPath.get(key);
    if (!listed) findings.push(`missing ${name}`);
    else if (listed.version !== locked) findings.push(`${name} is ${listed.version}, lock file has ${locked}`);
  }
  const direct = new Set(Object.keys(pkg.dependencies || {}).map(name => `node_modules/${name}`));
  for (const key of productionLockPaths(lock)) if (!direct.has(key) && !byPath.has(key)) findings.push(`missing ${key}`);
  for (const component of components) {
    const entry = lock.packages?.[lockPath(component)] ?? lock.packages?.[`node_modules/${component.name}`];
    if (entry?.dev) findings.push(`dev package ${component.name}`);
  }
  return findings;
}
