import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../cod4x-control-improved.jsx', import.meta.url), 'utf8');
const start = src.indexOf('function ConfigBuilder');
const body = src.slice(start, src.indexOf('<details', start) + 1);
const rest = src.slice(src.indexOf('<details', start), src.indexOf('</details>', start));

test('server config: basic fields stay outside the advanced section', () => {
  for (const key of ['t.hostname', 't.mode', 't.friendlyfire', 't.vote']) assert.ok(body.includes(key), key);
});

test('server config: expert fields live inside the collapsed advanced section', () => {
  for (const key of ['t.port', 't.maxrate', 't.logfile', 'g_log', 't.cod4xVersion']) assert.ok(rest.includes(key), key);
  assert.ok(!body.includes('t.maxrate') && !body.includes('t.logfile'));
});

test('server config: the join password is written as g_password, the cvar CoD4x knows', () => {
  assert.ok(src.includes('set g_password "'));
  assert.ok(!src.includes('sv_password'));
});

test('server config: friendly fire is written as scr_team_fftype, the dvar the gametype scripts read', () => {
  assert.ok(src.includes('set scr_team_fftype ${cfg.scr_team_fftype}'));
  assert.ok(!src.includes('g_friendlyfire'));
});
