import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { parseWhoamiSid, parseSavedDacl, daclFindings, icaclsGrant, icaclsRemove, shouldRestrict, restrictWindowsDataRoot } from '../lib/windows-data-acl.mjs';

// Native security check 2026-12-07, low finding 5. icacls itself runs only on Windows (native check
// on the PC); here the commands, the DACL check, the decision and the error handling are checked.
const USER = 'S-1-5-21-1004336348-1177238915-682003330-1001';
const DOMAIN_GROUP = 'S-1-5-21-1004336348-1177238915-682003330-2105';
const saved = sddl => `\uFEFFcod4x\r\n${sddl}\r\n`;
const CLEAN = `D:PAI(A;OICI;FA;;;${USER})(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)`;

test('the user SID is read from whoami, and nothing else is accepted', () => {
  assert.equal(parseWhoamiSid(`"desktop-x\\rafiki","${USER}"\r\n`), USER);
  assert.equal(parseWhoamiSid('"a\\b","S-1-x"'), null);
  assert.equal(parseWhoamiSid(''), null);
});

test('the grant gives user, SYSTEM and Administrators full control and drops inheritance', () => {
  assert.deepEqual(icaclsGrant('C:\\Shared\\cod4x', USER), ['C:\\Shared\\cod4x', '/inheritance:r', '/grant:r', `*${USER}:(OI)(CI)F`, '*S-1-5-18:(OI)(CI)F', '*S-1-5-32-544:(OI)(CI)F', '/q']);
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
  assert.equal(daclFindings(parseSavedDacl(saved(`D:PAI(A;OICI;FA;;;${USER})(A;OICI;FA;;;SY)`)), USER).ok, false, 'Administrators missing');
  assert.deepEqual(daclFindings(parseSavedDacl(saved(`${CLEAN}(A;;FA;;;XX)`)), USER).unknown, ['XX'], 'an unknown alias is not guessed');
  assert.equal(parseSavedDacl('no dacl here'), null);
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
    if (args[1] === '/inheritance:r') { dacl = dacl.filter(ace => !/^\*?(S-1-5-18|S-1-5-32-544|SY|BA)$/.test(ace.sid) && ace.sid !== USER); dacl.push(`A;OICI;FA;;;${USER}`, 'A;OICI;FA;;;SY', 'A;OICI;FA;;;BA'); dacl = dacl.map(ace => (typeof ace === 'string' ? ace : ace.text)); return { stdout: '' }; }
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
