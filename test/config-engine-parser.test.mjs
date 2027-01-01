import test from 'node:test';
import assert from 'node:assert/strict';
import { parseConfigAssignments, writeConfigAssignments, diffConfigAssignments, validateConfigModel, CONFIG_SCHEMA, CONFIG_SECTIONS } from '../lib/config-engine.mjs';

test('config parser preserves quoted delimiters and comments, with deterministic writer roundtrip', () => {
  const input = '// header\nset sv_hostname "Name; // remains data"; seta g_log "logs/games_mp.log"\nsets locale "de"';
  const result = parseConfigAssignments(input);
  assert.deepEqual(result.map(entry => [entry.command, entry.name, entry.value]), [['set', 'sv_hostname', 'Name; // remains data'], ['seta', 'g_log', 'logs/games_mp.log'], ['sets', 'locale', 'de']]);
  assert.deepEqual(parseConfigAssignments(writeConfigAssignments(result)), result);
});
test('parser rejects duplicates case-insensitively, scripts, malformed syntax and unsafe bytes without leaking values', () => {
  for (const input of ['set name "one"\nset NAME "two"', 'exec other.cfg', 'set value "unterminated', 'set value "secret" trailing', 'set name "x\\u0000"'.replace('\\u0000', '\u0000'), 'set name "x" /* comment */', 'set name "a\\"b"']) {
    assert.throws(() => parseConfigAssignments(input), error => error.code === 'CONFIG_PARSE_INVALID' && !error.message.includes('secret'));
  }
  assert.throws(() => parseConfigAssignments('x'.repeat(256 * 1024 + 1)), { code: 'CONFIG_PARSE_INVALID' });
});
test('diff identifies added removed and modified fields and redacts credential values', () => {
  const before = parseConfigAssignments('set sv_hostname "Old"\nset rcon_password "do-not-leak"\nset unused "gone"');
  const after = parseConfigAssignments('set sv_hostname "New"\nset rcon_password "also-private"\nset logfile "2"');
  const diff = diffConfigAssignments(before, after);
  assert.deepEqual(diff.map(x => [x.name, x.change]), [['logfile', 'added'], ['rcon_password', 'modified'], ['sv_hostname', 'modified'], ['unused', 'removed']]);
  assert.equal(diff.find(x => x.name === 'rcon_password').before, '[REDACTED]');
  assert.equal(diff.find(x => x.name === 'rcon_password').after, '[REDACTED]');
  assert.ok(!JSON.stringify(diff).includes('private'));
});

test('schema validates engine-backed CVARs and refuses unknown names, invalid values and lifecycle overrides', () => {
  const instance = { port: 49232 };
  assert.equal(validateConfigModel(parseConfigAssignments('set sv_hostname "Test"\nset sv_maxclients "18"\nset net_port "49232"\nset g_log "logs/games_mp.log"'), instance).valid, true);
  for (const input of ['set unknown_setting "1"', 'set sv_maxclients "65"', 'set sv_maxclients "1.5"', 'set net_port "49233"', 'set net_ip "0.0.0.0"', 'set fs_homepath "/foreign"', 'set g_log "../foreign.log"', 'set g_gametype "war; quit"', 'set sv_pure "2"', 'set rcon_password "private"', 'set sv_authtoken "private"']) {
    assert.throws(() => validateConfigModel(parseConfigAssignments(input), instance), error => error.code === 'CONFIG_SCHEMA_INVALID' && !error.message.includes('private'));
  }
  assert.equal(CONFIG_SCHEMA.sv_maxclients.restartRequired, true);
  assert.equal(CONFIG_SCHEMA.net_port.managed, true);
});

test('config sections cover every roadmap Block 6 area and every schema setting belongs to a schema-managed section', () => {
  assert.deepEqual(CONFIG_SECTIONS.map(section => section.label), ['Server Identity', 'Network', 'Gameplay', 'RCON', 'Master Server', 'Maps', 'Mods', 'Plugins', 'Security', 'B3']);
  const schemaSections = new Set(CONFIG_SECTIONS.filter(section => section.managedBy === 'schema').map(section => section.id));
  for (const [name, definition] of Object.entries(CONFIG_SCHEMA)) assert.ok(schemaSections.has(definition.section), `${name} has no schema-managed section`);
  // Credentials stay delegated to the vault, never plain configuration fields.
  for (const id of ['rcon', 'master']) assert.equal(CONFIG_SECTIONS.find(section => section.id === id).managedBy, 'credential-vault');
});

test('Bot Warfare settings are accepted as plain integers only', () => {
  const instance = { port: 28960 };
  validateConfigModel(parseConfigAssignments('set bots_manage_add "3"\nset bots_skill "5"\n'), instance);
  for (const bad of ['set bots_manage_add "x"\n', 'set bots_manage_add "99"\n', 'set bots_main "1"\n'])
    assert.throws(() => validateConfigModel(parseConfigAssignments(bad), instance), { code: 'CONFIG_SCHEMA_INVALID' });
});

test('FastDL settings accept plain http(s) base URLs only', () => {
  const instance = { port: 28960 };
  validateConfigModel(parseConfigAssignments('set sv_wwwDownload "1"\nset sv_wwwBaseURL "https://dl.example.org:8080/cod4/mods"\nset sv_wwwDlDisconnected "0"\nset sv_allowDownload "1"\n'), instance);
  validateConfigModel(parseConfigAssignments('set sv_wwwBaseURL ""\n'), instance);
  for (const bad of ['set sv_wwwBaseURL "ftp://x.org/a"', 'set sv_wwwBaseURL "http://x.org/a/"', 'set sv_wwwBaseURL "http://u:p@x.org"', 'set sv_wwwBaseURL "http://x.org/a?b=1"', 'set sv_wwwBaseURL "http://x.org/a b"', 'set sv_wwwDownload "2"'])
    assert.throws(() => validateConfigModel(parseConfigAssignments(bad), instance), { code: 'CONFIG_SCHEMA_INVALID' });
});

test('promod_mode accepts the documented modes and tag syntax only; scr_motd stays one safe token', () => {
  const check = (name, value) => validateConfigModel([{ command: 'set', name, value }], { port: 28960 });
  for (const mode of ['comp_public', 'comp_public_hc_lan', 'custom_public_lan', 'strat', 'match', 'match_mr10_knife_pb', 'knockout_mr5', 'match_1v1_3:2', 'mr10_match_knife', 'lan_knockout']) {
    assert.doesNotThrow(() => check('promod_mode', mode), mode);
  }
  for (const mode of ['', 'comp', 'strat_hc', 'match_lan_pb', 'match_knife_3:2', 'match_mr10_mr5', 'knockout_match', 'match;quit', 'match_mr100', 'match_mr0', 'match_mr01', 'match_1v1_2v2', 'mr10_lan', '3:2_knife_match', 'x'.repeat(65)]) {
    assert.throws(() => check('promod_mode', mode), { code: 'CONFIG_SCHEMA_INVALID' }, mode);
  }
  assert.doesNotThrow(() => check('scr_motd', "^2Welcome to Rafiki's server: be fair!"));
  assert.doesNotThrow(() => check('scr_motd', ''));
  assert.doesNotThrow(() => check('scr_motd', '#codpromod @ Q & www.codpromod.com'));
  for (const motd of ['say hi; quit', 'back\\slash', 'x'.repeat(121)]) assert.throws(() => check('scr_motd', motd), { code: 'CONFIG_SCHEMA_INVALID' });
});
