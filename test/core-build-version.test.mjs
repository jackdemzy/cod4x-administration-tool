import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { assertCoreBuildMatches, parseCoreBuild, readCoreBuild } from '../lib/core-build-version.mjs';

const COMMIT = '0beb470e'.repeat(5);
const OTHER = '54db3b9c'.repeat(5);
const bytes = text => Buffer.from(text, 'latin1');

test('reads the version from the Windows and the Linux build marker', () => {
  assert.deepEqual(parseCoreBuild(bytes(`MZ\0\0junk\x0021.2\0master\0${COMMIT}\0more`)), { version: '21.2', commit: COMMIT });
  assert.deepEqual(parseCoreBuild(bytes(`\x7fELF\0\x0021.3\0\0\0\0${COMMIT}\0`)), { version: '21.3', commit: COMMIT });
});

test('no marker, or two different markers, is not trusted', () => {
  assert.equal(parseCoreBuild(bytes('MZ nothing here 21.2 master')), null);
  assert.equal(parseCoreBuild(bytes(`\x0021.2\0master\0${COMMIT}\0 and \x0021.3\0master\0${OTHER}\0`)), null);
  // The same marker twice is still one build.
  assert.deepEqual(parseCoreBuild(bytes(`\x0021.2\0master\0${COMMIT}\0 \x0021.2\0master\0${COMMIT}\0`)), { version: '21.2', commit: COMMIT });
});

test('a mismatch is refused; a matching or unreadable build is accepted', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'core-build-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const exe = path.join(dir, 'cod4x18_dedrun.exe');
  await fs.writeFile(exe, bytes(`MZ\x0021.2\0master\0${COMMIT}\0`));
  await assert.rejects(assertCoreBuildMatches(exe, '21.3'), { code: 'CORE_VERSION_MISMATCH', detected: '21.2', requested: '21.3' });
  assert.deepEqual(await assertCoreBuildMatches(exe, '21.2'), { version: '21.2', commit: COMMIT });
  await fs.writeFile(exe, bytes('MZ no build info'));
  assert.equal(await assertCoreBuildMatches(exe, '21.3'), null);
  assert.equal(await readCoreBuild(path.join(dir, 'missing.exe')), null);
  assert.equal(await readCoreBuild(dir), null);
});
