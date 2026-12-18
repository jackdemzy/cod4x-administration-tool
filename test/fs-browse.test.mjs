import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { browseDirectory, FsBrowseError } from '../lib/fs-browse.mjs';

async function tree() {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'fsb-')));
  await fs.mkdir(path.join(base, 'root', 'sub'), { recursive: true });
  await fs.mkdir(path.join(base, 'outside'));
  await fs.writeFile(path.join(base, 'root', 'a.txt'), 'x');
  await fs.symlink(path.join(base, 'outside'), path.join(base, 'root', 'escape'));
  await fs.symlink(path.join(base, 'root', 'sub'), path.join(base, 'root', 'inlink'));
  return { base, root: path.join(base, 'root') };
}

test('lists folders first, files only for kind=file, drops links that leave the roots', async () => {
  const { root } = await tree();
  const dirs = await browseDirectory(root, { roots: [root] });
  assert.deepEqual(dirs.entries.map(e => e.name), ['inlink', 'sub']);
  const files = await browseDirectory(root, { kind: 'file', roots: [root] });
  assert.deepEqual(files.entries.map(e => `${e.type}:${e.name}`), ['dir:inlink', 'dir:sub', 'file:a.txt']);
  assert.equal(dirs.parent, null);
});

test('refuses relative, outside and missing paths; empty path returns the roots', async () => {
  const { base, root } = await tree();
  for (const [input, code] of [['relative/x', 'FS_BROWSE_PATH'], [path.join(base, 'outside'), 'FS_BROWSE_OUTSIDE'], [path.join(root, 'nope'), 'FS_BROWSE_NOT_FOUND'], [path.join(root, '..', 'outside'), 'FS_BROWSE_OUTSIDE']]) {
    await assert.rejects(browseDirectory(input, { roots: [root] }), error => error instanceof FsBrowseError && error.code === code, input);
  }
  assert.deepEqual((await browseDirectory('', { roots: [root] })).entries, [{ name: root, type: 'dir' }]);
});
