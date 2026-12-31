import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { syncBanlist, syncBanlists, BANLIST_FILE } from '../lib/banlist-file.mjs';

const NOW = Date.parse('2026-12-29T12:00:00Z');
const ban = (over = {}) => ({ id: 'b', key: 'S1', playerId: '2310346614794519525', address: '1.2.3.4', name: 'Al\\ice;"', reason: 'cheat', createdAt: NOW - 1000, expiresAt: null, revokedAt: null, ...over });
const home = () => fs.mkdtemp(path.join(os.tmpdir(), 'cod4x-banlist-'));
const read = async dir => (await fs.readFile(path.join(dir, BANLIST_FILE), 'utf8'));

test('writes a plugin line for a permanent and a timed ban, with sanitized text', async () => {
  const dir = await home();
  const result = await syncBanlist(dir, [ban(), ban({ id: 'c', playerId: '76561198020359233', expiresAt: NOW + 60_000 })], NOW);
  assert.deepEqual(result, { written: 2, unsupported: 0 });
  const [first, second] = (await read(dir)).trim().split('\n');
  assert.equal(first, `\\netadr\\1.2.3.4\\create\\${Math.floor((NOW - 1000) / 1000)}\\exp\\-1\\rsn\\cheat\\nick\\Al ice  \\asteamid\\0\\playerid\\2310346614794519525\\`);
  assert.match(second, new RegExp(`\\\\exp\\\\${Math.floor((NOW + 60_000) / 1000)}\\\\`));
});

test('a revoked or expired ban is removed, foreign lines stay, no rewrite when nothing changes', async () => {
  const dir = await home();
  await fs.writeFile(path.join(dir, BANLIST_FILE), '\\netadr\\9.9.9.9\\create\\1\\exp\\-1\\rsn\\x\\nick\\o\\asteamid\\0\\playerid\\777\\\n');
  await syncBanlist(dir, [ban()], NOW);
  assert.match(await read(dir), /playerid\\777\\/);
  await syncBanlist(dir, [ban({ revokedAt: NOW })], NOW);
  const after = await read(dir);
  assert.doesNotMatch(after, /2310346614794519525/); assert.match(after, /playerid\\777\\/);
  assert.equal(await read(dir), after); // a second run changes nothing
});

test('bans without a playerid are reported, not written (the plugin matches on playerid only)', async () => {
  const dir = await home();
  const result = await syncBanlist(dir, [ban({ playerId: null }), ban({ id: 'ip', key: null, playerId: null, address: '5.6.7.8' })], NOW);
  assert.deepEqual(result, { written: 0, unsupported: 2 });
  await assert.rejects(read(dir), { code: 'ENOENT' }); // nothing to write, so no file
});

const V6 = '2001:0db8:85a3:0000:0000:8a2e:0370:7334';
test('every line fits the 256 byte buffer of the plugin, also with maximal reason, UTF-8 name and IPv6', async () => {
  for (const address of [V6, '::1', '255.255.255.255', null]) {
    for (const name of ['N'.repeat(32), 'ü'.repeat(32), '😀'.repeat(32)]) {
      const dir = await home();
      assert.equal((await syncBanlist(dir, [ban({ reason: 'r'.repeat(126), name, address, expiresAt: NOW + 60_000 })], NOW)).written, 1);
      const raw = await fs.readFile(path.join(dir, BANLIST_FILE)), text = raw.toString('utf8');
      assert.ok(raw.length <= 255, `${raw.length} bytes with newline`);
      assert.match(text, /\\playerid\\2310346614794519525\\\n$/);
      assert.match(text, /\\rsn\\r{40,}\\/); assert.doesNotMatch(text, /\uFFFD/);
    }
  }
});

test('ids the plugin rewrote as [U:universe:account] (sv_usesteam64id 0) are recognized', async () => {
  const dir = await home(), file = path.join(dir, BANLIST_FILE), id = '2310346613136031821'; // [U:32:77]
  await fs.writeFile(file, '\\playerid\\[U:32:77]\\exp\\-1\\create\\1\\\n\\playerid\\[U:32:78]\\exp\\-1\\create\\1\\\n');
  await syncBanlist(dir, [ban({ playerId: id })], NOW);
  assert.equal((await read(dir)).match(/U:32:77|2310346613136031821/g).length, 1); // replaced, not doubled
  await fs.writeFile(file, '\\playerid\\[U:32:77]\\exp\\-1\\create\\1\\\n\\playerid\\[U:32:78]\\exp\\-1\\create\\1\\\n');
  await syncBanlist(dir, [ban({ playerId: id, revokedAt: NOW })], NOW);
  assert.equal(await read(dir), '\\playerid\\[U:32:78]\\exp\\-1\\create\\1\\\n');
});

test('an id the server would reject counts as unsupported; two bans of one player give one line, the longer one', async () => {
  const dir = await home();
  assert.deepEqual(await syncBanlist(dir, [ban({ playerId: '77' })], NOW), { written: 0, unsupported: 1 });
  assert.deepEqual(await syncBanlist(dir, [ban({ expiresAt: NOW + 60_000 }), ban({ id: 'c' })], NOW), { written: 1, unsupported: 0 });
  const text = await read(dir);
  assert.equal(text.trim().split('\n').length, 1); assert.match(text, /\\exp\\-1\\/);
});

test('a newer ban made on the server survives an ended CONTROL ban, and its bytes stay as they are', async () => {
  const dir = await home(), file = path.join(dir, BANLIST_FILE);
  const own = Buffer.from(`\\playerid\\2310346614794519525\\nick\\M\xfcller\\exp\\-1\\create\\${NOW / 1000 + 10}\\\n`, 'latin1');
  await fs.writeFile(file, own);
  await syncBanlist(dir, [ban({ revokedAt: NOW }), ban({ id: 'n', playerId: '76561198020359233' })], NOW + 60_000);
  assert.ok((await fs.readFile(file)).subarray(0, own.length).equals(own));
});

test('a server ban that outlasts the running CONTROL ban stays, until CONTROL unbans the player', async () => {
  const dir = await home(), file = path.join(dir, BANLIST_FILE), id = '2310346614794519525';
  const timed = ban({ createdAt: NOW, expiresAt: NOW + 600_000 }), server = (exp, create = NOW / 1000 + 60) => `\\playerid\\${id}\\exp\\${exp}\\create\\${create}\\\n`;
  const sync = async (bans, now = NOW + 120_000) => { await syncBanlist(dir, bans, now); return read(dir); };

  await fs.writeFile(file, server(-1)); // permban on the server replaced the line of CONTROL
  assert.equal(await sync([timed]), server(-1));
  assert.equal(await sync([timed], NOW + 700_000), server(-1)); // CONTROL's ban has expired, the permban has not
  assert.equal((await sync([{ ...timed, revokedAt: NOW + 120_000 }])).trim(), ''); // unban in CONTROL lifts both

  await fs.writeFile(file, server(NOW / 1000 + 300));
  assert.match(await sync([timed]), new RegExp(`^\\\\netadr.*\\\\exp\\\\${NOW / 1000 + 600}\\\\.*\\n$`)); // ends earlier: CONTROL's longer ban wins
  await fs.writeFile(file, server(-1, NOW / 1000)); // set in the same second as CONTROL's ban
  assert.equal(await sync([timed]), server(-1, NOW / 1000));
});

test('shortening a ban in CONTROL (unban, new ban) and expiry remove the old CONTROL line', async () => {
  const dir = await home(), old = ban({ createdAt: NOW }), short = ban({ id: 'c', createdAt: NOW + 5000, expiresAt: NOW + 60_000 });
  await syncBanlist(dir, [old], NOW);
  await syncBanlist(dir, [{ ...old, revokedAt: NOW + 4000 }, short], NOW + 5000);
  const text = await read(dir);
  assert.equal(text.trim().split('\n').length, 1); assert.match(text, new RegExp(`\\\\exp\\\\${NOW / 1000 + 60}\\\\`));
  await syncBanlist(dir, [{ ...old, revokedAt: NOW + 4000 }, short], NOW + 61_000);
  assert.equal((await read(dir)).trim(), '');
});

test('one unusable server does not keep the bans from the others', async () => {
  const dir = await home();
  assert.deepEqual(await syncBanlists([path.join(dir, 'missing'), dir], [ban({})], NOW), { instances: 1, written: 1, unsupported: 0, failed: 1 });
  assert.match(await read(dir), /playerid/);
});
