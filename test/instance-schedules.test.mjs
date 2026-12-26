import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { validateJob } from '../lib/schedule-engine.mjs';

const bundle = await build({ entryPoints: [fileURLToPath(new URL('../lib/instance-schedules.jsx', import.meta.url))], bundle: true, platform: 'node', format: 'esm', write: false, jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
  banner: { js: `import {createRequire as testCreateRequire} from 'node:module'; const require = testCreateRequire(${JSON.stringify(new URL('../package.json', import.meta.url).href)});` } });
const { newDraft, draftToJob, jobToDraft, describeResult } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));

test('a draft becomes a job the server accepts, and back', () => {
  const draft = { ...newDraft('announce'), lines: ' hello \n\nworld ' };
  const job = draftToJob(draft);
  const stored = validateJob(job, { id: 'abc123', createdAt: '2026-01-01T00:00:00.000Z' });
  assert.deepEqual(stored.lines, ['hello', 'world']);
  assert.equal(jobToDraft(stored).lines, 'hello\nworld');
  assert.equal(draftToJob({ ...newDraft('map'), map: ' ' }).map, null);
  assert.equal(draftToJob({ ...newDraft('restart'), kind: 'interval', everyMin: '30', warnMin: 5 }).warnMin, 0);
});

test('results are described in both languages', () => {
  assert.match(describeResult({ ok: false, code: 'SCHEDULE_SERVER_NOT_RUNNING', at: 'x' }, true), /Server läuft nicht/);
  assert.match(describeResult({ ok: false, code: 'SCHEDULE_SERVER_NOT_RUNNING', at: 'x' }, false), /not running/);
  assert.equal(describeResult(undefined, true), '–');
});
