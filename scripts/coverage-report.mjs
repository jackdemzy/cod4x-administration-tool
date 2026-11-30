// Reads coverage/lcov.info from `npm run coverage`, writes the coverage report and the
// baseline that the CI coverage job may not drop below (`--check` compares against it).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Rank 0: code that guards secrets, saved data or parses untrusted input.
const RISK_0 = /(vault|credential|secret|redaction|auth|login|totp|throttle|session|ssh|archive|restore|store|storage|persistence|rcon-protocol|rcon-status|config-engine|validat|safety|policy|csp|origin|posix-private|launch-secrets|kick-reason|web-push|pidfd|ownership)/;
// Rank 2: wording, constants and catalogues with little logic.
const RISK_2 = /(messages|lang|constants|guide|catalog|template|warnings)\.m?[cj]s$/;

export function riskRank(file) {
  if (/\.jsx$/.test(file)) return null;
  const base = path.posix.basename(file);
  if (RISK_0.test(base)) return 0;
  if (RISK_2.test(base)) return 2;
  return 1;
}

function relative(file, root) {
  const norm = file.replace(/\\/g, '/');
  const r = root.replace(/\\/g, '/').replace(/\/$/, '');
  if (norm.toLowerCase().startsWith(`${r.toLowerCase()}/`)) return norm.slice(r.length + 1);
  const at = norm.search(/(^|\/)(lib|scripts)\//);
  if (at >= 0) return norm.slice(at).replace(/^\//, '');
  return path.posix.basename(norm);
}

export function parseLcov(text, root = ROOT) {
  const out = [];
  let cur = null;
  const num = v => Number.parseInt(v, 10) || 0;
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('SF:')) {
      cur = { file: relative(line.slice(3), root), lines: { hit: 0, found: 0 }, branches: { hit: 0, found: 0 }, functions: { hit: 0, found: 0 } };
    } else if (line === 'end_of_record') {
      if (cur) out.push(cur);
      cur = null;
    } else if (cur) {
      const [key, value] = line.split(':');
      const target = { LF: ['lines', 'found'], LH: ['lines', 'hit'], BRF: ['branches', 'found'], BRH: ['branches', 'hit'], FNF: ['functions', 'found'], FNH: ['functions', 'hit'] }[key];
      if (target) cur[target[0]][target[1]] = num(value);
    }
  }
  return out;
}

const pct = ({ hit, found }) => (found === 0 ? 100 : (hit / found) * 100);
const round2 = n => Math.round(n * 100) / 100;

export function summarize(files) {
  const sum = { lines: { hit: 0, found: 0 }, branches: { hit: 0, found: 0 }, functions: { hit: 0, found: 0 } };
  for (const f of files) {
    if (riskRank(f.file) === null) continue;
    for (const k of Object.keys(sum)) { sum[k].hit += f[k].hit; sum[k].found += f[k].found; }
  }
  return { lines: round2(pct(sum.lines)), branches: round2(pct(sum.branches)), functions: round2(pct(sum.functions)) };
}

// The floor is exactly one point below the baseline.
export function thresholdsFrom(baseline) {
  const t = {};
  for (const k of ['lines', 'branches', 'functions']) t[k] = Math.max(0, round2(baseline[k] - 1));
  return t;
}

// A new baseline may not be lower than the old one unless that is asked for explicitly.
export function lowerMetrics(next, previous) {
  if (!previous) return [];
  return ['lines', 'branches', 'functions'].filter(k => next[k] < previous[k]);
}

// Files that cannot load under `node --test` and are checked another way. Every other
// source file must have a coverage record, so a module no test loads cannot drop out of
// the totals unnoticed.
export const NOT_MEASURED = new Map([
  ['electron-main.cjs', 'needs Electron; checked as text by test/security-electron.test.mjs and natively in phase J'],
]);

// The measured source set, the same as the --test-coverage-include patterns of `npm run coverage`.
export function sourceFiles(root = ROOT) {
  const out = [];
  const walk = dir => {
    for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const rel = `${dir}/${entry.name}`;
      if (entry.isDirectory()) walk(rel);
      else if (/\.(mjs|cjs)$/.test(entry.name)) out.push(rel);
    }
  };
  walk('lib');
  for (const name of ['installer-server.mjs', 'electron-main.cjs']) if (fs.existsSync(path.join(root, name))) out.push(name);
  for (const name of fs.readdirSync(path.join(root, 'scripts'))) if (/^release.*\.mjs$/.test(name)) out.push(`scripts/${name}`);
  return out.sort();
}

export function missingSources(files, sources, notMeasured = NOT_MEASURED) {
  const seen = new Set(files.map(f => f.file));
  return sources.filter(f => !seen.has(f) && !notMeasured.has(f));
}

export function checkAgainstBaseline(total, baseline) {
  const floor = thresholdsFrom(baseline);
  return ['lines', 'branches', 'functions']
    .filter(k => total[k] < floor[k])
    .map(k => `${k} ${total[k]} % is below the floor of ${floor[k]} %`);
}

export function renderReport(files, { version }) {
  const rows = files
    .filter(f => riskRank(f.file) !== null)
    .map(f => ({ ...f, rank: riskRank(f.file), l: pct(f.lines), b: pct(f.branches), fn: pct(f.functions) }))
    .sort((a, b) => a.rank - b.rank || a.b - b.b || a.file.localeCompare(b.file));
  const total = summarize(files);
  const t = thresholdsFrom(total);
  const fmt = n => n.toFixed(2);
  return [
    `# Test coverage ${version}`,
    '',
    'Measured with `npm run coverage` (Node built-in coverage, `node --test --experimental-test-coverage`).',
    'Scope: `lib/**/*.mjs`, `lib/**/*.cjs`, `installer-server.mjs`, `electron-main.cjs`, `scripts/release*.mjs`. JSX views are not counted; they are covered by the E2E tests.',
    '',
    `Total: lines ${fmt(total.lines)} %, branches ${fmt(total.branches)} %, functions ${fmt(total.functions)} %.`,
    `CI floor (baseline minus one point): lines ${t.lines} %, branches ${t.branches} %, functions ${t.functions} %.`,
    '',
    'Measurement limits:',
    '- `installer-server.mjs` runs mostly as a child process in the E2E tests (`test/support/e2e-backend.mjs`). V8 writes a child\'s coverage only on a clean exit, and the tests stop the backend with a signal, so its number is a lower bound.',
    ...[...NOT_MEASURED].map(([file, why]) => `- \`${file}\` is not measured: ${why}.`),
    '- Every other source file must have a record; `npm run coverage:check` fails when one is missing, so an unloaded module cannot drop out of the totals.',
    '',
    'Risk: 0 = guards secrets, saved data or parses untrusted input; 1 = backend logic; 2 = wording, constants, catalogues.',
    'Sorted by risk, then by branch coverage (lowest first).',
    '',
    '| File | Risk | Lines % | Branches % | Functions % |',
    '|---|---|---|---|---|',
    ...rows.map(r => `| ${r.file} | ${r.rank} | ${fmt(r.l)} | ${fmt(r.b)} | ${fmt(r.fn)} |`),
    '',
  ].join('\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const lcovPath = path.join(ROOT, 'coverage', 'lcov.info');
  const baselinePath = path.join(ROOT, 'coverage', 'baseline.json');
  const files = parseLcov(fs.readFileSync(lcovPath, 'utf8'), ROOT);
  if (files.length === 0) throw new Error(`No coverage records in ${lcovPath}`);
  const total = summarize(files);
  if (process.argv[2] === '--check') {
    const problems = [
      ...missingSources(files, sourceFiles(ROOT)).map(f => `${f} has no coverage record (no test loads it)`),
      ...checkAgainstBaseline(total, JSON.parse(fs.readFileSync(baselinePath, 'utf8'))),
    ];
    console.log(`Coverage ${JSON.stringify(total)}`);
    for (const p of problems) console.error(p);
    process.exitCode = problems.length ? 1 : 0;
  } else {
    const allowLower = process.argv.includes('--allow-lower');
    const previous = fs.existsSync(baselinePath) ? JSON.parse(fs.readFileSync(baselinePath, 'utf8')) : null;
    const lower = lowerMetrics(total, previous);
    if (lower.length && !allowLower) {
      console.error(`Coverage ${JSON.stringify(total)} is below the baseline ${JSON.stringify(previous)} for ${lower.join(', ')}; baseline not changed (pass --allow-lower to lower it on purpose).`);
      process.exitCode = 1;
    } else {
      const version = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
      fs.writeFileSync(baselinePath, `${JSON.stringify(total, null, 2)}\n`);
      const reportPath = path.join(ROOT, 'docs', 'COVERAGE.md');
      fs.writeFileSync(reportPath, renderReport(files, { version }));
      console.log(`Coverage ${JSON.stringify(total)} -> ${path.relative(ROOT, reportPath)}, coverage/baseline.json`);
    }
  }
}
