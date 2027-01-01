import test from 'node:test';
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, symlink, link } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parsePromodStats, readPromodStats, readPromodEntries } from '../lib/promod-stats.mjs';

const LOG = [
  '  0:01 InitGame: \\g_gametype\\sd',
  '  1:10 P_A;0000000000000000000000000000abcd;0;^1Alpha;10;4;120;80;5;0',
  '  1:10 P_A;0000000000000000000000000000abcd;0;Alpha;10;1;30;0;0;0',
  '  1:11 P_A;2222;1;Br;avo;0;0;0;40;0;5',
  '  1:12 P_P;0000000000000000000000000000abcd;0;Alpha',
  '  1:13 P_D;2222;1;Br;avo',
  '  1:14 P_A;2222;1;bad;x;1;1;1;1;1',
  '  1:15 say;2222;1;P_A;3333;1;Fake;9;9;9;9;9;9',
].join('\n');

test('parsePromodStats sums rounds per id and ignores chat and broken lines', () => {
  const [alpha, bravo, ...rest] = parsePromodStats(LOG);
  assert.equal(rest.length, 0);
  assert.deepEqual([alpha.name, alpha.shots, alpha.hits, alpha.accuracy, alpha.damage, alpha.plants], ['Alpha', 20, 5, 25, 150, 1]);
  assert.deepEqual([bravo.name, bravo.accuracy, bravo.taken, bravo.friendlyTaken, bravo.defuses], ['Br;avo', null, 40, 5, 1]);
});

test('readPromodStats reads the tail of the instance game log', async t => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'promod-')); t.after(() => rm(home, { recursive: true, force: true }));
  const instance = { id: 'a', homePath: home, fsGame: '' }, entries = [{ name: 'g_log', value: 'games_mp.log' }];
  assert.deepEqual(await readPromodStats(instance, []), { configured: false, players: [] });
  assert.deepEqual(await readPromodStats(instance, entries), { configured: true, players: [] });
  await mkdir(path.join(home, 'main'));
  await writeFile(path.join(home, 'main', 'games_mp.log'), LOG);
  assert.equal((await readPromodStats(instance, entries)).players.length, 2);
  const tail = await readPromodStats(instance, entries, { tailBytes: 150 });
  assert.equal(tail.truncated, true);
});

test('players without a unique id are told apart by name', () => {
  const players = parsePromodStats('P_P;0;1;botA\nP_P;0;2;botB');
  assert.deepEqual(players.map(player => [player.name, player.plants]), [['botA', 1], ['botB', 1]]);
});

test('readPromodEntries accepts a config with dvars outside the editor schema', async t => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'promod-')); t.after(() => rm(home, { recursive: true, force: true }));
  await mkdir(path.join(home, 'main'));
  await writeFile(path.join(home, 'main', 'server.cfg'), 'sets _Admin ""\nset g_log "games_mp.log"\n');
  const entries = await readPromodEntries({ id: 'a', homePath: home, configPath: path.join(home, 'main', 'server.cfg'), fsGame: '' });
  assert.equal(entries.find(entry => entry.name === 'g_log').value, 'games_mp.log');
});

test('with a mod, games_mp.log written after a map change counts together with the configured log', async t => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'promod-')); t.after(() => rm(home, { recursive: true, force: true }));
  const mod = path.join(home, 'mods', 'fps_promod_276'), instance = { id: 'a', homePath: home, fsGame: 'mods/fps_promod_276' };
  await mkdir(path.join(mod, 'logs'), { recursive: true });
  await writeFile(path.join(mod, 'logs', 'games_mp.log'), 'P_P;1;0;Alpha\n');
  await writeFile(path.join(mod, 'games_mp.log'), 'P_P;1;0;Alpha\nP_D;1;0;Alpha');
  const read = async value => (await readPromodStats(instance, [{ name: 'g_log', value }])).players;
  assert.deepEqual((await read('logs/games_mp.log')).map(player => [player.plants, player.defuses]), [[2, 1]]);
  // The same file is not read twice when g_log already points at it.
  assert.deepEqual((await read('games_mp.log')).map(player => [player.plants, player.defuses]), [[1, 1]]);
});

test('a linked log folder or a hardlinked log is not read', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'promod-')); t.after(() => rm(root, { recursive: true, force: true }));
  const home = path.join(root, 'home'), outside = path.join(root, 'outside');
  await mkdir(path.join(home, 'main'), { recursive: true }); await mkdir(outside);
  await writeFile(path.join(outside, 'games_mp.log'), 'P_P;1;0;Alpha\n');
  await symlink(outside, path.join(home, 'main', 'logs'), 'junction');
  await writeFile(path.join(outside, 'other.log'), ''); // its own source, so the folder case keeps one link
  await link(path.join(outside, 'other.log'), path.join(home, 'main', 'games_mp.log'));
  for (const value of ['logs/games_mp.log', 'games_mp.log']) {
    await assert.rejects(readPromodStats({ id: 'a', homePath: home, fsGame: '' }, [{ name: 'g_log', value }]), { code: 'UNSAFE_FILE' }, value);
  }
});

test('a tail that starts right after a newline keeps its first line', async t => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'promod-')); t.after(() => rm(home, { recursive: true, force: true }));
  await mkdir(path.join(home, 'main'));
  await writeFile(path.join(home, 'main', 'games_mp.log'), 'old\nP_P;1;0;Alpha\n');
  const read = tailBytes => readPromodStats({ id: 'a', homePath: home, fsGame: '' }, [{ name: 'g_log', value: 'games_mp.log' }], { tailBytes });
  assert.equal((await read(14)).players[0].plants, 1);
  assert.deepEqual((await read(13)).players, []);
  await writeFile(path.join(home, 'main', 'games_mp.log'), 'old\nP_P;1;0;Alpha'); // no newline inside the tail
  assert.deepEqual((await read(12)).players, []);
});

test('a log folder swapped from a link to a real folder while reading is refused', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'promod-')); t.after(() => rm(root, { recursive: true, force: true }));
  const home = path.join(root, 'home'), outside = path.join(root, 'outside'), logs = path.join(home, 'main', 'logs');
  await mkdir(path.join(home, 'main'), { recursive: true }); await mkdir(outside);
  await writeFile(path.join(outside, 'games_mp.log'), 'P_P;1;0;Alpha\n');
  await symlink(outside, logs, 'junction');
  const realpath = fs.realpath;
  let swapped = false;
  t.mock.method(fs, 'realpath', async target => {
    if (!swapped) { swapped = true; await rm(logs, { recursive: true }); await mkdir(logs); await writeFile(path.join(logs, 'games_mp.log'), ''); }
    return realpath(target);
  });
  await assert.rejects(readPromodStats({ id: 'a', homePath: home, fsGame: '' }, [{ name: 'g_log', value: 'logs/games_mp.log' }]), { code: 'UNSAFE_FILE' });
});
