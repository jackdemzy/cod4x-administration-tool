import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PlayerStore } from '../lib/player-store.mjs';
import { PlayerService } from '../lib/player-service.mjs';

async function setup() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cod4x-pservice-'));
  const store = new PlayerStore({ file: path.join(dir, 'p.json') }); await store.load();
  store.recordSighting({ key: 'STEAM1234567', name: 'Alpha', address: '1.2.3.4:1', instanceId: 'a' });
  const enforced = [], audits = [];
  const service = new PlayerService({ store, tracker: { enforceNow: async () => { enforced.push(1); } }, audit: (l, e, d) => audits.push({ e, d }) });
  return { service, store, enforced, audits };
}

test('masks key and address without full', async () => {
  const { service } = await setup();
  assert.equal(service.list({}, false).players[0].addresses[0], '1.2.3.x');
  assert.equal(service.list({}, false).players[0].key, '…4567');
  assert.equal(service.list({}, true).players[0].key, 'STEAM1234567');
  
  const id = service.list({}, false).players[0].id;
  assert.equal(service.get(id, false).names[0], 'Alpha');
  assert.ok(!JSON.stringify(service.list({}, false)).includes('STEAM1234567'), 'masked list must not contain the full key');
  assert.throws(() => service.get('nope', true), { code: 'PLAYER_NOT_FOUND' });
});

test('ban validates target, duration and reason; enforces now; audits without reason', async () => {
  const { service, enforced, audits } = await setup();
  await assert.rejects(service.ban({ reason: 'x' }, 'admin'), { code: 'BAN_TARGET_REQUIRED' });
  for (const bad of [{ key: 'a b' }, { key: 'S1', durationMinutes: 0 }, { key: 'S1', durationMinutes: 1.5 }, { key: 'S1', reason: 'a;b' }, { key: 'S1', reason: 'é' }, { address: '<x>' }])
    await assert.rejects(service.ban(bad, 'admin'), { code: 'PLAYER_INVALID' }, JSON.stringify(bad));
  await assert.rejects(service.ban({ playerId: 'unknown' }, 'admin'), { code: 'PLAYER_NOT_FOUND' });
  const result = await service.ban({ playerId: service.list({}, false).players[0].id, reason: 'cheating', durationMinutes: 60 }, 'admin');
  assert.equal(result.enforcement, 'while-control-runs');
  assert.equal(enforced.length, 1);
  assert.deepEqual(audits.at(-1), { e: 'players.ban', d: { banId: result.ban.id, actor: 'admin', permanent: false } });
});

test('revoke twice gives BAN_NOT_FOUND and bans list shows active flag', async () => {
  const { service } = await setup();
  const { ban } = await service.ban({ address: '1.2.3.4', reason: '' }, 'admin');
  assert.equal(service.bans({}, false).bans[0].active, true);
  assert.equal(service.bans({}, false).bans[0].address, '1.2.3.x');
  await service.revoke(ban.id, 'admin');
  assert.equal(service.bans({}, true).bans[0].active, false);
  await assert.rejects(service.revoke(ban.id, 'admin'), { code: 'BAN_NOT_FOUND' });
});

test('the plugin player id is masked like the key without full', async () => {
  const { service, store } = await setup(), id = '2310346614794519525';
  store.recordSighting({ key: 'S2', name: 'Bravo', address: '1.2.3.5:1', instanceId: 'a', playerId: id });
  const answer = await service.ban({ playerId: service.list({ search: 'Bravo' }, false).players[0].id }, 'admin');
  assert.ok(!JSON.stringify([answer, service.list({}, false), service.bans({}, false)]).includes(id));
  assert.equal(service.bans({}, true).bans[0].playerId, id);
});

test('ban file syncs run one after the other with the current list; a failure is reported', async () => {
  const { store } = await setup(), seen = [], audits = []; let running = 0;
  const service = new PlayerService({ store, tracker: { enforceNow: async () => {} }, audit: (l, e) => audits.push(e), banlistSync: async bans => {
    assert.equal(++running, 1); await new Promise(resolve => setTimeout(resolve, 5)); running--;
    seen.push(bans.length); if (bans.length > 1) throw new Error('disk'); return { instances: 1, written: 1, unsupported: 0, failed: 0 };
  } });
  const answers = await Promise.all([service.ban({ key: 'S1' }, 'a'), service.ban({ key: 'S3' }, 'a'), service.syncBanlist()]);
  assert.equal(seen.length, 3); assert.equal(seen.at(-1), 2);
  assert.equal(answers[2].failed, 1); assert.ok(audits.includes('players.banlist_sync_failed'));
});

test('search without full rights cannot probe hidden addresses or keys', async () => {
  const { service } = await setup();
  for (const search of ['1.2.3.4', 'STEAM1234']) {
    assert.equal(service.list({ search }, false).total, 0, search);
    assert.equal(service.list({ search }, true).total, 1, search);
  }
  assert.equal(service.list({ search: 'alph' }, false).total, 1);
});
