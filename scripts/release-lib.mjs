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
  '/dist/index.html', '/dist/remote/remote.html', '/lib/electron-navigation-policy.cjs', '/lib/remote-gateway.mjs', '/lib/capped-log.cjs',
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

// Block 24 phase F: Content-Security-Policy checks of the packaged pages. A policy must restrict
// scripts to the app itself and forbid plugins, framing by others and base-URL changes.
export function cspFindings(csp, { name = 'CSP', frameAncestors = true } = {}) {
  if (typeof csp !== 'string' || !csp.trim()) return [`${name}: no policy`];
  // Keywords are case-insensitive and only the first of a repeated directive counts (CSP3), so
  // values are lower-cased, repeats are a finding, and script-src is an allow-list.
  const directives = new Map();
  const findings = [];
  for (const [key, ...values] of csp.split(';').map(part => part.trim().split(/\s+/)).filter(parts => parts[0])) {
    const directive = key.toLowerCase();
    if (directives.has(directive)) findings.push(`${name}: ${directive} appears twice`);
    else directives.set(directive, values.map(value => value.toLowerCase()));
  }
  const fallback = directives.get('default-src');
  const scripts = directives.get('script-src') || fallback;
  if (!fallback || !fallback.length || !fallback.every(value => value === "'self'" || value === "'none'")) findings.push(`${name}: default-src must be 'self' or 'none'`);
  if (!scripts) findings.push(`${name}: no script-src`);
  else for (const value of scripts) if (value !== "'self'" && value !== "'none'") findings.push(`${name}: script-src allows ${value}`);
  // script-src-elem and script-src-attr override script-src for script elements and handlers.
  for (const directive of ['script-src-elem', 'script-src-attr']) for (const value of directives.get(directive) || []) if (value !== "'self'" && value !== "'none'") findings.push(`${name}: ${directive} allows ${value}`);
  if (directives.get('object-src')?.join(' ') !== "'none'") findings.push(`${name}: object-src must be 'none'`);
  if (directives.get('base-uri')?.join(' ') !== "'none'") findings.push(`${name}: base-uri must be 'none'`);
  if (frameAncestors && directives.get('frame-ancestors')?.join(' ') !== "'none'") findings.push(`${name}: frame-ancestors must be 'none'`);
  return findings;
}

// The remote page (dist/remote/remote.html) gets its policy as an HTTP header from
// lib/remote-gateway.mjs (REMOTE_CSP); both come from the packaged app.asar.
export function remoteCspFindings({ html, gatewaySource }) {
  const findings = [];
  const literal = /export const REMOTE_CSP = "([^"]+)";/.exec(gatewaySource || '');
  if (!literal) findings.push('remote CSP: REMOTE_CSP not found in lib/remote-gateway.mjs');
  // Escapes would be decoded by JavaScript before the header is sent; the check reads raw text.
  else if (literal[1].includes('\\')) findings.push('remote CSP: escape sequence in REMOTE_CSP');
  else findings.push(...cspFindings(literal[1], { name: 'remote CSP' }));
  if (!/res\.setHeader\('Content-Security-Policy', REMOTE_CSP\)/.test(gatewaySource || '')) findings.push('remote CSP: the gateway does not send REMOTE_CSP');
  // Any other mention of the header could set or override it, so that one call must be the only one.
  else if ((gatewaySource.match(/content-security-policy/gi) || []).length !== 1) findings.push('remote CSP: the gateway names Content-Security-Policy more than once');
  // The header middleware must be the gateway's first middleware, ahead of every route; the served
  // header itself is checked against REMOTE_CSP by test/remote.test.mjs.
  const firstUse = /\bapp\.(?:use|get|post|all)\(([^)]*)\)/.exec(gatewaySource || '');
  if (!firstUse || firstUse[1].trim() !== 'securityHeaders' || !/const securityHeaders = [^;]*\n[^]*?res\.setHeader\('Content-Security-Policy', REMOTE_CSP\)/.test(gatewaySource)) findings.push('remote CSP: securityHeaders is not the first middleware of the gateway');
  findings.push(...inlineScriptFindings(html, 'remote page'));
  return findings;
}

// The desktop page (dist/index.html) carries its policy as a meta tag (lib/desktop-csp.mjs).
// frame-ancestors is ignored in a meta policy, so it is not required there.
export function desktopCspFindings(html) {
  // A meta policy counts only inside <head> and only for what follows it, so it must be in the head
  // before any script or stylesheet, and there must be exactly one.
  const text = typeof html === 'string' ? html : '';
  if (text.includes('<!--')) return inlineScriptFindings(html, 'desktop page');
  const metas = [...text.matchAll(/<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]+)"\s*\/?>/gi)];
  const headStart = text.search(/<head\b[^>]*>/i), headEnd = text.search(/<\/head\s*>/i);
  const firstResource = text.slice(Math.max(headStart, 0)).search(/<(?:script|link)\b/i);
  const meta = metas.length === 1 && headStart >= 0 && metas[0].index > headStart && metas[0].index < headEnd
    && (firstResource < 0 || metas[0].index < headStart + firstResource) ? metas[0] : null;
  if (metas.length && !meta) return [`desktop CSP: the meta policy must be the only one, inside <head> before any script or stylesheet`, ...inlineScriptFindings(html, 'desktop page')];
  // The browser decodes character references in the attribute; the check reads raw text, so a
  // reference (e.g. &#32;) is a finding instead of being checked in its undecoded form.
  const policy = !meta ? ['desktop CSP: no meta policy in dist/index.html']
    : meta[1].includes('&') ? ['desktop CSP: character reference in the meta policy']
      : cspFindings(meta[1], { name: 'desktop CSP', frameAncestors: false });
  return [...policy, ...inlineScriptFindings(html, 'desktop page')];
}

// script-src 'self' blocks inline scripts and handlers anyway; a built page that has one is broken.
function inlineScriptFindings(html, name) {
  if (typeof html !== 'string' || !/<html/i.test(html)) return [`${name}: no HTML`];
  // The checks read raw markup; a built page has no comments, so one (which could hide or fake a
  // tag) is a finding rather than something to strip.
  if (html.includes('<!--')) return [`${name}: HTML comment in the built page`];
  // Looks at start tags only (no removal of script bodies): a <script> start tag without src, or any
  // start tag with an on* attribute. Attribute values are read whole, so text such as title="on x=1"
  // inside a value is not taken for a handler.
  const findings = new Set();
  for (const [, tagName, attributes] of html.matchAll(/<([a-z][\w-]*)((?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*)\s*\/?>/gi)) {
    const names = [...attributes.matchAll(/\s+([^\s"'>/=]+)(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?/g)].map(match => match[1].toLowerCase());
    if (tagName.toLowerCase() === 'script' && !names.includes('src')) findings.add(`${name}: inline <script>`);
    if (names.some(attribute => attribute.startsWith('on'))) findings.add(`${name}: inline event handler`);
  }
  return [...findings];
}

// Block 24 phase F: Electron supports its three newest major versions. LATEST_ELECTRON_MAJOR is
// raised when a new stable major comes out (npm view electron dist-tags.latest; 45 on 2026-12-01).
export const LATEST_ELECTRON_MAJOR = 45;
export function electronSupportFindings(version, latestMajor = LATEST_ELECTRON_MAJOR) {
  const match = /^(\d+)\.\d+\.\d+(-.+)?$/.exec(String(version));
  if (!match) return [`Electron version ${version} not readable`];
  const major = Number(match[1]);
  if (match[2]) return [`Electron ${version} is a prerelease`];
  if (major < latestMajor - 2) return [`Electron ${version} is out of support (supported: ${latestMajor - 2} to ${latestMajor})`];
  // A newer major is fine once it is stable, but then LATEST_ELECTRON_MAJOR is out of date.
  if (major > latestMajor) return [`Electron ${version} is newer than LATEST_ELECTRON_MAJOR ${latestMajor}; raise it`];
  return [];
}

// Block 24 phase G: size budget. The start bundle (the script dist/index.html loads first) and
// app.asar may grow by at most 10 % over the values measured for 4.18.32 (app.asar: release jobs of
// PR #92, Linux and Windows); a larger release needs a
// deliberate raise here (with the reason in the changelog).
export const RELEASE_BUDGET = Object.freeze({ startBundleBytes: 403_340, asarBytes: Object.freeze({ linux: 16_024_547, win: 16_035_775 }) });
export const BUDGET_TOLERANCE = 1.10;
export function budgetFindings(sizes, budget) {
  const findings = [];
  for (const [name, limit] of Object.entries(budget)) {
    const size = sizes[name];
    if (!Number.isInteger(size) || size < 0) { findings.push(`${name}: size not measured`); continue; }
    if (!Number.isInteger(limit) || limit <= 0) { findings.push(`${name}: no budget set`); continue; }
    const allowed = Math.floor(limit * BUDGET_TOLERANCE);
    if (size > allowed) findings.push(`${name} ${size} bytes is over the budget ${limit} + 10 % (${allowed})`);
  }
  return findings;
}

// The start bundle of a built page: the module script dist/index.html loads.
export function startScriptOf(html) {
  return /<script type="module" crossorigin src="\.\/(assets\/[^"]+\.js)"><\/script>/.exec(html || '')?.[1] || null;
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

// Block 24 (4.18.32), task A3: CycloneDX 1.5 SBOM of the production dependencies, built from
// package-lock.json. `npm sbom` is not used: with --omit dev it drops production packages (npm 10.9
// and 11.21: 23 of 84, among them the direct dependency tar), and without it npm 11 refuses the tree
// (ESBOMPROBLEMS) because of the minimatch overrides for electron-builder. One file per platform.
export const SBOM_FILE = platform => `sbom-${platform}.cdx.json`;

const lockPath = component => component?.properties?.find(({ name }) => name === 'cdx:npm:package:path')?.value;
const productionLockPaths = lock => Object.entries(lock.packages || {}).filter(([key]) => key.startsWith('node_modules/')).filter(([, entry]) => !entry.dev && !entry.link).map(([key]) => key);
const nameOf = (key, entry) => entry.name || key.slice(key.lastIndexOf('node_modules/') + 'node_modules/'.length);
const purl = (name, version) => `pkg:npm/${name.startsWith('@') ? `%40${name.slice(1)}` : name}@${version}`;

// Node's lookup: <dir>/node_modules/<dep>, then each parent package's node_modules, then the root.
function resolveDependency(lock, fromKey, dep) {
  for (let base = fromKey; base; base = base.includes('/node_modules/') ? base.slice(0, base.lastIndexOf('/node_modules/')) : '') {
    const candidate = `${base}/node_modules/${dep}`;
    if (lock.packages?.[candidate]) return candidate;
  }
  return lock.packages?.[`node_modules/${dep}`] ? `node_modules/${dep}` : null;
}

function hashesOf(integrity) {
  const algorithms = { sha512: 'SHA-512', sha384: 'SHA-384', sha256: 'SHA-256', sha1: 'SHA-1' };
  return String(integrity || '').split(/\s+/).map(item => /^(sha\d+)-(.+)$/.exec(item)).filter(match => match && algorithms[match[1]])
    .map(([, algorithm, base64]) => ({ alg: algorithms[algorithm], content: Buffer.from(base64, 'base64').toString('hex') }));
}

// License of a lock entry; older packages (ssh2, cpu-features, buildcheck) only declare the legacy
// `licenses: [{ type }]` in their package.json, which npm does not copy into the lock file, so the
// installed package.json is read as a fallback. Unknown stays explicit: NOASSERTION.
function licenseOf(entry, installed) {
  const legacy = Array.isArray(installed?.licenses) ? installed.licenses.map(item => item?.type || item).filter(item => typeof item === 'string') : [];
  const text = entry.license || installed?.license?.type || installed?.license || (legacy.length > 1 ? `(${legacy.join(' OR ')})` : legacy[0]);
  if (typeof text !== 'string' || !text) return [{ license: { name: 'NOASSERTION' } }];
  return [/^[\w.+-]+$/.test(text) ? { license: { id: text } } : { expression: text }];
}

// Electron is a devDependency for npm but ships inside every installer and AppImage as the runtime.
export const BUNDLED_RUNTIME = 'cod4x:bundled-runtime';

export function sbomFromLock(pkg, lock, { timestamp = new Date().toISOString(), serialNumber = `urn:uuid:${crypto.randomUUID()}`, readInstalled = () => null } = {}) {
  const keys = productionLockPaths(lock);
  const keep = new Set(keys);
  const rootRef = `${pkg.name}@${pkg.version}`;
  const components = keys.map(key => {
    const entry = lock.packages[key];
    const name = nameOf(key, entry);
    const component = { 'bom-ref': key, type: 'library', name, version: entry.version, scope: entry.optional ? 'optional' : 'required', purl: purl(name, entry.version) };
    const hashes = hashesOf(entry.integrity);
    if (hashes.length) component.hashes = hashes;
    component.licenses = licenseOf(entry, entry.license ? null : readInstalled(key));
    if (entry.resolved) component.externalReferences = [{ type: 'distribution', url: entry.resolved }];
    component.properties = [{ name: 'cdx:npm:package:path', value: key }];
    return component;
  });
  const edges = (fromKey, deps) => Object.keys(deps || {}).map(dep => resolveDependency(lock, fromKey, dep)).filter(key => key && keep.has(key));
  const electron = lock.packages?.['node_modules/electron'];
  if (electron?.version) {
    components.push({ 'bom-ref': 'bundled:electron', type: 'framework', name: 'electron', version: electron.version, scope: 'required', purl: purl('electron', electron.version),
      licenses: licenseOf(electron, electron.license ? null : readInstalled('node_modules/electron')), properties: [{ name: BUNDLED_RUNTIME, value: 'true' }] });
  }
  // Peer dependencies count when they resolve to a shipped package (express-rate-limit -> express).
  const dependencies = [
    { ref: rootRef, dependsOn: [...edges('', pkg.dependencies), ...(electron?.version ? ['bundled:electron'] : [])] },
    ...keys.map(key => ({ ref: key, dependsOn: [...new Set(edges(key, { ...lock.packages[key].dependencies, ...lock.packages[key].optionalDependencies, ...lock.packages[key].peerDependencies }))] })),
  ];
  return {
    $schema: 'http://cyclonedx.org/schema/bom-1.5.schema.json', bomFormat: 'CycloneDX', specVersion: '1.5', serialNumber, version: 1,
    metadata: { timestamp, tools: { components: [{ type: 'application', name: 'cod4x-control release-verify' }] }, component: { 'bom-ref': rootRef, type: 'application', name: pkg.name, version: pkg.version, purl: purl(pkg.name, pkg.version), licenses: pkg.license ? [{ expression: pkg.license }] : undefined } },
    components, dependencies,
  };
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
    if (component.properties?.some(({ name, value }) => name === BUNDLED_RUNTIME && value === 'true')) continue;
    const entry = lock.packages?.[lockPath(component)] ?? lock.packages?.[`node_modules/${component.name}`];
    if (entry?.dev) findings.push(`dev package ${component.name}`);
  }
  return findings;
}
