import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { renameWithRetry, renameRetryDelay, RENAME_RETRY_BUDGET_MS, RENAME_RETRY_MAX_DELAY_MS } from '../lib/atomic-rename.mjs';
import { renameWithRetry as vaultRename } from '../lib/credential-vault-storage.mjs';

// Phase J (native Windows run): after the vault, the B3 plugin code write failed with EPERM while a scanner
// held the fresh file. Every write-to-temporary-then-rename in lib/ goes through the shared retry.
test('the vault keeps exporting the shared helper', () => assert.equal(vaultRename, renameWithRetry));

test('no atomic write in lib/, the backend or the Electron main process renames its temporary file without the retry', async () => {
  const offenders = [];
  const files = (await fs.readdir(new URL('../lib/', import.meta.url))).filter(file => /\.(mjs|cjs)$/.test(file)).map(file => `lib/${file}`);
  for (const name of [...files, 'installer-server.mjs', 'electron-main.cjs']) {
    const source = await fs.readFile(new URL(`../${name}`, import.meta.url), 'utf8');
    for (const line of source.split('\n')) if (/\bfsp?\.rename\((temporary|tmp|temp|\w+\.tmp)\b/.test(line)) offenders.push(`${name}: ${line.trim()}`);
  }
  assert.deepEqual(offenders, []);
});

test('the Electron main process and the ES modules share one retry', async () => {
  const require = createRequire(import.meta.url);
  assert.equal(require('../lib/atomic-rename.cjs').renameWithRetry, renameWithRetry);
  assert.match(await fs.readFile(new URL('../electron-main.cjs', import.meta.url), 'utf8'), /await renameWithRetry\(tmp, file,/);
});

// Native test run on main c302734: the old schedule gave up after about 0.7 s and the B3 plugin write
// failed with EPERM in 2 of 6 runs while a scanner held welcome.ini.tmp.
test('the backoff grows exponentially and is capped', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 20].map(renameRetryDelay), [25, 50, 100, 200, 400, 500, 500, 500]);
  assert.equal(RENAME_RETRY_MAX_DELAY_MS, 500);
  assert.ok(RENAME_RETRY_BUDGET_MS >= 5000, 'a scanner hold of a few seconds must not fail a save');
});

test('a file held for several seconds still lands within the budget', async () => {
  let clock = 0, calls = 0;
  const waits = [];
  const rename = async () => { calls++; if (clock < 4000) throw Object.assign(new Error('held'), { code: 'EPERM' }); return 'moved'; };
  const result = await renameWithRetry('a', 'b', { platform: 'win32', rename, now: () => clock, wait: async ms => { waits.push(ms); clock += ms; } });
  assert.equal(result, 'moved');
  assert.ok(clock >= 4000 && clock < 5000, `waited ${clock} ms`);
  assert.deepEqual(waits.slice(0, 6), [25, 50, 100, 200, 400, 500]);
  assert.equal(calls, waits.length + 1);
});

test('a file held longer than the budget fails with the original error, without waiting past the budget', async () => {
  let clock = 0;
  const rename = async () => { throw Object.assign(new Error('held'), { code: 'EBUSY' }); };
  await assert.rejects(renameWithRetry('a', 'b', { platform: 'win32', rename, budgetMs: 3000, now: () => clock, wait: async ms => { clock += ms; } }), { code: 'EBUSY' });
  assert.ok(clock <= 3000, `waited ${clock} ms`);
  assert.ok(clock > 2000, `gave up early at ${clock} ms`);
});

test('an injected wait that returns at once still ends at the budget', async () => {
  let calls = 0;
  const rename = async () => { calls++; throw Object.assign(new Error('held'), { code: 'EACCES' }); };
  await assert.rejects(renameWithRetry('a', 'b', { platform: 'win32', rename, budgetMs: 1000, wait: async () => {} }), { code: 'EACCES' });
  assert.ok(calls > 1 && calls < 10, `${calls} attempts`);
});

test('a busy rename on Windows is retried, then the write lands', async () => {
  let calls = 0;
  const rename = async () => { if (++calls < 3) throw Object.assign(new Error('busy'), { code: 'EPERM' }); };
  await renameWithRetry('a', 'b', { platform: 'win32', rename, wait: async () => {} });
  assert.equal(calls, 3);
});

// CI (windows-latest): a directory at the target answers EPERM on Windows. That is permanent, so the
// save must fail at once (runtime-http-integration expects the HTTP error within its 5 s timeout).
test('a target that can never be replaced (directory or read-only file) fails at once', async () => {
  for (const info of [{ isDirectory: () => true, mode: 0o40755 }, { isDirectory: () => false, mode: 0o100444 }]) {
    let calls = 0, waited = 0;
    const rename = async () => { calls++; throw Object.assign(new Error('blocked'), { code: 'EPERM' }); };
    await assert.rejects(renameWithRetry('a', 'b', { platform: 'win32', rename, stat: async () => info, wait: async ms => { waited += ms; } }), { code: 'EPERM' });
    assert.equal(calls, 1);
    assert.equal(waited, 0);
  }
  let calls = 0;
  const rename = async () => { if (++calls < 3) throw Object.assign(new Error('held'), { code: 'EPERM' }); };
  await renameWithRetry('a', 'b', { platform: 'win32', rename, stat: async () => ({ isDirectory: () => false, mode: 0o100644 }), wait: async () => {} });
  assert.equal(calls, 3, 'a writable file that is only held is retried');
});

test('a real directory at the target is reported without waiting', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'rename-dir-'));
  try {
    await fs.mkdir(path.join(dir, 'target'));
    let waited = 0;
    await assert.rejects(renameWithRetry(path.join(dir, 'a'), path.join(dir, 'target'), { platform: 'win32', rename: async () => { throw Object.assign(new Error('dir'), { code: 'EPERM' }); }, wait: async ms => { waited += ms; } }), { code: 'EPERM' });
    assert.equal(waited, 0);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});
