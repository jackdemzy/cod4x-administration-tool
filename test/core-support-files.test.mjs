import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { CORE_LIBRARIES, GAME_SUPPORT_FILES, importCoreSupport, inspectCoreSupport, provisionInstanceSupport, supportFileNames } from '../lib/core-support-files.mjs';

const require = createRequire(import.meta.url);
const AdmZip = require('adm-zip');

async function tempDir(t, name) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), `cod4x-core-support-${name}-`));
  t.after(() => fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  return dir;
}
// The layout of the CoD4x server package: <zip>/cod4x_server-<os>_21.2/cod4x-<os>-server/...
async function packageFolder(root, platform, { withExecutable = true } = {}) {
  const base = path.join(root, `cod4x_server-${platform}_21.2`, `cod4x-${platform}-server`);
  for (const name of supportFileNames(platform)) {
    await fs.mkdir(path.dirname(path.join(base, name)), { recursive: true });
    await fs.writeFile(path.join(base, name), `package:${name}`);
  }
  if (withExecutable) await fs.writeFile(path.join(base, platform === 'windows' ? 'cod4x18_dedrun.exe' : 'cod4x18_dedrun'), 'package executable');
  await fs.writeFile(path.join(base, 'readme.txt'), 'File main/xbase_00.iwd contains new plugins');
  return base;
}

test('2026-12-02 native: a core folder with only the executable is reported incomplete', async t => {
  const core = await tempDir(t, 'core');
  await fs.writeFile(path.join(core, 'cod4x18_dedrun.exe'), 'core');
  const status = await inspectCoreSupport(core, 'windows');
  assert.equal(status.complete, false);
  assert.deepEqual(status.missing, ['steam_api.dll', 'steamclient.dll', 'tier0_s.dll', 'vstdlib_s.dll', 'main/xbase_00.iwd', 'main/jcod4x_00.iwd', 'zone/cod4x_patchv2.ff']);
  assert.deepEqual((await inspectCoreSupport(core, 'linux')).missing.slice(0, 2), ['steam_api.so', 'steamclient.so']);
  await assert.rejects(inspectCoreSupport(core, 'macos'), { code: 'CORE_SUPPORT_PLATFORM_UNSUPPORTED' });
});

test('import takes the package files from a folder and never the executable', async t => {
  const core = await tempDir(t, 'core'), source = await tempDir(t, 'source');
  await fs.writeFile(path.join(core, 'cod4x18_dedrun.exe'), 'operator core');
  await packageFolder(source, 'windows');
  const result = await importCoreSupport({ source, coreDir: core, platform: 'windows' });
  assert.equal(result.complete, true);
  assert.deepEqual(result.imported.map(item => item.name).sort(), supportFileNames('windows').sort());
  assert.ok(result.imported.every(item => /^[0-9a-f]{64}$/.test(item.sha256)));
  assert.equal(await fs.readFile(path.join(core, 'cod4x18_dedrun.exe'), 'utf8'), 'operator core', 'the executable is untouched');
  assert.equal(await fs.readFile(path.join(core, 'zone', 'cod4x_patchv2.ff'), 'utf8'), 'package:zone/cod4x_patchv2.ff');
  assert.deepEqual((await fs.readdir(core)).filter(name => name.endsWith('.tmp')), []);
  // Again: identical files are kept, nothing new.
  assert.deepEqual((await importCoreSupport({ source, coreDir: core, platform: 'windows' })).imported, []);
});

test('import reads the package zip, refuses the wrong platform, a changed file and bad sources', async t => {
  const core = await tempDir(t, 'core'), source = await tempDir(t, 'source'), zips = await tempDir(t, 'zips');
  await packageFolder(source, 'windows');
  const zip = new AdmZip(); zip.addLocalFolder(source); const file = path.join(zips, 'cod4x_server-windows_21.2.zip'); zip.writeZip(file);
  const result = await importCoreSupport({ source: file, coreDir: core, platform: 'windows' });
  assert.equal(result.complete, true);
  const linuxCore = await tempDir(t, 'linux-core');
  await assert.rejects(importCoreSupport({ source: file, coreDir: linuxCore, platform: 'linux' }), { code: 'CORE_SUPPORT_PLATFORM_MISMATCH' });
  assert.deepEqual(await fs.readdir(linuxCore), [], 'a refused import writes nothing');
  await fs.writeFile(path.join(core, 'steam_api.dll'), 'another build');
  await assert.rejects(importCoreSupport({ source: file, coreDir: core, platform: 'windows' }), error => error.code === 'CORE_SUPPORT_FILE_CONFLICT' && error.conflicts.includes('steam_api.dll'));
  await assert.rejects(importCoreSupport({ source: 'relative/path.zip', coreDir: core, platform: 'windows' }), { code: 'CORE_SUPPORT_SOURCE_INVALID' });
  await assert.rejects(importCoreSupport({ source: path.join(zips, 'missing.zip'), coreDir: core, platform: 'windows' }), { code: 'CORE_SUPPORT_SOURCE_NOT_FOUND' });
  const text = path.join(zips, 'notes.txt'); await fs.writeFile(text, 'x');
  await assert.rejects(importCoreSupport({ source: text, coreDir: core, platform: 'windows' }), { code: 'CORE_SUPPORT_SOURCE_INVALID' });
  const empty = await tempDir(t, 'empty');
  await assert.rejects(importCoreSupport({ source: empty, coreDir: core, platform: 'windows' }), { code: 'CORE_SUPPORT_PACKAGE_INVALID' });
});

test('at start the game files go where the core searches: main and zone/english of the instance home', async t => {
  const core = await tempDir(t, 'core'), home = await tempDir(t, 'home');
  const first = await provisionInstanceSupport({ coreDir: core, homePath: home });
  assert.deepEqual(first, { copied: [], missing: GAME_SUPPORT_FILES.map(file => file.from) });
  const source = await tempDir(t, 'source');
  await packageFolder(source, 'windows');
  await importCoreSupport({ source, coreDir: core, platform: 'windows' });
  const second = await provisionInstanceSupport({ coreDir: core, homePath: home });
  assert.deepEqual(second, { copied: ['main/xbase_00.iwd', 'main/jcod4x_00.iwd', 'zone/english/cod4x_patchv2.ff'], missing: [] });
  assert.equal(await fs.readFile(path.join(home, 'zone', 'english', 'cod4x_patchv2.ff'), 'utf8'), 'package:zone/cod4x_patchv2.ff');
  assert.deepEqual(await provisionInstanceSupport({ coreDir: core, homePath: home }), { copied: [], missing: [] }, 'unchanged files are not copied again');
  await fs.writeFile(path.join(home, 'main', 'xbase_00.iwd'), 'stale');
  assert.deepEqual((await provisionInstanceSupport({ coreDir: core, homePath: home })).copied, ['main/xbase_00.iwd'], 'a changed copy is replaced');
  assert.ok(CORE_LIBRARIES.windows.every(name => !GAME_SUPPORT_FILES.some(file => file.to === name)), 'libraries stay next to the executable');
});
