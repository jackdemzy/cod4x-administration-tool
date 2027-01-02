import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PlayerStore, LIMITS } from '../lib/player-store.mjs';

async function fixture() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cod4x-players-'));
  let time = Date.parse('2026-12-26T12:00:00Z');
  const store = new PlayerStore({ file: path.join(dir, 'players.json'), now: () => time });
  return { dir, store, file: path.join(dir, 'players.json'), advance: ms => { time += ms; } };
}

test('sighting merges names, ips, instances and counts sessions', async () => {
  const { store, advance } = await fixture(); await store.load();
  store.recordSighting({ key: 'S1', name: 'Alpha', address: '1.2.3.4:28960', instanceId: 'a' });
  advance(5_000); store.recordSighting({ key: 'S1', name: 'Alpha', address: '1.2.3.4:28961', instanceId: 'a' });
  advance(120_000); store.recordSighting({ key: 'S1', name: 'Beta', address: '5.6.7.8:1', instanceId: 'b' });
  const player = store.get('S1');
  assert.deepEqual(player.names, ['Alpha', 'Beta']);
  assert.deepEqual(player.addresses, ['1.2.3.4', '5.6.7.8']);
  assert.deepEqual(player.instances, ['a', 'b']);
  assert.equal(player.sessions, 2); // the 5 s poll is the same session, the 120 s gap a new one
});

test('caps names, addresses and players', async () => {
  const { store } = await fixture(); await store.load();
  for (let i = 0; i < LIMITS.perPlayer + 5; i++) store.recordSighting({ key: 'S1', name: `n${i}`, address: `1.1.1.${i}:1`, instanceId: 'a' });
  assert.equal(store.get('S1').names.length, LIMITS.perPlayer);
  assert.equal(store.get('S1').addresses.length, LIMITS.perPlayer);
  assert.equal(store.get('S1').names.at(-1), `n${LIMITS.perPlayer + 4}`); // newest kept
});

test('find searches name, key and address, newest first, with paging', async () => {
  const { store, advance } = await fixture(); await store.load();
  store.recordSighting({ key: 'S1', name: 'Alpha', address: '1.2.3.4:1', instanceId: 'a' }); advance(1000);
  store.recordSighting({ key: 'S2', name: 'Bravo', address: '9.9.9.9:1', instanceId: 'a' });
  assert.deepEqual(store.find({}).players.map(p => p.key), ['S2', 'S1']);
  assert.equal(store.find({ search: 'alph' }).total, 1);
  assert.equal(store.find({ search: '9.9.9' }).players[0].key, 'S2');
  assert.equal(store.find({ limit: 1, offset: 1 }).players[0].key, 'S1');
});

test('ban lookup by key and by ip without port; expired and revoked are not active', async () => {
  const { store, advance } = await fixture(); await store.load();
  const byKey = store.addBan({ key: 'S1', reason: 'cheat', durationMinutes: null, actor: 'admin' });
  const byIp = store.addBan({ address: '1.2.3.4:5', reason: 'ip', durationMinutes: 10, actor: 'admin' });
  assert.equal(store.activeBanFor({ key: 'S1' }).id, byKey.id);
  assert.equal(store.activeBanFor({ key: 'S9', address: '1.2.3.4:28960' }).id, byIp.id);
  advance(11 * 60_000);
  assert.equal(store.activeBanFor({ key: 'S9', address: '1.2.3.4:28960' }), null);
  store.revokeBan(byKey.id, 'admin');
  assert.equal(store.activeBanFor({ key: 'S1' }), null);
  assert.throws(() => store.revokeBan(byKey.id, 'admin'), { code: 'BAN_NOT_FOUND' });
  assert.throws(() => store.addBan({ reason: 'x' }), { code: 'BAN_TARGET_REQUIRED' });
});

test('flush writes atomically and reloads equal', async () => {
  const { store, file } = await fixture(); await store.load();
  store.recordSighting({ key: 'S1', name: 'Alpha', address: '1.2.3.4:1', instanceId: 'a' });
  store.addBan({ key: 'S1', reason: 'r', durationMinutes: null, actor: 'admin' });
  await store.flush();
  const again = new PlayerStore({ file }); await again.load();
  assert.deepEqual(again.get('S1'), store.get('S1'));
  assert.equal(again.listBans({}).total, 1);
});

test('corrupt file starts empty and keeps a .corrupt copy', async () => {
  const { store, file } = await fixture();
  await fs.writeFile(file, '{not json');
  await store.load();
  assert.equal(store.find({}).total, 0);
  assert.equal(await fs.readFile(`${file}.corrupt`, 'utf8'), '{not json');
});

test('a bare IPv6 address keeps all its groups; ports are cut only where they are one', async () => {
  const { store } = await fixture(); await store.load();
  assert.equal(store.addBan({ address: '2001:db8::1' }).address, '2001:db8::1');
  assert.equal(store.addBan({ address: '[2001:db8::2]:28960' }).address, '2001:db8::2');
  assert.equal(store.addBan({ address: '1.2.3.4:28960' }).address, '1.2.3.4');
  assert.equal(store.activeBanFor({ address: '2001:db8::5' }), null); // no other address in the same prefix
  assert.ok(store.activeBanFor({ address: '2001:db8::1' }));
});

test('old expired and revoked bans stop counting against the limit', async () => {
  const { store, advance } = await fixture(); await store.load();
  for (let i = 0; i < LIMITS.bans; i++) store.revokeBan(store.addBan({ key: `k${i}` }).id);
  assert.throws(() => store.addBan({ key: 'new' }), { code: 'BAN_LIMIT' }); // revoked a moment ago: still kept
  advance(LIMITS.keepInactiveBansMs + 1);
  assert.ok(store.addBan({ key: 'new' }));
  assert.equal(store.listBans().total, 1);
});

test('flush with an interval writes at most once per interval', async () => {
  const { store, file, advance } = await fixture(); await store.load();
  store.recordSighting({ key: 'S1', name: 'A', address: '1.1.1.1:1', instanceId: 'a' });
  await store.flush({ minIntervalMs: 60_000 });
  store.recordSighting({ key: 'S2', name: 'B', address: '1.1.1.2:1', instanceId: 'a' });
  advance(5_000); await store.flush({ minIntervalMs: 60_000 });
  assert.equal(JSON.parse(await fs.readFile(file, 'utf8')).players.length, 1); // throttled
  await store.flush(); // a ban or unban flushes at once
  assert.equal(JSON.parse(await fs.readFile(file, 'utf8')).players.length, 2);
});

test('a ban remembers the playerid of the player it was made for', async () => {
  const { store } = await fixture(); await store.load();
  store.recordSighting({ key: 'S1', name: 'A', address: '1.1.1.1:1', instanceId: 'a', playerId: '2310346614794519525' });
  store.recordSighting({ key: 'S2', name: 'B', address: '1.1.1.2:1', instanceId: 'a', playerId: '0' });
  assert.equal(store.addBan({ key: 'S1' }).playerId, '2310346614794519525');
  assert.equal(store.addBan({ key: 'S2' }).playerId, null); // "0" is no id
});

test('a ban from before the player id was stored gets it once the player is seen again', async () => {
  const { store } = await fixture(); await store.load();
  store.addBan({ key: 'S1', reason: '', durationMinutes: null, actor: 'a' });
  assert.equal(store.allBans()[0].playerId, null);
  store.recordSighting({ key: 'S1', name: 'Alpha', address: '1.2.3.4:1', instanceId: 'a', playerId: '2310346614794519525' });
  assert.equal(store.allBans()[0].playerId, '2310346614794519525');
});

test('a file that cannot be read is never replaced by an empty list', async () => {
  const { store, file } = await fixture();
  await fs.mkdir(file); // reading fails, and it is not "the JSON is broken"
  await assert.rejects(store.load());
  assert.throws(() => store.addBan({ key: 'S1' }), { code: 'PLAYERS_STORE_UNREADABLE' });
  assert.throws(() => store.find(), { code: 'PLAYERS_STORE_UNREADABLE' });
  await store.flush();
  assert.ok((await fs.stat(file)).isDirectory());
});

test('broken JSON is kept as a copy and reported', async () => {
  const { store, file } = await fixture();
  await fs.writeFile(file, '{broken');
  assert.deepEqual(await store.load(), { corrupt: true });
  assert.equal(await fs.readFile(`${file}.corrupt`, 'utf8'), '{broken');
});
