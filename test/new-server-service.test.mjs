import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createServerFromScratch, detectCod4Installations, NewServerError } from '../lib/new-server-service.mjs';

async function fixture({ withMods = true } = {}) {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ns-')));
  const cod = path.join(base, 'cod4'), parent = path.join(base, 'servers');
  await fs.mkdir(path.join(cod, 'main'), { recursive: true });
  await fs.mkdir(path.join(cod, 'zone', 'english'), { recursive: true });
  await fs.mkdir(parent);
  await fs.writeFile(path.join(cod, 'main', 'iw_00.iwd'), 'aaaa');
  await fs.writeFile(path.join(cod, 'main', 'readme.txt'), 'skip me');
  await fs.writeFile(path.join(cod, 'zone', 'english', 'common.ff'), 'bb');
  if (withMods) { await fs.mkdir(path.join(cod, 'mods', 'promod'), { recursive: true }); await fs.writeFile(path.join(cod, 'mods', 'promod', 'x.iwd'), 'm'); }
  return { base, cod, parent };
}
const inspect = async p => ({ valid: (await fs.stat(path.join(p, 'main')).catch(() => null)) !== null, baseGamePath: p, reasons: [{ message: 'no main' }] });
const deps = (over = {}) => ({
  inspect, freeBytes: async () => 1e9, log() {}, roots: [os.tmpdir(), '/tmp'],
  installCore: async ({ folder }) => { await fs.writeFile(path.join(folder, 'core.bin'), 'core'); return { executablePath: path.join(folder, 'core.bin') }; },
  createInstance: async def => ({ id: def.id }),
  ...over,
});
const input = (fx, over = {}) => ({ parentFolder: fx.parent, name: 'Public01', port: 28960, platform: 'linux', cod4xVersion: '21.4', baseGameSource: fx.cod, ...over });

test('detection keeps only valid candidates, defaults first, no duplicates', async () => {
  const fx = await fixture();
  const found = await detectCod4Installations({ platform: 'linux', inspect, candidates: [fx.cod, '/nope'], instanceBasePaths: [fx.cod, path.join(fx.base, 'servers')] });
  assert.deepEqual(found.map(f => f.source), ['default']);
});

test('success: folders, game files (iwd only), mods copied, source untouched, instance registered', async () => {
  const fx = await fixture();
  const result = await createServerFromScratch(input(fx), deps());
  const folder = path.join(fx.parent, 'Public01');
  assert.equal(result.instanceId, 'public01');
  for (const rel of ['main/iw_00.iwd', 'zone/english/common.ff', 'mods/promod/x.iwd', 'usermaps', 'logs', 'core.bin']) await fs.access(path.join(folder, rel));
  await assert.rejects(fs.access(path.join(folder, 'main', 'readme.txt')));
  assert.equal(await fs.readFile(path.join(fx.cod, 'main', 'iw_00.iwd'), 'utf8'), 'aaaa');
});

test('mods are copied only when selected', async () => {
  const fx = await fixture();
  await createServerFromScratch(input(fx, { copyMods: false }), deps());
  assert.deepEqual(await fs.readdir(path.join(fx.parent, 'Public01', 'mods')), []);
});

test('invalid base game, existing name and low disk space stop before anything is written', async () => {
  const fx = await fixture();
  await assert.rejects(createServerFromScratch(input(fx, { baseGameSource: path.join(fx.base, 'none') }), deps()), e => e.code === 'NEWSERVER_BASEGAME');
  await assert.rejects(createServerFromScratch(input(fx), deps({ freeBytes: async () => 1 })), e => e.code === 'NEWSERVER_DISK');
  await assert.rejects(createServerFromScratch(input(fx), deps({ instanceExists: async id => id === 'public01' })), e => e.code === 'NEWSERVER_EXISTS' && e.status === 409);
  assert.deepEqual(await fs.readdir(fx.parent), []);
  await fs.mkdir(path.join(fx.parent, 'Public01'));
  await fs.writeFile(path.join(fx.parent, 'Public01', 'keep'), '1');
  await assert.rejects(createServerFromScratch(input(fx), deps()), e => e.code === 'NEWSERVER_EXISTS');
  assert.equal(await fs.readFile(path.join(fx.parent, 'Public01', 'keep'), 'utf8'), '1');
});

test('a failed download removes the new folder and nothing else', async () => {
  const fx = await fixture();
  await assert.rejects(createServerFromScratch(input(fx), deps({ installCore: async () => { throw new Error('download failed'); } })), /download failed/);
  assert.deepEqual(await fs.readdir(fx.parent), []);
  await assert.rejects(createServerFromScratch(input(fx, { name: '../evil' }), deps()), e => e instanceof NewServerError && e.code === 'NEWSERVER_NAME');
});

test('names, ports, UNC paths and the managed folder are refused before anything is touched', async () => {
  const fx = await fixture();
  for (const [over, code] of [[{ name: '1abc' }, 'NEWSERVER_NAME'], [{ name: 'a_b' }, 'NEWSERVER_NAME'], [{ port: 28960.5 }, 'NEWSERVER_PORT'], [{ parentFolder: '\\\\host\\share' }, 'NEWSERVER_NETWORK_PATH']]) {
    await assert.rejects(createServerFromScratch(input(fx, over), deps()), e => e.code === code, JSON.stringify(over));
  }
  await assert.rejects(createServerFromScratch(input(fx), deps({ managedRoot: fx.parent })), e => e.code === 'NEWSERVER_PARENT');
  assert.deepEqual(await fs.readdir(fx.parent), []);
});

test('folders outside the allowed roots are refused', async () => {
  const fx = await fixture();
  await assert.rejects(createServerFromScratch(input(fx), deps({ roots: ['/nonexistent-root'] })), e => e.code === 'NEWSERVER_PARENT');
  await assert.rejects(createServerFromScratch(input(fx), deps({ roots: [fx.parent] })), e => e.code === 'NEWSERVER_BASEGAME');
  assert.deepEqual(await fs.readdir(fx.parent), []);
});

test('an unavailable core download is refused before any game file is copied', async () => {
  const fx = await fixture();
  const preflightCore = async () => { throw new NewServerError('NEWSERVER_CORE_UNAVAILABLE', 'none', 400); };
  await assert.rejects(createServerFromScratch(input(fx), deps({ preflightCore })), e => e.code === 'NEWSERVER_CORE_UNAVAILABLE');
  assert.deepEqual(await fs.readdir(fx.parent), []);
});

test('an existing core folder is copied instead of downloading, without touching game files', async () => {
  const fx = await fixture();
  const coreDir = path.join(fx.base, 'core');
  await fs.mkdir(path.join(coreDir, 'main'), { recursive: true });
  await fs.writeFile(path.join(coreDir, 'cod4x18_dedrun.exe'), 'exe');
  await fs.writeFile(path.join(coreDir, 'main', 'xbase_00.iwd'), 'x');
  let downloaded = false;
  const result = await createServerFromScratch(input(fx, { coreSource: coreDir }), deps({ coreExecutable: 'cod4x18_dedrun.exe', installCore: async () => { downloaded = true; } }));
  assert.equal(downloaded, false);
  assert.equal(await fs.readFile(path.join(result.folder, 'cod4x18_dedrun.exe'), 'utf8'), 'exe');
  assert.equal(await fs.readFile(path.join(result.folder, 'main', 'xbase_00.iwd'), 'utf8'), 'x');
  assert.equal(await fs.readFile(path.join(result.folder, 'main', 'iw_00.iwd'), 'utf8'), 'aaaa');
  await assert.rejects(createServerFromScratch(input(fx, { name: 'Other', coreSource: path.join(fx.base, 'nocore') }), deps()), e => e.code === 'NEWSERVER_CORE_SOURCE');
});

test('package files and mod folders are copied from chosen folders; missing support files are reported', async () => {
  const fx = await fixture();
  const coreDir = path.join(fx.base, 'core2');
  await fs.mkdir(coreDir);
  await fs.writeFile(path.join(coreDir, 'cod4x18_dedrun.exe'), 'exe');
  const pkg = path.join(fx.base, 'pkg');
  await fs.mkdir(path.join(pkg, 'main'), { recursive: true });
  await fs.mkdir(path.join(pkg, 'zone'), { recursive: true });
  await fs.writeFile(path.join(pkg, 'main', 'xbase_00.iwd'), 'x');
  await fs.writeFile(path.join(pkg, 'main', 'jcod4x_00.iwd'), 'j');
  await fs.writeFile(path.join(pkg, 'zone', 'cod4x_patchv2.ff'), 'p');
  await fs.writeFile(path.join(pkg, 'steam_api.dll'), 's');
  const bots = path.join(fx.base, 'mp_bots');
  await fs.mkdir(bots);
  await fs.writeFile(path.join(bots, 'mod.ff'), 'b');
  const result = await createServerFromScratch(input(fx, { platform: 'windows', coreSource: coreDir, packageSource: pkg, modSources: [bots] }), deps({ coreExecutable: 'cod4x18_dedrun.exe' }));
  assert.equal(await fs.readFile(path.join(result.folder, 'mods', 'mp_bots', 'mod.ff'), 'utf8'), 'b');
  assert.equal(await fs.readFile(path.join(result.folder, 'main', 'xbase_00.iwd'), 'utf8'), 'x');
  assert.ok(result.missingSupportFiles.every(item => !/xbase_00|jcod4x_00|patchv2/.test(item)));
  const bare = await createServerFromScratch(input(fx, { name: 'Bare', platform: 'windows', coreSource: coreDir }), deps({ coreExecutable: 'cod4x18_dedrun.exe' }));
  assert.ok(bare.missingSupportFiles.includes('main/xbase_00.iwd'));
  await assert.rejects(createServerFromScratch(input(fx, { name: 'Bad', coreSource: coreDir, modSources: ['/etc'] }), deps({ coreExecutable: 'cod4x18_dedrun.exe' })), e => e.code === 'NEWSERVER_MOD_SOURCE');
});

test('Bot Warfare is installed through the injected downloader after the game files and before registration', async () => {
  const fx = await fixture();
  const order = [];
  const result = await createServerFromScratch(input(fx, { botWarfare: true }), deps({ installBotWarfare: async ({ folder }) => { order.push('bw'); await fs.mkdir(path.join(folder, 'mods', 'mp_bots'), { recursive: true }); }, createInstance: async def => { order.push('create'); order.push(def.fsGame); return { id: def.id }; } }));
  assert.deepEqual(order, ['bw', 'create', 'mods/mp_bots']);
  assert.ok((await fs.stat(path.join(result.folder, 'mods', 'mp_bots'))).isDirectory());
  await assert.rejects(createServerFromScratch(input(fx, { name: 'NoBw', botWarfare: true }), deps()), e => e.code === 'NEWSERVER_BOTWARFARE');
  assert.deepEqual((await fs.readdir(fx.parent)).sort(), ['Public01']);
});

test('the core build is checked before copying and the core proof is written after it', async () => {
  const fx = await fixture();
  const coreDir = path.join(fx.base, 'core3');
  await fs.mkdir(coreDir);
  await fs.writeFile(path.join(coreDir, 'cod4x18_dedrun.exe'), 'exe');
  const adopted = [];
  const checkCoreBuild = async () => { throw new NewServerError('NEWSERVER_CORE_VERSION', 'is 21.2, not 21.3'); };
  await assert.rejects(createServerFromScratch(input(fx, { coreSource: coreDir }), deps({ coreExecutable: 'cod4x18_dedrun.exe', checkCoreBuild })), e => e.code === 'NEWSERVER_CORE_VERSION');
  assert.deepEqual(await fs.readdir(fx.parent), []);
  await createServerFromScratch(input(fx, { coreSource: coreDir }), deps({ coreExecutable: 'cod4x18_dedrun.exe', adoptCore: async args => adopted.push(args) }));
  assert.equal(adopted.length, 1);
  assert.match(adopted[0].executablePath, /cod4x18_dedrun\.exe$/);
});

test('missing package files are fetched through the injected official-package downloader', async () => {
  const fx = await fixture();
  const coreDir = path.join(fx.base, 'core3');
  await fs.mkdir(coreDir);
  await fs.writeFile(path.join(coreDir, 'cod4x18_dedrun.exe'), 'exe');
  const pkg = path.join(fx.base, 'dl', 'pkg');
  await fs.mkdir(path.join(pkg, 'main'), { recursive: true });
  await fs.mkdir(path.join(pkg, 'zone'), { recursive: true });
  await fs.writeFile(path.join(pkg, 'main', 'xbase_00.iwd'), 'x');
  await fs.writeFile(path.join(pkg, 'main', 'jcod4x_00.iwd'), 'j');
  await fs.writeFile(path.join(pkg, 'zone', 'cod4x_patchv2.ff'), 'p');
  await fs.writeFile(path.join(pkg, 'steam_api.dll'), 's');
  let cleaned = false;
  const result = await createServerFromScratch(input(fx, { platform: 'windows', coreSource: coreDir }), deps({ coreExecutable: 'cod4x18_dedrun.exe', downloadSupportPackage: async () => ({ file: pkg, cleanup: async () => { cleaned = true; } }) }));
  assert.equal(cleaned, true);
  assert.equal(await fs.readFile(path.join(result.folder, 'zone', 'cod4x_patchv2.ff'), 'utf8').catch(() => 'none'), 'p');
  assert.ok(result.missingSupportFiles.every(item => !/xbase_00|jcod4x_00|patchv2/.test(item)));
});

test('Bot Warfare is not downloaded when mods/mp_bots already exists; bot names get the [BOT] prefix', async () => {
  const fx = await fixture();
  const bots = path.join(fx.base, 'mp_bots');
  await fs.mkdir(path.join(bots, 'scriptdata'), { recursive: true });
  await fs.writeFile(path.join(bots, 'mod.ff'), 'b');
  await fs.writeFile(path.join(bots, 'scriptdata', 'botnames.txt'), 'bota\r\n[BOT]botb\r\n');
  let called = false;
  const r = await createServerFromScratch(input(fx, { botWarfare: true, modSources: [bots] }), deps({ installBotWarfare: async () => { called = true; } }));
  assert.equal(called, false);
  assert.equal(await fs.readFile(path.join(r.folder, 'mods', 'mp_bots', 'scriptdata', 'botnames.txt'), 'utf8'), '[BOT]bota\r\n[BOT]botb\r\n');
});

test('the [BOT] prefix can be switched off', async () => {
  const fx = await fixture();
  const bots = path.join(fx.base, 'mp_bots2');
  await fs.mkdir(path.join(bots, 'scriptdata'), { recursive: true });
  await fs.writeFile(path.join(bots, 'scriptdata', 'botnames.txt'), 'bota\r\n');
  const r = await createServerFromScratch(input(fx, { botPrefix: false, modSources: [bots] }), deps());
  assert.equal(await fs.readFile(path.join(r.folder, 'mods', 'mp_bots2', 'scriptdata', 'botnames.txt'), 'utf8'), 'bota\r\n');
});
