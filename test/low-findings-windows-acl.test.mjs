import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { parseWhoamiSid, icaclsCommands, shouldRestrict, restrictWindowsDataRoot, BROAD_SIDS } from '../lib/windows-data-acl.mjs';

// Native security check 2026-12-07, low finding 5. icacls itself runs only on Windows (native check
// on the PC); here the commands, the decision and the error handling are checked.
const USER = 'S-1-5-21-1004336348-1177238915-682003330-1001';

test('the user SID is read from whoami, and nothing else is accepted', () => {
  assert.equal(parseWhoamiSid(`"desktop-x\\rafiki","${USER}"\r\n`), USER);
  assert.equal(parseWhoamiSid('"a\\b","S-1-x"'), null);
  assert.equal(parseWhoamiSid(''), null);
});

test('icacls gets a protected ACL for user, SYSTEM and Administrators, and the broad groups are removed', () => {
  const [grant, remove] = icaclsCommands('C:\\Shared\\cod4x', USER);
  assert.deepEqual(grant, ['C:\\Shared\\cod4x', '/inheritance:r', '/grant:r', `*${USER}:(OI)(CI)F`, '*S-1-5-18:(OI)(CI)F', '*S-1-5-32-544:(OI)(CI)F', '/q']);
  assert.deepEqual(remove, ['C:\\Shared\\cod4x', '/remove:g', ...BROAD_SIDS.map(sid => `*${sid}`), '/q']);
  assert.ok(BROAD_SIDS.includes('S-1-1-0') && BROAD_SIDS.includes('S-1-5-11') && BROAD_SIDS.includes('S-1-5-32-545'));
  assert.throws(() => icaclsCommands('C:\\x', 'Everyone'), { code: 'ACL_USER_SID_INVALID' });
});

test('only the desktop app on Windows restricts, never a drive root, and it can be switched off', () => {
  assert.equal(shouldRestrict({ platform: 'win32', dataRoot: 'C:\\Shared\\cod4x', desktop: true }), true);
  assert.equal(shouldRestrict({ platform: 'win32', dataRoot: 'C:\\Shared\\cod4x', desktop: false }), false, 'dev runs use the repository folder');
  assert.equal(shouldRestrict({ platform: 'win32', dataRoot: 'C:\\Shared\\cod4x', desktop: false, setting: 'restrict' }), true);
  assert.equal(shouldRestrict({ platform: 'win32', dataRoot: 'C:\\Shared\\cod4x', desktop: true, setting: 'off' }), false);
  assert.equal(shouldRestrict({ platform: 'win32', dataRoot: 'D:\\', desktop: true }), false);
  assert.equal(shouldRestrict({ platform: 'linux', dataRoot: '/home/x', desktop: true }), false);
});

test('the tools run from System32 with fixed arguments; a failure is reported, not thrown', async () => {
  const calls = [];
  const run = async (file, args) => { calls.push([file, args]); return { stdout: file.endsWith('whoami.exe') ? `"pc\\u","${USER}"` : 'processed' }; };
  assert.deepEqual(await restrictWindowsDataRoot({ dataRoot: 'C:\\Shared\\cod4x', desktop: true, platform: 'win32', setting: undefined, systemRoot: 'C:\\Windows', run }), { applied: true, reason: null });
  assert.deepEqual(calls.map(([file]) => file), ['C:\\Windows\\System32\\whoami.exe', 'C:\\Windows\\System32\\icacls.exe', 'C:\\Windows\\System32\\icacls.exe']);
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
