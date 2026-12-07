import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { parseWhoamiSid, parseSavedDacl, daclFindings, limitedMask, icaclsGrant, icaclsRemove, shouldRestrict, restrictWindowsDataRoot } from '../lib/windows-data-acl.mjs';

// Native security check 2026-12-07, low finding 5. icacls itself runs only on Windows (native check
// on the PC); here the commands, the DACL check, the decision and the error handling are checked.
const USER = 'S-1-5-21-1004336348-1177238915-682003330-1001';
const DOMAIN_GROUP = 'S-1-5-21-1004336348-1177238915-682003330-2105';
const saved = sddl => `\uFEFFcod4x\r\n${sddl}\r\n`;
const OW = '(A;OICI;0x100000;;;OW)';
const CLEAN = `D:PAI(A;OICI;FA;;;${USER})(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)${OW}`;

test('the user SID is read from whoami, and nothing else is accepted', () => {
  assert.equal(parseWhoamiSid(`"desktop-x\\rafiki","${USER}"\r\n`), USER);
  assert.equal(parseWhoamiSid('"a\\b","S-1-x"'), null);
  assert.equal(parseWhoamiSid(''), null);
});

test('the grant gives user, SYSTEM and Administrators full control, limits the owner and drops inheritance', () => {
  assert.deepEqual(icaclsGrant('C:\\Shared\\cod4x', USER), ['C:\\Shared\\cod4x', '/inheritance:r', '/grant:r', `*${USER}:(OI)(CI)F`, '*S-1-5-18:(OI)(CI)F', '*S-1-5-32-544:(OI)(CI)F', '*S-1-3-4:(OI)(CI)(S)', '/q']);
  assert.throws(() => icaclsGrant('C:\\x', 'Everyone'), { code: 'ACL_USER_SID_INVALID' });
});

test('every other explicit entry is found, also a custom or domain group and a deny entry', () => {
  const aces = parseSavedDacl(saved(`D:PAI(D;OICI;FA;;;${DOMAIN_GROUP})(A;OICI;FA;;;${USER})(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;0x1200a9;;;${DOMAIN_GROUP})(A;;FA;;;WD)S:AI(ML;;NW;;;LW)`));
  const { extra, unknown, ok } = daclFindings(aces, USER);
  assert.equal(ok, false);
  assert.deepEqual(unknown, []);
  assert.deepEqual(extra.map(ace => `${ace.type}:${ace.sid}`), [`D:${DOMAIN_GROUP}`, `A:${DOMAIN_GROUP}`, 'A:S-1-1-0']);
  assert.deepEqual(icaclsRemove('C:\\x', extra), [['C:\\x', '/remove:g', `*${DOMAIN_GROUP}`, '*S-1-1-0', '/q'], ['C:\\x', '/remove:d', `*${DOMAIN_GROUP}`, '/q']]);
  assert.equal(daclFindings(parseSavedDacl(saved(CLEAN)), USER).ok, true);
  assert.equal(daclFindings(parseSavedDacl(saved(`D:PAI(A;OICI;FA;;;${USER})(A;OICI;FA;;;SY)${OW}`)), USER).ok, false, 'Administrators missing');
  assert.deepEqual(daclFindings(parseSavedDacl(saved(`${CLEAN}(A;;FA;;;XX)`)), USER).unknown, ['XX'], 'an unknown alias is not guessed');
  assert.equal(parseSavedDacl('no dacl here'), null);
});

// Codex review of #117 (round 5): a foreign owner keeps implicit READ_CONTROL and WRITE_DAC unless an
// OWNER RIGHTS entry replaces them.
test('the root needs a limited OWNER RIGHTS entry; a broader one is foreign', () => {
  const withoutOwner = `D:PAI(A;OICI;FA;;;${USER})(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)`;
  assert.equal(daclFindings(parseSavedDacl(saved(withoutOwner)), USER).ok, false, 'the owner would keep WRITE_DAC');
  assert.equal(daclFindings(parseSavedDacl(saved(`${withoutOwner}(A;OICI;RC;;;OW)`)), USER).ok, true);
  const broad = daclFindings(parseSavedDacl(saved(`${withoutOwner}(A;OICI;0x40000;;;OW)`)), USER);
  assert.equal(broad.ok, false);
  assert.deepEqual(broad.extra.map(ace => ace.sid), ['S-1-3-4']);
  assert.equal(limitedMask('0x120000'), true);
  assert.equal(limitedMask('0x1200a9'), false);
  assert.equal(limitedMask('FA'), false);
});

test('only the desktop app on Windows restricts, never a drive root, and it can be switched off', () => {
  assert.equal(shouldRestrict({ platform: 'win32', dataRoot: 'C:\\Shared\\cod4x', desktop: true }), true);
  assert.equal(shouldRestrict({ platform: 'win32', dataRoot: 'C:\\Shared\\cod4x', desktop: false }), false, 'dev runs use the repository folder');
  assert.equal(shouldRestrict({ platform: 'win32', dataRoot: 'C:\\Shared\\cod4x', desktop: false, setting: 'restrict' }), true);
  assert.equal(shouldRestrict({ platform: 'win32', dataRoot: 'C:\\Shared\\cod4x', desktop: true, setting: 'off' }), false);
  assert.equal(shouldRestrict({ platform: 'win32', dataRoot: 'D:\\', desktop: true }), false);
  assert.equal(shouldRestrict({ platform: 'linux', dataRoot: '/home/x', desktop: true }), false);
});

// A fake icacls that keeps one DACL and applies grant, remove and save to it.
function fakeWindows(initialAces) {
  let dacl = [...initialAces];
  const calls = [];
  const run = async (file, args) => {
    calls.push([file.split('\\').pop(), ...(file.endsWith('whoami.exe') ? args : args.slice(1))]); // icacls: without the target
    if (file.endsWith('whoami.exe')) return { stdout: `"pc\\u","${USER}"` };
    if (args[1] === '/save') return { stdout: '' };
    if (args[1] === '/inheritance:r') { dacl = dacl.filter(ace => !/^\*?(S-1-5-18|S-1-5-32-544|S-1-3-4|SY|BA|OW)$/.test(ace.sid) && ace.sid !== USER); dacl.push(`A;OICI;FA;;;${USER}`, 'A;OICI;FA;;;SY', 'A;OICI;FA;;;BA', 'A;OICI;0x100000;;;OW'); dacl = dacl.map(ace => (typeof ace === 'string' ? ace : ace.text)); return { stdout: '' }; }
    if (args[1] === '/remove:g' || args[1] === '/remove:d') {
      const sids = args.slice(2, -1).map(value => value.slice(1));
      const type = args[1] === '/remove:g' ? 'A' : 'D';
      dacl = dacl.filter(ace => !(ace.startsWith(`${type};`) && sids.some(sid => ace.endsWith(`;${sid}`) || (sid === 'S-1-1-0' && ace.endsWith(';WD')))));
      return { stdout: '' };
    }
    throw new Error(`unexpected ${args.join(' ')}`);
  };
  return { run, calls, readSaved: async () => saved(`D:PAI${dacl.map(ace => `(${ace})`).join('')}`) };
}

test('the data root ends with exactly the three entries, verified after removing the others', async () => {
  const windows = fakeWindows([{ sid: DOMAIN_GROUP, text: `A;OICI;0x1200a9;;;${DOMAIN_GROUP}` }, { sid: 'WD', text: 'A;;FA;;;WD' }, { sid: DOMAIN_GROUP, text: `D;;FA;;;${DOMAIN_GROUP}` }]);
  const result = await restrictWindowsDataRoot({ dataRoot: 'C:\\Shared\\cod4x', desktop: true, platform: 'win32', setting: undefined, systemRoot: 'C:\\Windows', run: windows.run, readSaved: windows.readSaved });
  assert.deepEqual(result, { applied: true, reason: null });
  assert.deepEqual(windows.calls.map(call => call.slice(0, 2).join(' ')), ['whoami.exe /user', 'icacls.exe /inheritance:r', 'icacls.exe /save', 'icacls.exe /remove:g', 'icacls.exe /remove:d', 'icacls.exe /save']);
});

test('a DACL that cannot be cleaned or read is reported, never claimed as done', async () => {
  const stuck = fakeWindows([{ sid: DOMAIN_GROUP, text: `A;OICI;FA;;;${DOMAIN_GROUP}` }]);
  const ignoreRemove = async (file, args) => (args[1] === '/remove:g' ? { stdout: '' } : stuck.run(file, args));
  assert.deepEqual(await restrictWindowsDataRoot({ dataRoot: 'C:\\Shared\\cod4x', desktop: true, platform: 'win32', run: ignoreRemove, readSaved: stuck.readSaved }), { applied: false, reason: 'ACL_VERIFY_FAILED' });
  const alias = fakeWindows([{ sid: 'XX', text: 'A;;FA;;;XX' }]);
  assert.deepEqual(await restrictWindowsDataRoot({ dataRoot: 'C:\\Shared\\cod4x', desktop: true, platform: 'win32', run: alias.run, readSaved: alias.readSaved }), { applied: false, reason: 'ACL_UNKNOWN_ENTRY' });
  const clean = fakeWindows([]);
  assert.deepEqual(await restrictWindowsDataRoot({ dataRoot: 'C:\\Shared\\cod4x', desktop: true, platform: 'win32', run: clean.run, readSaved: async () => 'garbage' }), { applied: false, reason: 'ACL_UNREADABLE' });
  const failing = async () => { throw Object.assign(new Error('denied'), { code: 'EACCES' }); };
  assert.deepEqual(await restrictWindowsDataRoot({ dataRoot: 'C:\\Shared\\cod4x', desktop: true, platform: 'win32', run: failing }), { applied: false, reason: 'EACCES' });
  assert.deepEqual(await restrictWindowsDataRoot({ dataRoot: '/x', desktop: true, platform: 'linux', run: failing }), { applied: false, reason: 'SKIPPED' });
});

test('the backend restricts its data root before it listens', async () => {
  const server = await fs.readFile(new URL('../installer-server.mjs', import.meta.url), 'utf8');
  const call = server.indexOf('await restrictWindowsDataRoot(');
  assert.ok(call > 0 && call < server.indexOf('app.listen(PORT'));
  assert.match(server.slice(call, call + 200), /desktop: Boolean\(DESKTOP_CLIENT_TOKEN\)/);
});

// Codex review of #117 (round 3): existing descendants with their own entries.
import { parseSavedDacls, treeFindings, restrictWindowsDataTree } from '../lib/windows-data-acl.mjs';

const treeDump = objects => `\uFEFF${objects.map(([name, sddl]) => `${name}\r\n${sddl}\r\n`).join('')}`;

test('every descendant is read from a /t dump; foreign SIDs and broad AppContainer SIDs are found, named capabilities stay', () => {
  const objects = parseSavedDacls(treeDump([
    ['config\\users.json', `D:AI(A;ID;FA;;;${USER})(A;ID;FA;;;SY)(A;ID;FA;;;BA)`],
    ['data\\vault.json', `D:PAI(A;;FA;;;${USER})(A;;FR;;;${DOMAIN_GROUP})`],
    ['Network\\Cookies', `D:AI(A;;FA;;;S-1-15-3-1024-1-2-3-4-5-6-7-8)(A;ID;FA;;;${USER})(A;;FA;;;AC)(A;;FA;;;S-1-15-2-2)(A;;FA;;;S-1-15-2-11-22-33-44-55-66-77)(A;;FA;;;S-1-15-3-1)(A;;FA;;;OW)`],
    ['logs', `D:PAI(D;;FA;;;WD)(A;OICI;FA;;;BU)`],
  ]));
  assert.equal(objects.length, 4);
  const findings = treeFindings(objects, USER);
  assert.equal(findings.ok, false);
  assert.deepEqual(findings.extra.map(ace => `${ace.type}:${ace.sid}`), [`A:${DOMAIN_GROUP}`, 'A:S-1-15-2-1', 'A:S-1-15-2-2', 'A:S-1-15-2-11-22-33-44-55-66-77', 'A:S-1-15-3-1', 'A:S-1-3-4', 'D:S-1-1-0', 'A:S-1-5-32-545']);
  assert.deepEqual(icaclsRemove('C:\\x\\*', findings.extra, true), [['C:\\x\\*', '/remove:g', `*${DOMAIN_GROUP}`, '*S-1-15-2-1', '*S-1-15-2-2', '*S-1-15-2-11-22-33-44-55-66-77', '*S-1-15-3-1', '*S-1-3-4', '*S-1-5-32-545', '/t', '/c', '/l', '/q'], ['C:\\x\\*', '/remove:d', '*S-1-1-0', '/t', '/c', '/l', '/q']]);
  assert.equal(treeFindings(parseSavedDacls(treeDump([['a', `D:AI(A;ID;FA;;;${USER})`]])), USER).ok, true);
  assert.equal(treeFindings([{ name: 'x', aces: null }], USER).ok, false, 'an unreadable entry is not a pass');
});

test('the tree pass removes the foreign SIDs throughout the tree and verifies the result', async () => {
  let dump = [['data\\vault.json', `D:PAI(A;;FA;;;${USER})(A;;0x100000;;;OW)(A;;FR;;;${DOMAIN_GROUP})`], ['logs', 'D:AI(D;;FA;;;WD)(A;ID;FA;;;SY)']];
  const calls = [];
  const run = async (file, args) => {
    calls.push([file.split('\\').pop(), ...args]);
    if (file.endsWith('whoami.exe')) return { stdout: `"pc\\u","${USER}"` };
    if (args[1] === '/remove:g' || args[1] === '/remove:d') {
      const type = args[1] === '/remove:g' ? 'A' : 'D', sids = args.slice(2).filter(value => value.startsWith('*')).map(value => value.slice(1));
      dump = dump.map(([name, sddl]) => [name, sddl.replace(/\(([A-Z]+);[^)]*;([^;)]+)\)/g, (ace, aceType, sid) => (aceType === type && sids.includes(sid === 'WD' ? 'S-1-1-0' : sid) ? '' : ace))]);
    }
    return { stdout: '' };
  };
  const input = { dataRoot: 'C:\\Shared\\cod4x', desktop: true, platform: 'win32', systemRoot: 'C:\\Windows', run, readSaved: async () => treeDump(dump), listChildren: async () => ['data', 'logs'] };
  assert.deepEqual(await restrictWindowsDataTree(input), { applied: true, reason: null });
  assert.deepEqual(calls.filter(call => call[0] === 'icacls.exe').map(call => [call[1], call[2], ...call.slice(-4)]), [
    ['C:\\Shared\\cod4x\\*', '/save', '/t', '/c', '/l', '/q'],
    ['C:\\Shared\\cod4x\\*', '/remove:g', '/t', '/c', '/l', '/q'],
    ['C:\\Shared\\cod4x\\*', '/remove:d', '/t', '/c', '/l', '/q'],
    ['C:\\Shared\\cod4x\\*', '/save', '/t', '/c', '/l', '/q'],
  ]);
  assert.deepEqual(await restrictWindowsDataTree({ ...input, listChildren: async () => [] }), { applied: true, reason: null }, 'nothing below the root yet');
  const exit = Object.assign(new Error('icacls failed'), { code: 5 });
  assert.deepEqual(await restrictWindowsDataTree({ ...input, run: async () => { throw exit; } }), { applied: false, reason: 'ACL_TOOL_EXIT_5' });
  const stubborn = async (file, args) => (args[1]?.startsWith('/remove') ? { stdout: '' } : run(file, args));
  dump = [['data\\vault.json', `D:PAI(A;;FA;;;${USER})(A;;0x100000;;;OW)(A;;FR;;;${DOMAIN_GROUP})`]];
  assert.deepEqual(await restrictWindowsDataTree({ ...input, run: stubborn }), { applied: false, reason: 'ACL_VERIFY_FAILED' });
  assert.deepEqual(await restrictWindowsDataTree({ ...input, platform: 'linux' }), { applied: false, reason: 'SKIPPED' });
});

test('the backend finishes the tree pass before it listens', async () => {
  const server = await fs.readFile(new URL('../installer-server.mjs', import.meta.url), 'utf8');
  const call = server.indexOf('await restrictWindowsDataTree({ dataRoot: DATA_ROOT, desktop: Boolean(DESKTOP_CLIENT_TOKEN) })');
  assert.ok(call > server.indexOf('await restrictWindowsDataRoot(') && call < server.indexOf('app.listen(PORT'));
});

test('null DACLs and protected DACLs without the user or the owner limit are reset to inherit (on the link itself), then verified', async () => {
  const nullDacl = parseSavedDacl('D:NO_ACCESS_CONTROL');
  assert.equal(nullDacl.nullDacl, true);
  assert.equal(daclFindings(nullDacl, USER).ok, false, 'a null root DACL is never a pass');
  let dump = [
    ['data\\vault.json', 'D:NO_ACCESS_CONTROL'],
    ['config\\users.json', `D:PAI(A;;FA;;;${DOMAIN_GROUP})`],
    ['logs\\app.log', `D:PAI(A;;FA;;;${USER})(A;;0x100000;;;OW)`],
    ['logs\\old.log', `D:PAI(A;;FA;;;${USER})`],
  ];
  const findings = treeFindings(parseSavedDacls(treeDump(dump)), USER);
  assert.deepEqual(findings.repair, ['data\\vault.json', 'config\\users.json', 'logs\\old.log'], 'a protected DACL that grants the user and limits the owner stays');
  const calls = [];
  const run = async (file, args) => {
    calls.push([file.split('\\').pop(), ...args]);
    if (file.endsWith('whoami.exe')) return { stdout: `"pc\\u","${USER}"` };
    if (args[1] === '/reset') dump = dump.map(([name, sddl]) => [name, `C:\\Shared\\cod4x\\${name}` === args[0] ? `D:AI(A;ID;FA;;;${USER})(A;ID;FA;;;SY)(A;ID;FA;;;BA)` : sddl]);
    if (args[1] === '/remove:g') dump = dump.map(([name, sddl]) => [name, sddl.replace(`(A;;FA;;;${DOMAIN_GROUP})`, '')]);
    return { stdout: '' };
  };
  const input = { dataRoot: 'C:\\Shared\\cod4x', desktop: true, platform: 'win32', systemRoot: 'C:\\Windows', run, readSaved: async () => treeDump(dump), listChildren: async () => ['data'] };
  assert.deepEqual(await restrictWindowsDataTree(input), { applied: true, reason: null });
  const resets = calls.filter(call => call[2] === '/reset');
  assert.deepEqual(resets.map(call => call[1]), ['C:\\Shared\\cod4x\\data\\vault.json', 'C:\\Shared\\cod4x\\config\\users.json', 'C:\\Shared\\cod4x\\logs\\old.log']);
  assert.ok(resets.every(call => call.includes('/l')), 'a link is reset as the link, never its target');
  dump = [['..\\outside.txt', 'D:NO_ACCESS_CONTROL']];
  assert.deepEqual(await restrictWindowsDataTree(input), { applied: false, reason: 'ACL_PATH_INVALID' }, 'never outside the data root');
  dump = [['x', 'D:NO_ACCESS_CONTROL']];
  const stuck = async (file, args) => (args[1] === '/reset' ? { stdout: '' } : run(file, args));
  assert.deepEqual(await restrictWindowsDataTree({ ...input, run: stuck }), { applied: false, reason: 'ACL_VERIFY_FAILED' });
});
