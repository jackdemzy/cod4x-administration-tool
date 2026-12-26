import test from 'node:test';
import assert from 'node:assert/strict';
import { PlayerTracker, playerKey } from '../lib/player-tracker.mjs';

function setup({ players, running = true, online } = {}) {
  const sightings = [], kicks = [], audits = [];
  let ban = null;
  const store = { recordSighting: s => sightings.push(s), activeBanFor: ({ key }) => (ban && ban.key === key ? ban : null), flush: async () => {} };
  const rcon = {
    online: online ?? (async id => ({ players: players[id] ?? [] })),
    kick: async (id, target, actor) => { kicks.push({ id, target, actor }); },
  };
  const tracker = new PlayerTracker({ store, rcon, listInstances: () => Object.keys(players ?? {}).map(id => ({ id })), isRunning: async () => running,
    audit: (level, event, details) => audits.push({ level, event, details }) });
  return { tracker, sightings, kicks, audits, setBan: value => { ban = value; } };
}
const human = (extra = {}) => ({ slot: 1, name: 'Alpha', playerid: '5', steamid: 'S1', address: '1.2.3.4:28960', bot: false, ping: 40, ...extra });

test('playerKey prefers steamid, falls back to playerid, rejects 0', () => {
  assert.equal(playerKey(human()), 'S1');
  assert.equal(playerKey(human({ steamid: '' })), '5');
  assert.equal(playerKey(human({ steamid: '0', playerid: '0' })), null);
});

test('records humans, skips bots, playerid 0 and CNCT/ZMBI rows', async () => {
  const t = setup({ players: { a: [human(), human({ slot: 2, bot: true, address: 'bot', steamid: '', playerid: '0' }), human({ slot: 3, steamid: 'S3', ping: 'CNCT' }), human({ slot: 4, steamid: 'S4', ping: 'ZMBI' })] } });
  await t.tracker.pollOnce();
  assert.deepEqual(t.sightings.map(s => s.key), ['S1']);
  assert.equal(t.sightings[0].instanceId, 'a');
});

test('kicks an actively banned player with the ban reason and audits ids only', async () => {
  const t = setup({ players: { a: [human()], b: [human({ slot: 9 })] } });
  t.setBan({ id: 'ban1', key: 'S1', reason: 'cheating', actor: 'admin' });
  await t.tracker.pollOnce();
  assert.equal(t.kicks.length, 2); // online on two instances: kicked on both
  assert.deepEqual(t.kicks[0].target, { slot: 1, playerid: '5', name: 'Alpha', reason: 'cheating' });
  const audit = t.audits.find(a => a.event === 'players.ban_enforced');
  assert.deepEqual(Object.keys(audit.details).sort(), ['banId', 'instanceId', 'ok']);
});

test('a failing instance does not stop the others, stopped instances are not polled', async () => {
  let calls = [];
  const t = setup({ players: { a: [], b: [human()] }, online: async id => { calls.push(id); if (id === 'a') throw new Error('RCON_TIMEOUT'); return { players: [human()] }; } });
  await t.tracker.pollOnce();
  assert.deepEqual(calls, ['a', 'b']);
  assert.equal(t.sightings.length, 1);
  const stopped = setup({ players: { a: [human()] }, running: false });
  await stopped.tracker.pollOnce();
  assert.equal(stopped.sightings.length, 0);
});

test('no overlapping polls', async () => {
  const t = setup({ players: { a: [human()] } });
  const first = t.tracker.pollOnce(), second = t.tracker.pollOnce();
  assert.equal(first, second);
  await first;
});

test('enforceNow kicks a player of the given key on every instance without recording', async () => {
  const t = setup({ players: { a: [human()] } });
  t.setBan({ id: 'ban1', key: 'S1', reason: 'r', actor: 'admin' });
  await t.tracker.enforceNow();
  assert.equal(t.kicks.length, 1);
  assert.equal(t.sightings.length, 0);
});
