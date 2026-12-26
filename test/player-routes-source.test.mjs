import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

// Native players and bans: permissions of the routes and the tracker wiring (source test, no backend start).
const source = await fs.readFile(new URL('../installer-server.mjs', import.meta.url), 'utf8');

test('player and ban routes: reads need diagnostics.read, changes server.manage', () => {
  for (const [method, route, permission] of [['get', '/api/players', 'diagnostics.read'], ['get', '/api/players/:id', 'diagnostics.read'], ['get', '/api/bans', 'diagnostics.read'],
    ['post', '/api/bans', 'server.manage'], ['post', '/api/bans/:id/revoke', 'server.manage']])
    assert.ok(source.includes(`app.${method}("${route}", requirePermission("${permission}")`), `${method} ${route}`);
});

test('full ids and addresses only with config.manage; tracker can be switched off for tests', () => {
  assert.match(source, /const playersFull = req => hasPermission\(req\.auth\.role, "config\.manage"\)/);
  assert.match(source, /COD4X_PLAYER_TRACKER !== "off"/);
});
