import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { gameLogPath, isPromodMod, modGameLog } from '../lib/b3-config.mjs';

test('the game log is read from the fs_game folder when the instance has one', () => {
  assert.equal(gameLogPath({ homePath: '/h' }, 'logs/games_mp.log'), path.join('/h', 'main', 'logs', 'games_mp.log'));
  assert.equal(gameLogPath({ homePath: '/h', fsGame: 'mods/mp_bots' }, 'logs/games_mp.log'), path.join('/h', 'mods', 'mp_bots', 'logs', 'games_mp.log'));
});

test('a Promod mod always logs to games_mp.log, which its rulesets set from the second map on', () => {
  for (const fsGame of ['mods/fps_promod_276', 'mods/pml220', 'mods/Promod_custom']) assert.equal(modGameLog({ fsGame }, 'logs/games_mp.log'), 'games_mp.log', fsGame);
  for (const fsGame of ['', undefined, 'mods/mp_bots']) assert.equal(modGameLog({ fsGame }, 'logs/games_mp.log'), 'logs/games_mp.log', String(fsGame));
  assert.equal(modGameLog({ fsGame: 'mods/pml220' }, undefined), undefined); // not configured stays not configured
  assert.equal(isPromodMod({ fsGame: 'mods/pml220' }), true);
  assert.equal(isPromodMod({}), false);
});
