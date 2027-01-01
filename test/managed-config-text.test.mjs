import test from 'node:test';
import assert from 'node:assert/strict';
import { validateManagedConfigText } from '../lib/instance-config-validator.mjs';
import { containerCoreArguments } from '../lib/remote-container-runtime.mjs';

test('managed profile accepts generated assignments, quoted delimiters and comments', () => {
  const config = '// initial\r\nset sv_hostname "Name; // not comment";set net_port "28960"\nseta sv_maxclients 18\nsets net_ip "127.0.0.1" // local\nset dedicated 2';
  assert.equal(validateManagedConfigText(config, { port: 28960 }).assignments, 5);
});

test('malformed or indirect syntax and critical aliases fail closed without leaking values', () => {
  for (const config of ['set net_ip6 ::', 'set fs_game mods/x', 'set net_port 028960', 'set x "a" trailing', 'set x "a\nb"', 'set x "a";exec hidden.cfg', 'set x "a";wait;quit', 'set x "a"/*comment*/', 'sv_hostname "direct"']) {
    assert.throws(() => validateManagedConfigText(config, { port: 28960 }), { code: 'INSTANCE_CONFIG_INVALID' });
  }
});

test('sv_password is refused: CoD4x only knows g_password, so the server would be open', () => {
  for (const line of ['set sv_password "s3cret"', 'seta SV_PASSWORD s3cret', 'sets sv_password "s3cret"']) {
    assert.throws(() => validateManagedConfigText(line, { port: 28960 }), error => error.code === 'CONFIG_USE_G_PASSWORD' && !error.message.includes('s3cret'));
  }
  for (const line of ['set sv_password ""', 'set g_password "s3cret"']) assert.equal(validateManagedConfigText(line, { port: 28960 }).assignments, 1);
});

test('sv_maxclients is reported for the start arguments: last line wins, unusable values are not', () => {
  const max = config => validateManagedConfigText(config, { port: 28960 }).maxClients;
  assert.equal(max('set sv_maxclients "12"\nset sv_maxclients 40'), 40);
  for (const config of ['set sv_hostname "x"', 'set sv_maxclients "65"', 'set sv_maxclients "0"', 'set sv_maxclients "1.5"', '// set sv_maxclients 8\nset sv_pure 1']) assert.equal(max(config), null, config);
});

test('the container core gets sv_maxclients before server.cfg', () => {
  const args = containerCoreArguments(28960, null, 24);
  assert.deepEqual(args.slice(args.indexOf('sv_maxclients') - 1, args.indexOf('sv_maxclients') + 2), ['+set', 'sv_maxclients', '24']);
  assert.ok(args.indexOf('sv_maxclients') < args.indexOf('server.cfg'));
  assert.ok(!containerCoreArguments(28960, null, null).includes('sv_maxclients'));
});
