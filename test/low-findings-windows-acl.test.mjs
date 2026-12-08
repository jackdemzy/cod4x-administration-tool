import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { parseWhoamiSid, parseSavedDacl, daclFindings, limitedMask, icaclsGrant, rootSddl, shouldRestrict, restrictWindowsDataRoot } from '../lib/windows-data-acl.mjs';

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

test('every other explicit entry is found, also a custom or domain group, a deny entry and an unknown alias', () => {
  const aces = parseSavedDacl(saved(`D:PAI(D;OICI;FA;;;${DOMAIN_GROUP})(A;OICI;FA;;;${USER})(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;0x1200a9;;;${DOMAIN_GROUP})(A;;FA;;;WD)${OW}S:AI(ML;;NW;;;LW)`));
  const { extra, ok } = daclFindings(aces, USER);
  assert.equal(ok, false);
  assert.deepEqual(extra.map(ace => `${ace.type}:${ace.sid}`), [`D:${DOMAIN_GROUP}`, `A:${DOMAIN_GROUP}`, 'A:S-1-1-0']);
  assert.equal(daclFindings(parseSavedDacl(saved(CLEAN)), USER).ok, true);
  assert.equal(daclFindings(parseSavedDacl(saved(`D:PAI(A;OICI;FA;;;${USER})(A;OICI;FA;;;SY)${OW}`)), USER).ok, false, 'Administrators missing');
  assert.equal(daclFindings(parseSavedDacl(saved(`${CLEAN}(A;;FA;;;XX)`)), USER).ok, false, 'an unknown alias is not guessed');
  assert.equal(parseSavedDacl('no dacl here'), null);
  assert.equal(rootSddl(USER), `D:PAI(A;OICI;FA;;;${USER})(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;0x100000;;;OW)`);
  assert.equal(daclFindings(parseSavedDacl(saved(rootSddl(USER))), USER).ok, true, 'the restored DACL passes the check');
  assert.equal(daclFindings(parseSavedDacl(saved(`D:PAI(A;OICIIO;FA;;;${USER})(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)${OW}`)), USER).ok, false, 'an inherit-only grant does not give the root to the user');
});

test('only the desktop app on Windows restricts, never a drive root, and it can be switched off', () => {
  assert.equal(shouldRestrict({ platform: 'win32', dataRoot: 'C:\\Shared\\cod4x', desktop: true }), true);
  assert.equal(shouldRestrict({ platform: 'win32', dataRoot: 'C:\\Shared\\cod4x', desktop: false }), false, 'dev runs use the repository folder');
  assert.equal(shouldRestrict({ platform: 'win32', dataRoot: 'C:\\Shared\\cod4x', desktop: false, setting: 'restrict' }), true);
  assert.equal(shouldRestrict({ platform: 'win32', dataRoot: 'C:\\Shared\\cod4x', desktop: true, setting: 'off' }), false);
  assert.equal(shouldRestrict({ platform: 'win32', dataRoot: 'D:\\', desktop: true }), false);
  assert.equal(shouldRestrict({ platform: 'linux', dataRoot: '/home/x', desktop: true }), false);
});

// A fake icacls that keeps the root DACL and applies grant, save and restore to it. /remove fails with
// 1332 as soon as one SID is orphaned, like on the PC (native check of round 5).
const ORPHAN = 'S-1-5-21-1111111111-2222222222-3333333333-4444';
function fakeWindows(initialAces) {
  let dacl = [...initialAces];
  const calls = [], written = [];
  const run = async (file, args) => {
    calls.push([file.split('\\').pop(), ...(file.endsWith('whoami.exe') ? args : args.slice(1))]);
    if (file.endsWith('whoami.exe')) return { stdout: `"pc\\u","${USER}"` };
    if (args[1] === '/save') return { stdout: '' };
    if (args[1] === '/inheritance:r') { dacl = dacl.filter(ace => !/;(S-1-5-18|S-1-5-32-544|S-1-3-4|SY|BA|OW)$/.test(ace) && !ace.endsWith(`;${USER}`)); dacl.push(`A;OICI;FA;;;${USER}`, 'A;OICI;FA;;;SY', 'A;OICI;FA;;;BA', 'A;OICI;0x100000;;;OW'); return { stdout: '' }; }
    if (args[1] === '/restore') { const [name, sddl] = written.at(-1).replace(/^\uFEFF/, '').split('\r\n'); assert.equal(`${args[0]}\\${name}`, 'C:\\Shared\\cod4x'); dacl = [...sddl.matchAll(/\(([^)]*)\)/g)].map(match => match[1]); return { stdout: '' }; }
    if (args[1]?.startsWith('/remove')) throw Object.assign(new Error('No mapping between account names and security IDs was done.'), { code: 1332 });
    throw new Error(`unexpected ${args.join(' ')}`);
  };
  return { run, calls, written, writeSaved: async (file, text) => { written.push(text); }, readSaved: async () => saved(`D:PAI${dacl.map(ace => `(${ace})`).join('')}`) };
}
const root = windows => ({ dataRoot: 'C:\\Shared\\cod4x', desktop: true, platform: 'win32', setting: undefined, systemRoot: 'C:\\Windows', run: windows.run, readSaved: windows.readSaved, writeSaved: windows.writeSaved });

test('the data root ends with exactly the allowed entries, also with orphaned SIDs, written as one DACL', async () => {
  const windows = fakeWindows([`A;OICI;0x1200a9;;;${DOMAIN_GROUP}`, 'A;;FA;;;WD', `D;;FA;;;${DOMAIN_GROUP}`, `A;OICI;FA;;;${ORPHAN}`, 'A;;FA;;;XX']);
  assert.deepEqual(await restrictWindowsDataRoot(root(windows)), { applied: true, reason: null });
  assert.deepEqual(windows.calls.map(call => call.slice(0, 2).join(' ')), ['whoami.exe /user', 'icacls.exe /inheritance:r', 'icacls.exe /save', 'icacls.exe /restore', 'icacls.exe /save']);
  assert.ok(!windows.calls.some(call => String(call[1]).startsWith('/remove')), 'no removal by SID');
  const clean = fakeWindows([]);
  assert.deepEqual(await restrictWindowsDataRoot(root(clean)), { applied: true, reason: null });
  assert.deepEqual(clean.calls.map(call => call[1]), ['/user', '/inheritance:r', '/save'], 'nothing to rewrite');
});

test('a DACL that cannot be cleaned or read is reported, never claimed as done', async () => {
  const stuck = fakeWindows([`A;OICI;FA;;;${DOMAIN_GROUP}`]);
  const ignoreRestore = async (file, args) => (args[1] === '/restore' ? { stdout: '' } : stuck.run(file, args));
  assert.deepEqual(await restrictWindowsDataRoot({ ...root(stuck), run: ignoreRestore }), { applied: false, reason: 'ACL_VERIFY_FAILED' });
  const clean = fakeWindows([]);
  assert.deepEqual(await restrictWindowsDataRoot({ ...root(clean), readSaved: async () => 'garbage' }), { applied: false, reason: 'ACL_UNREADABLE' });
  const failing = async () => { throw Object.assign(new Error('denied'), { code: 'EACCES' }); };
  assert.deepEqual(await restrictWindowsDataRoot({ ...root(clean), run: failing }), { applied: false, reason: 'EACCES' });
  assert.deepEqual(await restrictWindowsDataRoot({ dataRoot: '/x', desktop: true, platform: 'linux', run: failing }), { applied: false, reason: 'SKIPPED' });
});

test('the backend restricts its data root before it listens', async () => {
  const server = await fs.readFile(new URL('../installer-server.mjs', import.meta.url), 'utf8');
  const call = server.indexOf('await restrictWindowsDataRoot(');
  assert.ok(call > 0 && call < server.indexOf('app.listen(PORT'));
  assert.match(server.slice(call, call + 200), /desktop: Boolean\(DESKTOP_CLIENT_TOKEN\)/);
});

// Codex review of #117 (rounds 3-6) and the native PC check of round 5: existing descendants.
import os from 'node:os';
import path from 'node:path';
import { parseSavedDacls, cleanDescendant, treeFindings, fullMask, walkDataTree, listDirEntries, restrictWindowsDataTree } from '../lib/windows-data-acl.mjs';

const treeDump = objects => `\uFEFF${objects.map(([name, sddl]) => `${name}\r\n${sddl}\r\n`).join('')}`;
const INHERITED = `D:AI(A;ID;FA;;;${USER})(A;ID;FA;;;SY)(A;ID;FA;;;BA)(A;ID;0x100000;;;OW)`;

test('a descendant is clean only with allowed allow entries; protected ones need full control for the user', () => {
  const clean = sddl => cleanDescendant(parseSavedDacl(sddl), USER);
  assert.equal(clean(INHERITED), true);
  assert.equal(clean(`D:AI(A;;FA;;;S-1-15-3-1024-1-2-3-4-5-6-7-8)${INHERITED.slice(4)}`), true, 'a named capability stays');
  for (const foreign of [DOMAIN_GROUP, ORPHAN, 'AU', 'AC', 'S-1-15-2-2', 'S-1-15-2-11-22-33-44-55-66-77', 'S-1-15-3-1', 'XX']) {
    assert.equal(clean(`D:AI(A;;FA;;;${foreign})${INHERITED.slice(4)}`), false, foreign);
  }
  assert.equal(clean(`D:AI(D;;FA;;;BG)${INHERITED.slice(4)}`), false, 'a deny entry');
  assert.equal(clean(`D:AI(A;;FA;;;OW)${INHERITED.slice(4)}`), false, 'a broad OWNER RIGHTS entry');
  assert.equal(clean('D:NO_ACCESS_CONTROL'), false);
  assert.equal(clean('D:'), false, 'an empty DACL denies everyone (Codex round 8)');
  assert.equal(clean('D:AI'), false);
  assert.equal(clean(`D:AI(A;ID;FA;;;SY)(A;ID;FA;;;BA)`), false, 'no grant for the user');
  assert.equal(clean(`D:PAI(A;;FA;;;${USER})(A;;0x100000;;;OW)`), true);
  assert.equal(clean(`D:PAI(A;;FR;;;${USER})(A;;0x100000;;;OW)`), false, 'read only for the user (Codex round 6)');
  assert.equal(clean(`D:PAI(A;;0x1301bf;;;${USER})(A;;0x100000;;;OW)`), false, 'modify is not full control');
  assert.equal(clean(`D:PAI(A;;FA;;;${USER})`), false, 'no owner limit');
  assert.equal(clean(`D:PAI(A;OICIIO;FA;;;${USER})(A;;0x100000;;;OW)`), false, 'an inherit-only user grant does not apply (Codex round 10)');
  assert.equal(clean(`D:PAI(A;;FA;;;${USER})(A;OICIIO;0x100000;;;OW)`), false, 'an inherit-only owner limit does not apply');
  assert.equal(clean(`D:AI(A;OICIIO;FA;;;${USER})(A;OICIIO;0x100000;;;OW)(A;ID;FA;;;SY)`), false);
  assert.equal(cleanDescendant(null, USER), false, 'unreadable');
  assert.equal(fullMask('0x1f01ff'), true);
  assert.equal(fullMask('FR'), false);
  assert.deepEqual(treeFindings(parseSavedDacls(treeDump([['a', INHERITED], ['b', 'D:NO_ACCESS_CONTROL']])), USER), { repair: ['b'], ok: false });
});

// A fake data tree: directories with entries and one DACL per object; icacls <dir>\* /save /l lists only
// that directory's own entries, /reset makes an object inherit the root DACL.
function fakeTree(tree, dacls) {
  const calls = [], listed = [];
  const listDir = async dir => { listed.push(dir); return tree[dir] || []; };
  const saves = new Map();
  const run = async (file, args) => {
    calls.push([file.split('\\').pop(), ...args]);
    if (file.endsWith('whoami.exe')) return { stdout: `"pc\\u","${USER}"` };
    if (args[1] === '/save') { saves.set(args[2], args[0].slice(0, -2)); await new Promise(resolve => setTimeout(resolve, 1)); return { stdout: '' }; }
    if (args[1] === '/reset') { assert.ok(args.includes('/l')); dacls[args[0]] = INHERITED; return { stdout: '' }; }
    if (args[1]?.startsWith('/remove')) throw Object.assign(new Error('none mapped'), { code: 1332 });
    throw new Error(`unexpected ${args.join(' ')}`);
  };
  const readSaved = async file => { const dir = saves.get(file); return treeDump((tree[dir] || []).map(entry => [entry.name, dacls[`${dir}\\${entry.name}`]])); };
  return { calls, listed, input: { dataRoot: 'C:\\Shared\\cod4x', desktop: true, platform: 'win32', systemRoot: 'C:\\Windows', run, readSaved, listDir } };
}
const R = 'C:\\Shared\\cod4x';

test('orphaned SIDs and other foreign entries on descendants are reset, never removed by SID', async () => {
  const { calls, input } = fakeTree(
    { [R]: [{ name: 'data', dir: true }, { name: 'orphan.txt' }], [`${R}\\data`]: [{ name: 'au.txt' }, { name: 'ok.txt' }] },
    { [`${R}\\data`]: INHERITED, [`${R}\\orphan.txt`]: `D:AI(A;;FA;;;${ORPHAN})${INHERITED.slice(4)}`, [`${R}\\data\\au.txt`]: `D:AI(D;;FA;;;BG)(A;;FA;;;AU)(A;;FA;;;AC)(A;;FA;;;S-1-15-3-1)${INHERITED.slice(4)}`, [`${R}\\data\\ok.txt`]: INHERITED });
  assert.deepEqual(await restrictWindowsDataTree(input), { applied: true, reason: null });
  assert.deepEqual(calls.filter(call => call[2] === '/reset').map(call => call[1]), [`${R}\\orphan.txt`, `${R}\\data\\au.txt`]);
  assert.ok(!calls.some(call => String(call[2]).startsWith('/remove')), 'no removal by SID (exit 1332)');
  assert.ok(!calls.some(call => call.includes('/t')), 'no recursive icacls');
});

test('a junction below the data root is checked as the link itself and never entered', async () => {
  const outside = 'C:\\Shared\\outside\\target.txt';
  const dacls = { [`${R}\\junction-out`]: INHERITED, [outside]: 'D:PAI(A;;FA;;;BA)' };
  const { calls, listed, input } = fakeTree({ [R]: [{ name: 'junction-out', dir: false, link: true }], [`${R}\\junction-out`]: [{ name: 'target.txt' }] }, dacls);
  assert.deepEqual(await restrictWindowsDataTree(input), { applied: true, reason: null });
  assert.deepEqual(listed, [R], 'the junction is not walked');
  assert.equal(dacls[outside], 'D:PAI(A;;FA;;;BA)', 'the file outside the data root keeps its DACL');
  assert.ok(calls.every(call => !String(call[1]).includes('outside') && !String(call[1]).startsWith(`${R}\\junction-out\\`)));
  dacls[`${R}\\junction-out`] = 'D:NO_ACCESS_CONTROL';
  assert.deepEqual(await restrictWindowsDataTree(input), { applied: true, reason: null });
  assert.ok(calls.some(call => call[1] === `${R}\\junction-out` && call[2] === '/reset' && call.includes('/l')), 'the link itself is reset with /l');
});

test('the real directory walk does not follow symbolic links', async () => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'cod4x-acl-walk-'));
  try {
    await fs.mkdir(path.join(base, 'root', 'data'), { recursive: true });
    await fs.mkdir(path.join(base, 'outside', 'deep'), { recursive: true });
    await fs.writeFile(path.join(base, 'root', 'data', 'a.txt'), 'x');
    await fs.symlink(path.join(base, 'outside'), path.join(base, 'root', 'link'), 'dir');
    await fs.writeFile(path.join(base, 'outside', 'shared.txt'), 'x');
    await fs.link(path.join(base, 'outside', 'shared.txt'), path.join(base, 'root', 'hard.txt'));
    const entries = await listDirEntries(path.join(base, 'root'));
    assert.deepEqual(entries.sort((a, b) => a.name.localeCompare(b.name)), [
      { name: 'data', dir: true, link: false, hardLinked: false },
      { name: 'hard.txt', dir: false, link: false, hardLinked: true },
      { name: 'link', dir: false, link: true, hardLinked: false },
    ]);
    const walked = await walkDataTree(path.join(base, 'root'), listDirEntries, path.join);
    assert.deepEqual(walked.dirs, [path.join(base, 'root'), path.join(base, 'root', 'data')]);
    assert.deepEqual([...walked.hardLinked], [path.join(base, 'root', 'hard.txt').toLowerCase()]);
  } finally {
    await fs.rm(base, { recursive: true, force: true });
  }
});

// Codex review of #117: a hard-linked file shares its DACL with a name that may be outside the data root.
test('a hard-linked file is never reset; the pass reports it instead', async () => {
  const outsideDacl = `D:AI(A;;FA;;;${DOMAIN_GROUP})${INHERITED.slice(4)}`;
  const dacls = { [`${R}\\hard.txt`]: outsideDacl, [`${R}\\plain.txt`]: outsideDacl };
  const { calls, input } = fakeTree({ [R]: [{ name: 'hard.txt', hardLinked: true }, { name: 'plain.txt' }] }, dacls);
  assert.deepEqual(await restrictWindowsDataTree(input), { applied: false, reason: 'ACL_HARDLINK_SKIPPED' });
  assert.deepEqual(calls.filter(call => call[2] === '/reset').map(call => call[1]), [`${R}\\plain.txt`]);
  assert.equal(dacls[`${R}\\hard.txt`], outsideDacl);
});

// Codex review of #117: many directories are read in parallel, not one after another.
test('directories are read four at a time and there is no size cap', async () => {
  const tree = { [R]: [] };
  for (let i = 0; i < 40; i++) { tree[R].push({ name: `d${i}`, dir: true }); tree[`${R}\\d${i}`] = Array.from({ length: 600 }, (_, j) => ({ name: `f${j}` })); }
  const dacls = new Proxy({}, { get: () => INHERITED, set: () => true });
  const { input } = fakeTree(tree, dacls);
  let active = 0, peak = 0;
  const run = async (file, args) => { active++; peak = Math.max(peak, active); try { return await input.run(file, args); } finally { active--; } };
  assert.deepEqual(await restrictWindowsDataTree({ ...input, run }), { applied: true, reason: null }, '24,000 entries are all checked');
  assert.equal(peak, 4);
});

test('the tree pass verifies, refuses odd names and reports failures', async () => {
  const dacls = { [`${R}\\vault.json`]: `D:PAI(A;;FR;;;${USER})(A;;0x100000;;;OW)` };
  const tree = { [R]: [{ name: 'vault.json' }] };
  const { calls, input } = fakeTree(tree, dacls);
  assert.deepEqual(await restrictWindowsDataTree(input), { applied: true, reason: null });
  assert.deepEqual(calls.filter(call => call[2] === '/reset').map(call => call[1]), [`${R}\\vault.json`], 'a protected read-only DACL is reset');
  dacls[`${R}\\vault.json`] = 'D:NO_ACCESS_CONTROL';
  const stuck = async (file, args) => (args[1] === '/reset' ? { stdout: '' } : input.run(file, args));
  assert.deepEqual(await restrictWindowsDataTree({ ...input, run: stuck }), { applied: false, reason: 'ACL_VERIFY_FAILED' });
  tree[R] = [{ name: '..\\outside.txt' }];
  assert.deepEqual(await restrictWindowsDataTree(input), { applied: false, reason: 'ACL_PATH_INVALID' }, 'never outside the data root');
  assert.deepEqual(await restrictWindowsDataTree({ ...input, listDir: async () => [] }), { applied: true, reason: null }, 'nothing below the root yet');
  const exit = Object.assign(new Error('icacls failed'), { code: 5 });
  tree[R] = [{ name: 'a' }];
  assert.deepEqual(await restrictWindowsDataTree({ ...input, run: async () => { throw exit; } }), { applied: false, reason: 'ACL_TOOL_EXIT_5' });
  assert.deepEqual(await restrictWindowsDataTree({ ...input, platform: 'linux' }), { applied: false, reason: 'SKIPPED' });
});

test('the backend finishes the tree pass before it listens', async () => {
  const server = await fs.readFile(new URL('../installer-server.mjs', import.meta.url), 'utf8');
  const call = server.indexOf('await restrictWindowsDataTree({ dataRoot: DATA_ROOT, desktop: Boolean(DESKTOP_CLIENT_TOKEN) })');
  assert.ok(call > server.indexOf('await restrictWindowsDataRoot(') && call < server.indexOf('app.listen(PORT'));
});

