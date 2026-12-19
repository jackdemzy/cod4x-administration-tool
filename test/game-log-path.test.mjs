import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { gameLogPath } from '../lib/b3-config.mjs';

test('the game log is read from the fs_game folder when the instance has one', () => {
  assert.equal(gameLogPath({ homePath: '/h' }, 'logs/games_mp.log'), path.join('/h', 'main', 'logs', 'games_mp.log'));
  assert.equal(gameLogPath({ homePath: '/h', fsGame: 'mods/mp_bots' }, 'logs/games_mp.log'), path.join('/h', 'mods', 'mp_bots', 'logs', 'games_mp.log'));
});
