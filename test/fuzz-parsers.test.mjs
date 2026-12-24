// Block 24 phase C: fuzz the parsers and validators that read text from players, game
// servers, hand-edited files and the vault. Seeds come from the existing tests.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fc, hostileText, fuzzProperty } from './support/fuzz.js';
import { parseStatus } from '../lib/rcon-status.mjs';
import { normalizeRconCommand, parsePacket, parseInfoResponse, parseStatusResponse, buildKickPacket, buildSayPacket } from '../lib/rcon-protocol.mjs';
import { parseConfigAssignments, writeConfigAssignments } from '../lib/config-engine.mjs';
import { validateManagedConfigText } from '../lib/instance-config-validator.mjs';
import { validateB3PluginIni, validateB3PluginXml, validateB3PluginCode, checkB3PluginText, MAX_B3_PLUGIN_TEXT_BYTES } from '../lib/b3-plugin-validate.mjs';
import { openVault, openVaultSession } from '../lib/credential-vault-codec.mjs';
import { assertSafeChildPath } from '../lib/archive-install.mjs';
import { currentRunSection } from '../lib/b3-runtime.mjs';

const fixture = name => fs.readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'latin1');
const hasCode = (...codes) => error => codes.includes(error?.code);

const STATUS_SEEDS = [
  fixture('cod4x-status-bots.txt'),
  fixture('cod4x-status-b3hide.txt'),
  'map     : mp_crash\n\nnum score ping playerid steamid name lastmsg address qport rate\n--- ----- ---- -----\n'
    + '  3    12   48 1234567890          7654321           ^1Big ^7Bad Wolf 42^7                       0 203.0.113.7:28960                                     1234 25000\n',
  'Server is not running.\n',
];
const CONFIG_SEEDS = [
  '// initial\r\nset sv_hostname "Name; // not comment";set net_port "28960"\nseta sv_maxclients 18\nsets net_ip "127.0.0.1" // local\nset dedicated 2',
  'set g_log "logs/games_mp.log"\nset logfile "2"',
  'set sv_hostname "x"',
  'set x "a";exec hidden.cfg',
];
const INSTANCE = { port: 28960, network: { scope: 'LOOPBACK' } };

test('fuzz parseStatus: never throws, players have numeric slots', async () => {
  for (const format of ['core', 'b3hide']) {
    await fuzzProperty(`parseStatus ${format}`, [hostileText(STATUS_SEEDS, { maxLength: 4096 })], text => {
      const result = parseStatus(text, { format });
      assert.deepEqual(Object.keys(result).sort(), format === 'b3hide' ? ['format', 'header', 'limits', 'map', 'players'] : ['format', 'header', 'map', 'players']);
      assert.equal(typeof result.header, 'boolean');
      assert.ok(result.map === null || /^\S+$/.test(result.map));
      assert.ok(Array.isArray(result.players));
      for (const player of result.players) assert.ok(Number.isInteger(player.slot), `slot ${player.slot}`);
    });
  }
});

test('fuzz normalizeRconCommand: only allowlisted commands come out', async () => {
  const allowed = /^(status|serverinfo|systeminfo|map_rotate|plugins|pluginInfo [A-Za-z0-9_]{1,40}|map [a-z0-9_]{1,64})$/;
  await fuzzProperty('normalizeRconCommand', [hostileText(['status', 'map mp_crash', 'pluginInfo simplebanlist', 'rcon_password x', 'map mp_crash; quit'])], text => {
    assert.match(normalizeRconCommand(text), allowed);
  }, { allowed: hasCode('RCON_COMMAND_BLOCKED') });
});

test('fuzz kick and say packets: nothing after the command can start a second command', async () => {
  const password = Buffer.from('Fuzzpassword1');
  await fuzzProperty('buildKickPacket', [fc.integer({ min: -2, max: 70 }), hostileText(['cheating', 'bye "x"; quit', ''])], (slot, reason) => {
    const tail = buildKickPacket(password, slot, reason).subarray(4 + 'rcon '.length + password.length).toString('latin1');
    assert.match(tail, /^ clientkick (\d|[1-5]\d|6[0-3])( [\x20-\x7e]+)?$/);
    assert.doesNotMatch(tail, /[";%/\\]/);
  }, { allowed: hasCode('RCON_KICK_INVALID') });
  await fuzzProperty('buildSayPacket', [hostileText(['hello all', 'gg; quit', 'x\ny'])], text => {
    const tail = buildSayPacket(password, text).subarray(4 + 'rcon '.length + password.length).toString('latin1');
    assert.match(tail, /^ say [\x20-\x7e]{1,150}$/);
    assert.doesNotMatch(tail, /[";%/\\]/);
  }, { allowed: hasCode('RCON_SAY_INVALID') });
});

test('fuzz server answers: parsePacket, getinfo and getstatus never throw', async () => {
  const oob = text => Buffer.concat([Buffer.from([0xff, 0xff, 0xff, 0xff]), Buffer.from(text, 'latin1')]);
  const seeds = ['infoResponse\n\\challenge\\abc12345\\hostname\\Test\\mapname\\mp_crash', 'statusResponse\n\\sv_hostname\\^1Test\\mapname\\mp_crash\\sv_maxclients\\18\n5 48 "^2Player"\n0 0 "bot0"\n', 'print\nBad rcon'];
  const packets = fc.oneof(hostileText(seeds).map(oob), fc.uint8Array({ maxLength: 1500 }).map(bytes => Buffer.from(bytes)));
  await fuzzProperty('server packets', [packets], message => {
    const packet = parsePacket(message);
    if (packet === null) return;
    assert.equal(typeof packet.type, 'string');
    assert.equal(typeof packet.body, 'string');
    const info = parseInfoResponse(packet.body);
    assert.equal(Object.getPrototypeOf(info), Object.prototype);
    const status = parseStatusResponse(packet.body);
    for (const player of status.players) assert.ok(Number.isInteger(player.score) && Number.isInteger(player.ping), JSON.stringify(player));
    assert.ok(status.maxClients === null || Number.isFinite(status.maxClients));
    for (const key of ['hostname', 'mapname', 'gametype']) assert.ok(status[key] === null || typeof status[key] === 'string', key);
  });
});

test('fuzz config engine: parsed settings survive a write and a second parse', async () => {
  const MAX_CONFIG_BYTES = 256 * 1024;
  const MAX_COMMAND_BYTES = 4096;
  const boundary = [`set x ${'a'.repeat(4090)}`, `set x ${'a'.repeat(4088)}`, `set x "${'a'.repeat(4086)}"`];
  await fuzzProperty('parseConfigAssignments', [fc.oneof(hostileText(CONFIG_SEEDS, { hugeLength: 300_000 }), hostileText(boundary, { hugeLength: 0 }))], text => {
    let entries;
    try { entries = parseConfigAssignments(text); } catch (error) { if (error.code === 'CONFIG_PARSE_INVALID') return; throw error; }
    // The writer quotes every value, so a file or a command near its size limit can grow
    // past it; the writer must then refuse (fail closed) instead of writing something else.
    const lines = entries.map(entry => `${entry.command} ${entry.name} "${entry.value}"`);
    const written = lines.join('\n') + '\n';
    if (Buffer.byteLength(written, 'utf8') > MAX_CONFIG_BYTES || lines.some(line => Buffer.byteLength(line, 'utf8') > MAX_COMMAND_BYTES)) {
      assert.throws(() => writeConfigAssignments(entries), { code: 'CONFIG_PARSE_INVALID' });
      return;
    }
    assert.equal(writeConfigAssignments(entries), written);
    assert.deepEqual(parseConfigAssignments(written), entries);
  });
  // Boundary cases (Codex review): a 4096-byte unquoted command parses, but quoting makes
  // it 4098 bytes, so the writer refuses; 2 bytes shorter round-trips.
  assert.equal(parseConfigAssignments(boundary[0])[0].value.length, 4090);
  assert.throws(() => writeConfigAssignments(parseConfigAssignments(boundary[0])), { code: 'CONFIG_PARSE_INVALID' });
  const shorter = parseConfigAssignments(boundary[1]);
  assert.deepEqual(parseConfigAssignments(writeConfigAssignments(shorter)), shorter);
});

test('fuzz managed config text: only INSTANCE_CONFIG_INVALID, never a protected setting', async () => {
  await fuzzProperty('validateManagedConfigText', [hostileText(CONFIG_SEEDS)], text => {
    const { assignments } = validateManagedConfigText(text, INSTANCE);
    assert.ok(Number.isInteger(assignments) && assignments > 0);
  }, { allowed: hasCode('INSTANCE_CONFIG_INVALID') });
});

test('fuzz B3 plugin ini and xml: never throw, answer ok or a line', async () => {
  const ini = [fixture('b3-plugin_admin.ini'), '[settings]\nkey: value\n  continued\n', 'rem x\n[a]\nb=c'];
  const xml = ['<configuration plugin="x">\n  <settings name="s">\n    <set name="a">1</set>\n  </settings>\n</configuration>\n', '<?xml version="1.0"?><!-- c --><configuration><![CDATA[x]]></configuration>', '<configuration>\n<a></b>\n</configuration>'];
  const shape = result => {
    assert.equal(typeof result.ok, 'boolean');
    if (!result.ok) assert.ok(Number.isInteger(result.line) && result.line >= 1, `line ${result.line}`);
  };
  await fuzzProperty('validateB3PluginIni', [hostileText(ini, { maxLength: 4096 })], text => shape(validateB3PluginIni(text)));
  await fuzzProperty('validateB3PluginXml', [hostileText(xml, { maxLength: 4096 })], text => shape(validateB3PluginXml(text)));
});

test('fuzz B3 plugin code and text gate: only the named errors, always an error over the limit', async () => {
  const code = ['class MyplugPlugin(b3.plugin.Plugin):\n    pass\n', 'import b3\nclass MyplugPlugin:\n', 'class MyplugPluginX: pass'];
  await fuzzProperty('validateB3PluginCode', [hostileText(code)], text => {
    validateB3PluginCode('myplug', text); // may only throw the named error
  }, { allowed: hasCode('B3_PLUGIN_CODE_INVALID') });
  await fuzzProperty('checkB3PluginText', [hostileText(code), fc.boolean()], (text, asBytes) => {
    checkB3PluginText(asBytes ? Buffer.from(text, 'utf8') : text); // may only throw the named error
  }, { allowed: hasCode('B3_PLUGIN_CONFIG_INVALID') });
  const over = 'a'.repeat(MAX_B3_PLUGIN_TEXT_BYTES + 1);
  assert.throws(() => checkB3PluginText(over), { code: 'B3_PLUGIN_CONFIG_INVALID' });
  assert.throws(() => checkB3PluginText(Buffer.from(over)), { code: 'B3_PLUGIN_CONFIG_INVALID' });
  assert.throws(() => validateB3PluginCode('myplug', `class MyplugPlugin:\n${over}`), { code: 'B3_PLUGIN_CODE_INVALID' });
});

test('fuzz archive paths: a path is either rejected or stays inside the root', async () => {
  const root = path.join(os.tmpdir(), 'cod4x-fuzz-root');
  const seeds = ['main/mod.ff', '../escape', '..\\escape', '/etc/passwd', 'C:\\Windows', 'a/../../b', 'a/./b', '\\\\server\\share', ''];
  await fuzzProperty('assertSafeChildPath', [hostileText(seeds, { maxLength: 512, hugeLength: 0 })], child => {
    const resolved = assertSafeChildPath(root, child);
    // Independent of the implementation's own startsWith check.
    const relative = path.relative(root, resolved);
    assert.ok(relative === '' || (!path.isAbsolute(relative) && relative.split(path.sep)[0] !== '..'), `${child} -> ${resolved}`);
  }, { allowed: error => error instanceof Error && error.message === 'Unsafe path rejected' && error.code === undefined });
});

test('fuzz B3 log run section: starts at the last start line, or is the whole log', async () => {
  const start = '100101 00:00:01\tBOT\tStarting Cod4xParser v1.2.3 for server';
  const seeds = [`${start}\nline\n`, `old\n${start}\nrun 1\n${start} 2\nrun 2\n`, 'no start line\n', ''];
  const START_LINE = /^.*Starting \w+Parser v[\w.]+ for server.*$/gm;
  await fuzzProperty('currentRunSection', [hostileText(seeds)], log => {
    const section = currentRunSection(log);
    const starts = [...log.matchAll(START_LINE)];
    if (!starts.length) { assert.equal(section, log); return; }
    assert.equal(section, log.slice(starts.at(-1).index));
    assert.equal([...section.matchAll(START_LINE)].length, 1);
  });
});

test('fuzz credential vault: a changed envelope never opens, sealed data always does', async () => {
  // A fixed envelope (sealed once with this test-only passphrase) keeps runs repeatable with FUZZ_SEED.
  const passphrase = 'Disposable fuzz passphrase only!';
  const envelope = JSON.parse(fixture('fuzz-vault-envelope.json'));
  const session = await openVaultSession(envelope, passphrase);
  try {
    const fields = Object.keys(envelope);
    const flip = (text, at) => {
      if (!text.length) return 'A';
      const i = at % text.length;
      const next = text[i] === 'A' ? 'B' : 'A';
      return text.slice(0, i) + next + text.slice(i + 1);
    };
    const mutated = fc.oneof(
      fc.tuple(fc.constantFrom(...fields), fc.nat()).map(([key, at]) => ({ ...envelope, [key]: typeof envelope[key] === 'string' ? flip(envelope[key], at) : envelope[key] + 1 })),
      fc.tuple(fc.constantFrom(...fields), hostileText(['AAAA', envelope.tag, '1'])).map(([key, value]) => ({ ...envelope, [key]: value })),
      fc.constantFrom(...fields).map(key => { const copy = { ...envelope }; delete copy[key]; return copy; }),
      fc.string().map(key => ({ ...envelope, [key || 'extra']: 'x' })),
    ).filter(candidate => JSON.stringify(candidate) !== JSON.stringify(envelope));
    await fuzzProperty('vault session open', [mutated], candidate => {
      session.open(candidate);
      assert.fail('a changed envelope opened');
    }, { allowed: hasCode('VAULT_INVALID', 'VAULT_UNLOCK_FAILED') });
    await fuzzProperty('vault round trip', [fc.uint8Array({ minLength: 1, maxLength: 4096 })], bytes => {
      assert.deepEqual(session.open(session.seal(Buffer.from(bytes))), Buffer.from(bytes));
    });
    // The full open with key derivation is slow (scrypt), so only a few changed salts.
    await fuzzProperty('openVault with changed salt', [fc.nat()], async at => {
      await openVault({ ...envelope, salt: flip(envelope.salt, at) }, passphrase);
      assert.fail('a changed salt opened');
    }, { numRuns: 3, timeLimitMs: 30_000, allowed: hasCode('VAULT_INVALID', 'VAULT_UNLOCK_FAILED') });
  } finally {
    session.destroy();
  }
});
