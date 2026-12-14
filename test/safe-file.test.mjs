import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { readRegular, openRegular } from '../lib/safe-file.mjs';

async function directory(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'safe-file-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

test('readRegular reads a plain file and reports a missing one as ENOENT', async t => {
  const dir = await directory(t), file = path.join(dir, 'a.txt');
  await fs.writeFile(file, 'hello');
  assert.equal((await readRegular(file)).toString(), 'hello');
  await assert.rejects(readRegular(path.join(dir, 'missing')), { code: 'ENOENT' });
});

test('readRegular refuses a directory, a too large file, a second hard link and a symlink', async t => {
  const dir = await directory(t), file = path.join(dir, 'a.txt');
  await fs.writeFile(file, 'hello');
  await assert.rejects(readRegular(dir), error => ['UNSAFE_FILE', 'EISDIR'].includes(error.code));
  await assert.rejects(readRegular(file, { maxBytes: 2 }), { code: 'FILE_TOO_LARGE' });
  await fs.link(file, path.join(dir, 'b.txt'));
  await assert.rejects(readRegular(file, { singleLink: true }), { code: 'UNSAFE_FILE' });
  assert.equal((await readRegular(file)).toString(), 'hello');
  const link = path.join(dir, 'link');
  try { await fs.symlink(file, link); } catch { return; } // no symlink right on this system
  await assert.rejects(readRegular(link), error => ['UNSAFE_FILE', 'ELOOP'].includes(error.code));
  assert.equal((await readRegular(link, { allowLink: true })).toString(), 'hello');
});

test('openRegular applies the extra check to the opened file and closes the handle when it refuses', async t => {
  const dir = await directory(t), file = path.join(dir, 'a.txt');
  await fs.writeFile(file, 'hello');
  await assert.rejects(openRegular(file, { check: () => false }), { code: 'UNSAFE_FILE' });
  const { handle, stats } = await openRegular(file, { check: opened => opened.size === 5 });
  assert.equal(stats.size, 5);
  await handle.close();
});
