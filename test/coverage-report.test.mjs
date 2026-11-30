import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseLcov, riskRank, summarize, thresholdsFrom, renderReport } from '../scripts/coverage-report.mjs';

const LCOV = [
  'TN:',
  'SF:/repo/lib/credential-vault-codec.mjs',
  'FNF:4', 'FNH:3', 'BRF:10', 'BRH:6', 'LF:100', 'LH:90',
  'end_of_record',
  'TN:',
  'SF:C:\\repo\\lib\\monitor-dashboard.jsx',
  'FNF:2', 'FNH:0', 'BRF:0', 'BRH:0', 'LF:20', 'LH:0',
  'end_of_record',
  'SF:/repo/lib/remote-lang.mjs',
  'FNF:0', 'FNH:0', 'BRF:4', 'BRH:4', 'LF:10', 'LH:10',
  'end_of_record',
].join('\n');

test('parseLcov reads per-file totals and normalises paths to the repository', () => {
  const files = parseLcov(LCOV, '/repo');
  assert.deepEqual(files[0], {
    file: 'lib/credential-vault-codec.mjs',
    lines: { hit: 90, found: 100 },
    branches: { hit: 6, found: 10 },
    functions: { hit: 3, found: 4 },
  });
  assert.equal(files[1].file, 'lib/monitor-dashboard.jsx');
  assert.equal(files.length, 3);
});

test('parseLcov ignores a record without SF and tolerates CRLF', () => {
  const files = parseLcov('LF:3\r\nLH:1\r\nend_of_record\r\nSF:/repo/lib/a.mjs\r\nLF:2\r\nLH:2\r\nend_of_record\r\n', '/repo');
  assert.equal(files.length, 1);
  assert.deepEqual(files[0].lines, { hit: 2, found: 2 });
  assert.deepEqual(files[0].branches, { hit: 0, found: 0 });
});

test('riskRank puts security, storage and parser modules first and drops JSX', () => {
  assert.equal(riskRank('lib/credential-vault-codec.mjs'), 0);
  assert.equal(riskRank('lib/rcon-status.mjs'), 0);
  assert.equal(riskRank('lib/archive-install.mjs'), 0);
  assert.equal(riskRank('lib/server-instance-store.mjs'), 0);
  assert.equal(riskRank('installer-server.mjs'), 1);
  assert.equal(riskRank('lib/monitor-collector.mjs'), 1);
  assert.equal(riskRank('lib/remote-lang.mjs'), 2);
  assert.equal(riskRank('lib/monitor-dashboard.jsx'), null);
});

test('summarize totals only the files that count', () => {
  const total = summarize(parseLcov(LCOV, '/repo'));
  assert.deepEqual(total, { lines: 90.91, branches: 71.43, functions: 75 });
});

test('thresholdsFrom is exactly one point below the baseline, never below zero', () => {
  assert.deepEqual(thresholdsFrom({ lines: 90.91, branches: 71.43, functions: 0.5 }),
    { lines: 89.91, branches: 70.43, functions: 0 });
});

test('lowerMetrics names every total that would lower the baseline', async () => {
  const { lowerMetrics } = await import('../scripts/coverage-report.mjs');
  assert.deepEqual(lowerMetrics({ lines: 80, branches: 90, functions: 70 }, { lines: 81, branches: 90, functions: 70 }), ['lines']);
  assert.deepEqual(lowerMetrics({ lines: 80, branches: 90, functions: 70 }, null), []);
});

test('renderReport orders by risk, then by branch coverage ascending', () => {
  const md = renderReport(parseLcov(LCOV, '/repo'), { version: '4.18.32' });
  assert.match(md, /^# Test coverage 4\.18\.32/m);
  assert.ok(md.indexOf('credential-vault-codec') < md.indexOf('remote-lang'));
  assert.doesNotMatch(md, /monitor-dashboard/);
  assert.match(md, /\| lib\/credential-vault-codec\.mjs \| 0 \| 90\.00 \| 60\.00 \| 75\.00 \|/);
});

test('checkAgainstBaseline fails only when a total drops below its floor', async () => {
  const { checkAgainstBaseline } = await import('../scripts/coverage-report.mjs');
  const base = { lines: 90.91, branches: 71.43, functions: 75 };
  assert.deepEqual(checkAgainstBaseline({ lines: 89.91, branches: 70.43, functions: 74 }, base), []);
  assert.deepEqual(checkAgainstBaseline({ lines: 89.9, branches: 70.43, functions: 73.99 }, base),
    ['lines 89.9 % is below the floor of 89.91 %', 'functions 73.99 % is below the floor of 74 %']);
});

test('missingSources reports source files without a record, except the ones measured elsewhere', async () => {
  const { missingSources, sourceFiles } = await import('../scripts/coverage-report.mjs');
  const files = [{ file: 'lib/a.mjs' }];
  assert.deepEqual(missingSources(files, ['lib/a.mjs', 'lib/b.mjs', 'electron-main.cjs']), ['lib/b.mjs']);
  const real = sourceFiles();
  assert.ok(real.includes('lib/credential-vault-codec.mjs'));
  assert.ok(real.includes('electron-main.cjs'));
  assert.ok(real.includes('scripts/release-lib.mjs'));
  assert.ok(!real.some(f => f.endsWith('.jsx')));
});
