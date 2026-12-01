import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { renameWithRetry } from '../lib/atomic-rename.mjs';
import { renameWithRetry as vaultRename } from '../lib/credential-vault-storage.mjs';

// Phase J (native Windows run): after the vault, the B3 plugin code write failed with EPERM while a scanner
// held the fresh file. Every write-to-temporary-then-rename in lib/ goes through the shared retry.
test('the vault keeps exporting the shared helper', () => assert.equal(vaultRename, renameWithRetry));

test('no atomic write in lib/ renames its temporary file without the retry', async () => {
  const offenders = [];
  for (const name of (await fs.readdir(new URL('../lib/', import.meta.url))).filter(file => file.endsWith('.mjs'))) {
    const source = await fs.readFile(new URL(`../lib/${name}`, import.meta.url), 'utf8');
    for (const line of source.split('\n')) if (/\bfsp?\.rename\((temporary|tmp|temp)\b/.test(line)) offenders.push(`${name}: ${line.trim()}`);
  }
  assert.deepEqual(offenders, []);
});

test('a busy rename on Windows is retried, then the write lands', async () => {
  let calls = 0;
  const rename = async () => { if (++calls < 3) throw Object.assign(new Error('busy'), { code: 'EPERM' }); };
  await renameWithRetry('a', 'b', { platform: 'win32', rename, wait: async () => {} });
  assert.equal(calls, 3);
});
