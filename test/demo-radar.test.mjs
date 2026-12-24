import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { DESKTOP_CSP } from '../lib/desktop-csp.mjs';
import { MENU_LABELS, MENU_GUIDE } from '../lib/overview-guide.mjs';
import { createMinimapFinder, listIwiEntries } from '../lib/demo-radar-minimap.mjs';
import { minimapCandidates } from '../demo-radar/radar-controller.js';
import { MESSAGES, translator } from '../demo-radar/messages.js';

test('desktop page frames nothing (the Demo Radar is a normal page, no iframe)', () => {
  assert.doesNotMatch(DESKTOP_CSP, /frame-src/);
  assert.match(DESKTOP_CSP, /default-src 'none'/);
});

test('demo radar menu entry is described and its license files ship', () => {
  assert.ok(MENU_LABELS.demoradar);
  assert.ok(MENU_GUIDE.some(([id]) => id === 'demoradar'));
  for (const f of ['LICENSE', 'NOTICE.md', 'LICENSES/AGPL-3.0.txt']) assert.ok(fs.existsSync(new URL('../demo-radar/' + f, import.meta.url)), f);
});

test('demo radar texts exist in German for every English key', () => {
  assert.deepEqual(Object.keys(MESSAGES.de).sort(), Object.keys(MESSAGES.en).sort());
  assert.equal(translator('de')('drop.parsing', { file: 'a.dm_1', percent: 5 }), 'Lese a.dm_1 - 5 %');
  assert.equal(translator('en')('missing.key'), 'missing.key');
});

test('minimap names are asked for CoD4 demos only and are safe', () => {
  assert.deepEqual(minimapCandidates({ game: 'cod4', map: 'MP_Crash', minimap: { material: 'compass_map_mp_crash' } }), ['compass_map_mp_crash', 'mp_crash_compass']);
  assert.deepEqual(minimapCandidates({ game: 'cod2', map: 'mp_toujane' }), []);
  assert.deepEqual(minimapCandidates({ game: 'cod4', map: 'mp_crash', minimap: null }), [], 'no corners, no image');
  assert.deepEqual(minimapCandidates({ game: 'cod4', map: '../../etc', minimap: { material: 'a/b', ul: [0, 0], lr: [1, 1] } }), []);
});

// Minimal zip writer for the fixtures: stored and deflated entries, as in real .iwd files.
function zip(files) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const [name, content, deflate] of files) {
    const data = deflate ? zlib.deflateRawSync(content) : content;
    const nameBytes = Buffer.from(name, 'latin1');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(deflate ? 8 : 0, 8);
    local.writeUInt32LE(data.length, 18); local.writeUInt32LE(content.length, 22); local.writeUInt16LE(nameBytes.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(deflate ? 8 : 0, 10);
    central.writeUInt32LE(data.length, 20); central.writeUInt32LE(content.length, 24); central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, data); centrals.push(central, nameBytes);
    offset += 30 + nameBytes.length + data.length;
  }
  const cd = Buffer.concat(centrals), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

test('minimap is read from main and usermaps .iwd archives of a CoD4 folder', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cod4-'));
  try {
    const stock = Buffer.from('stock-minimap'.repeat(50)), custom = Buffer.from('custom-minimap');
    fs.mkdirSync(path.join(root, 'main'));
    fs.mkdirSync(path.join(root, 'usermaps', 'mp_custom'), { recursive: true });
    fs.writeFileSync(path.join(root, 'main', 'iw_07.iwd'), zip([['images/compass_map_mp_crash.iwi', stock, true], ['maps/mp/mp_crash.d3dbsp', Buffer.from('x'), false]]));
    fs.writeFileSync(path.join(root, 'usermaps', 'mp_custom', 'mp_custom.iwd'), zip([['images\\Compass_Map_MP_Custom.iwi', custom, false]]));
    fs.writeFileSync(path.join(root, 'main', 'broken.iwd'), 'not a zip');

    assert.deepEqual([...(await listIwiEntries(path.join(root, 'main', 'iw_07.iwd'))).keys()], ['compass_map_mp_crash']);
    const find = createMinimapFinder({ listRoots: async () => [null, path.join(root, 'missing'), root] });
    assert.deepEqual(await find('compass_map_mp_crash'), stock);
    assert.deepEqual(await find('compass_map_mp_custom'), custom);
    assert.equal(await find('compass_map_mp_none'), null);
    await assert.rejects(find('../main/iw_07'), { code: 'MINIMAP_NAME_INVALID' });
    // many custom maps never push the stock archives out of the search
    for (let i = 0; i < 401; i++) {
      fs.mkdirSync(path.join(root, 'usermaps', `mp_u${i}`));
      fs.writeFileSync(path.join(root, 'usermaps', `mp_u${i}`, `mp_u${i}.iwd`), zip([['images/compass_map_mp_crash.iwi', custom, false]]));
    }
    assert.deepEqual(await createMinimapFinder({ listRoots: async () => [root] })('compass_map_mp_crash'), stock);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('demo radar code needs no eval (the desktop CSP forbids it)', () => {
  const dir = new URL('../demo-radar/', import.meta.url);
  const files = ['DemoRadarPage.jsx', 'radar-controller.js', 'messages.js', ...fs.readdirSync(new URL('engine/', dir)).map(f => 'engine/' + f)];
  for (const f of files) assert.doesNotMatch(fs.readFileSync(new URL(f, dir), 'utf8'), /(^|[^\w.$])(new\s+)?Function\(|\beval\(/, f);
});
