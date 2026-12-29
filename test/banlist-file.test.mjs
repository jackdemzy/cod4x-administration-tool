import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { syncBanlist, BANLIST_FILE } from '../lib/banlist-file.mjs';

const NOW = Date.parse('2026-12-29T12:00:00Z');
const ban = (over = {}) => ({ id: 'b', key: 'S1', playerId: '2310346614794519525', address: '1.2.3.4', name: 'Al\\ice;"', reason: 'cheat', createdAt: NOW - 1000, expiresAt: null, revokedAt: null, ...over });
const home = () => fs.mkdtemp(path.join(os.tmpdir(), 'cod4x-banlist-'));
const read = async dir => (await fs.readFile(path.join(dir, BANLIST_FILE), 'utf8'));

test('writes a plugin line for a permanent and a timed ban, with sanitized text', async () => {
  const dir = await home();
  const result = await syncBanlist(dir, [ban(), ban({ id: 'c', playerId: '99', expiresAt: NOW + 60_000 })], NOW);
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
  const before = (await fs.stat(path.join(dir, BANLIST_FILE))).mtimeMs;
  await syncBanlist(dir, [ban({ revokedAt: NOW })], NOW);
  assert.equal((await fs.stat(path.join(dir, BANLIST_FILE))).mtimeMs, before);
});

test('bans without a playerid are reported, not written (the plugin matches on playerid only)', async () => {
  const dir = await home();
  const result = await syncBanlist(dir, [ban({ playerId: null }), ban({ id: 'ip', key: null, playerId: null, address: '5.6.7.8' })], NOW);
  assert.deepEqual(result, { written: 0, unsupported: 2 });
  await assert.rejects(read(dir), { code: 'ENOENT' }); // nothing to write, so no file
});
