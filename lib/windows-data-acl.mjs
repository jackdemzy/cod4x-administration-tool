import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

// Native security check 2026-12-07 (low finding 5): on Windows the app set no access rules of its own.
// Under %APPDATA% the profile's rules protect the data, but started with --user-data-dir in a shared
// folder, the vault, the user file and the logs inherited that folder's rules. The desktop app now
// gives its data root an explicit, protected ACL: full control for the current user, SYSTEM and the
// Administrators group, nothing inherited, no other entry. Children inherit it.
// Chosen over a warning because it closes the gap without asking anything of the user; icacls ships
// with every Windows, and the well-known SIDs avoid localised group names.
// Codex review of #117: /grant:r touches only the named SIDs, so every other explicit entry (also a
// custom or domain group) is read back from the DACL (icacls /save, SDDL) and removed, and the result
// is verified; success is reported only when the DACL holds nothing but the three allowed entries.
// Codex review of #117 (round 3): existing files and folders below the root (a shared tree) may carry
// their own explicit or protected entries. A second pass (restrictWindowsDataTree, before the backend
// listens) reads every descendant's DACL, resets null DACLs and protected DACLs without the required
// entries to inherit from their parent, resets every descendant with a foreign entry and verifies again.
// Codex review of #117 (round 5):
// - Only derived capability SIDs (S-1-15-3-1024-...) stay on descendants: Chromium grants its LPAC
//   sandboxes access to their data through a named capability (content/browser/network_sandbox.cc).
//   Package SIDs (S-1-15-2-..., including ALL APPLICATION PACKAGES) and the well-known capabilities
//   (S-1-15-3-n) are removed, because another packaged app running as the user would pass the combined
//   access check through them.
// - A foreign owner keeps an implicit READ_CONTROL and WRITE_DAC and could grant itself access again.
//   The root therefore carries an inheritable OWNER RIGHTS entry (S-1-3-4) with SYNCHRONIZE only, which
//   replaces the owner's implicit rights; it is part of the verification. The user keeps full access
//   through its own entry.
// - Every tree command uses /L, so a symbolic link or junction below the root is read and reset as the
//   link itself.
// Native PC check of round 5: (a) icacls /remove fails as a whole (exit 1332) when one SID is orphaned,
// so the root is now written as one exact SDDL (/restore) and descendants with any foreign entry are
// reset to inherit; neither resolves a SID. (b) icacls /save /t walked through a directory junction and
// the reset changed a file outside the data root, so the tree is now walked by the backend itself
// (lstat, links never followed) and each directory's own entries are read without /t.

export const SYSTEM_SID = 'S-1-5-18';
export const ADMINISTRATORS_SID = 'S-1-5-32-544';
export const OWNER_RIGHTS_SID = 'S-1-3-4';
const SID = /^S-1-\d+(?:-\d+){1,14}$/;
// SDDL aliases icacls may print instead of a SID (MS-DTYP 2.4.2.4); an unknown alias is never allowed.
export const SDDL_ALIASES = Object.freeze({
  WD: 'S-1-1-0', CO: 'S-1-3-0', CG: 'S-1-3-1', OW: 'S-1-3-4', NU: 'S-1-5-2', IU: 'S-1-5-4', SU: 'S-1-5-6', AN: 'S-1-5-7',
  ED: 'S-1-5-9', PS: 'S-1-5-10', AU: 'S-1-5-11', RC: 'S-1-5-12', SY: 'S-1-5-18', LS: 'S-1-5-19', NS: 'S-1-5-20',
  BA: 'S-1-5-32-544', BU: 'S-1-5-32-545', BG: 'S-1-5-32-546', PU: 'S-1-5-32-547', AO: 'S-1-5-32-548', SO: 'S-1-5-32-549',
  PO: 'S-1-5-32-550', BO: 'S-1-5-32-551', RE: 'S-1-5-32-552', RU: 'S-1-5-32-554', RD: 'S-1-5-32-555', NO: 'S-1-5-32-556',
  AC: 'S-1-15-2-1', WR: 'S-1-5-33',
});

// The SID of the current user from `whoami /user /fo csv /nh` ("DOMAIN\\user","S-1-5-21-...").
export function parseWhoamiSid(output) {
  const match = /"(S-1-[0-9-]+)"\s*$/m.exec(String(output || ''));
  return match && SID.test(match[1]) ? match[1] : null;
}

const resolveSid = value => (SID.test(value) ? value : SDDL_ALIASES[value] || null);

// The ACEs of the DACL in an `icacls /save` file: [{ type: 'A'|'D'|..., sid, raw }]; sid is null for
// an alias this module does not know. Returns null when there is no DACL to read.
// The list carries two flags: protected (inheritance off, "P") and nullDacl ("D:NO_ACCESS_CONTROL",
// which grants everyone full access; Codex review of #117).
export function parseSavedDacl(text) {
  const value = String(text || '').replace(/^\uFEFF/, '');
  if (/D:NO_ACCESS_CONTROL/.test(value)) return Object.assign([], { protected: false, nullDacl: true });
  const match = /D:([A-Z]*)((?:\([^)]*\))*)/.exec(value);
  if (!match) return null;
  const aces = [...match[2].matchAll(/\(([^)]*)\)/g)].map(([, ace]) => {
    const fields = ace.split(';');
    return { type: fields[0], flags: fields[1] || '', mask: fields[2] || '', sid: resolveSid(fields[5] || ''), raw: fields[5] || '' };
  });
  return Object.assign(aces, { protected: match[1].includes('P'), nullDacl: false });
}

// Every object of an `icacls <path> /save <file> /t` dump: [{ name, aces }].
export function parseSavedDacls(text) {
  const lines = String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/);
  const objects = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    if (!lines[i] && !lines[i + 1]) continue;
    objects.push({ name: lines[i], aces: parseSavedDacl(lines[i + 1]) });
  }
  return objects;
}

// A mask that grants at most READ_CONTROL and SYNCHRONIZE (hex, or the SDDL right "RC").
const READ_CONTROL = 0x20000, SYNCHRONIZE = 0x100000;
export function limitedMask(mask) {
  const value = String(mask || '');
  if (/^0x[0-9a-f]+$/i.test(value)) return (Number.parseInt(value, 16) & ~(READ_CONTROL | SYNCHRONIZE)) === 0;
  return value === 'RC';
}
const limitedOwnerRights = ace => ace.type === 'A' && ace.sid === OWNER_RIGHTS_SID && limitedMask(ace.mask);
// An inherit-only ACE ("IO") does not apply to the object itself, so it never counts as a required grant
// (Codex review of #117).
const effective = ace => !/IO/.test(ace.flags || '');
// A named (derived) capability SID; package SIDs and the well-known capabilities are foreign.
const derivedCapability = sid => typeof sid === 'string' && /^S-1-15-3-1024-\d+(?:-\d+)+$/.test(sid);
const FILE_ALL_ACCESS = 0x1f01ff;
// A mask that grants full control (SDDL "FA", or every FILE_ALL_ACCESS bit).
export function fullMask(mask) {
  const value = String(mask || '');
  if (/^0x[0-9a-f]+$/i.test(value)) return (Number.parseInt(value, 16) & FILE_ALL_ACCESS) === FILE_ALL_ACCESS;
  return value === 'FA';
}

// Whether one descendant's DACL is clean. Allowed are only allow entries of the user, SYSTEM,
// Administrators, derived capability SIDs and a limited OWNER RIGHTS entry. The DACL must also give the
// user full control (Codex review of #117: a read-only grant would leave the backend unable to write its
// own files) and limit the owner; for an unprotected DACL both come from the root by inheritance.
export function cleanDescendant(aces, userSid) {
  if (!aces || aces.nullDacl) return false;
  const allowed = new Set([userSid, SYSTEM_SID, ADMINISTRATORS_SID]);
  const fine = ace => limitedOwnerRights(ace) || (ace.type === 'A' && (allowed.has(ace.sid) || derivedCapability(ace.sid)));
  if (!aces.every(fine)) return false;
  // Every descendant, protected or not, must give the user full control and limit the owner (inherited or
  // explicit): an empty DACL ("D:") denies everyone and passes every other check (Codex review of #117).
  return aces.some(ace => ace.type === 'A' && ace.sid === userSid && fullMask(ace.mask) && effective(ace)) && aces.some(ace => limitedOwnerRights(ace) && effective(ace));
}

// Descendants to reset: every object whose DACL is unreadable or not clean. Resetting (icacls /reset)
// replaces the whole DACL with the one inherited from the root, so no SID has to be resolved; a
// removal by SID fails for every orphaned SID with ERROR_NONE_MAPPED (exit 1332; native PC check).
export function treeFindings(objects, userSid) {
  const repair = objects.filter(({ aces }) => !cleanDescendant(aces, userSid)).map(({ name }) => name);
  return { repair, ok: repair.length === 0 };
}

// What still has to go: every entry that is not an allow entry of an allowed SID, and whether the
// DACL is protected and holds exactly the allowed allow entries.
export function daclFindings(aces, userSid) {
  const allowed = new Set([userSid, SYSTEM_SID, ADMINISTRATORS_SID]);
  const extra = aces.filter(ace => !(ace.type === 'A' && allowed.has(ace.sid)) && !limitedOwnerRights(ace));
  const complete = [...allowed].every(sid => aces.some(ace => ace.type === 'A' && ace.sid === sid && effective(ace))) && aces.some(ace => limitedOwnerRights(ace) && effective(ace));
  return { extra, ok: !aces.nullDacl && extra.length === 0 && complete };
}

export function icaclsGrant(target, userSid) {
  if (!SID.test(String(userSid))) throw Object.assign(new Error('ACL_USER_SID_INVALID'), { code: 'ACL_USER_SID_INVALID' });
  const full = sid => `*${sid}:(OI)(CI)F`;
  return [target, '/inheritance:r', '/grant:r', full(userSid), full(SYSTEM_SID), full(ADMINISTRATORS_SID), `*${OWNER_RIGHTS_SID}:(OI)(CI)(S)`, '/q'];
}

// The exact root DACL as SDDL, written with icacls /restore when other entries remain after the grant.
// /restore sets the stored DACL as a whole and resolves no SID, so orphaned SIDs cannot stop it.
export function rootSddl(userSid) {
  if (!SID.test(String(userSid))) throw Object.assign(new Error('ACL_USER_SID_INVALID'), { code: 'ACL_USER_SID_INVALID' });
  return `D:PAI(A;OICI;FA;;;${userSid})(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;0x100000;;;OW)`;
}

// The entries of one directory: { name, dir, link, hardLinked }. A symbolic link or junction (lstat) is
// never a directory to descend into (native PC check: a junction led the old /t pass outside the data
// root). A file with more than one name (NTFS hard link) shares its security descriptor with a name that
// may lie outside the data root, so it is never reset (Codex review of #117).
export async function listDirEntries(dir) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  return Promise.all(entries.map(async entry => {
    const stat = await fs.lstat(path.join(dir, entry.name));
    const link = stat.isSymbolicLink(), isDir = stat.isDirectory() && !link;
    return { name: entry.name, dir: isDir, link, hardLinked: !isDir && !link && stat.nlink > 1 };
  }));
}

// Every real directory below and including the root that has entries, and the paths of hard-linked
// files; links are not followed. There is no size cap: a cap would leave the rest of the tree unchecked.
export async function walkDataTree(root, listDir = listDirEntries, join = path.win32.join) {
  const dirs = [], hardLinked = new Set();
  const queue = [root];
  while (queue.length) {
    const dir = queue.shift();
    const entries = await listDir(dir);
    if (entries.length) dirs.push(dir);
    for (const entry of entries) {
      if (entry.dir && !entry.link) queue.push(join(dir, entry.name));
      if (entry.hardLinked) hardLinked.add(join(dir, entry.name).toLowerCase());
    }
  }
  return { dirs, hardLinked };
}

// Runs fn over items with at most `limit` calls at a time; results keep the order of items.
async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const index = next++; results[index] = await fn(items[index]); }
  }));
  return results;
}

// Whether the data root may be restricted: Windows, the desktop app (or COD4X_DATA_ACL=restrict), never
// switched off (COD4X_DATA_ACL=off), and never a drive root.
export function shouldRestrict({ platform, dataRoot, desktop, setting }) {
  if (platform !== 'win32' || setting === 'off') return false;
  if (!desktop && setting !== 'restrict') return false;
  const resolved = path.win32.resolve(String(dataRoot || ''));
  return Boolean(dataRoot) && path.win32.parse(resolved).root.toLowerCase() !== resolved.toLowerCase();
}

// A tool's exit code (number) or a system error code; never a message or a path.
const failureCode = error => (typeof error?.code === 'number' ? `ACL_TOOL_EXIT_${error.code}` : String(error?.code || 'ACL_FAILED')).slice(0, 32);

function context({ dataRoot, systemRoot, run, readSaved, writeSaved, tempDir }) {
  const tool = name => path.win32.join(systemRoot, 'System32', name);
  const options = { windowsHide: true, timeout: 15000 };
  const target = path.win32.resolve(dataRoot);
  const tempFile = () => path.join(tempDir, `cod4x-acl-${process.pid}-${crypto.randomBytes(6).toString('hex')}.txt`);
  const save = async (args, parse) => {
    const saved = tempFile();
    try { await run(tool('icacls.exe'), [args[0], '/save', saved, ...args.slice(1)], options); return parse(await readSaved(saved)); }
    finally { await fs.rm(saved, { force: true }).catch(() => {}); }
  };
  const restore = async (directory, name, sddl) => {
    const file = tempFile();
    try { await writeSaved(file, `\uFEFF${name}\r\n${sddl}\r\n`); await run(tool('icacls.exe'), [directory, '/restore', file, '/q'], options); }
    finally { await fs.rm(file, { force: true }).catch(() => {}); }
  };
  const userSid = async () => parseWhoamiSid((await run(tool('whoami.exe'), ['/user', '/fo', 'csv', '/nh'], options)).stdout);
  return { tool, options, target, save, restore, userSid };
}
const DEFAULTS = () => ({ platform: process.platform, setting: process.env.COD4X_DATA_ACL, systemRoot: process.env.SystemRoot || 'C:\\Windows', run: promisify(execFile), readSaved: file => fs.readFile(file, 'utf16le'), writeSaved: (file, text) => fs.writeFile(file, text, { encoding: 'utf16le', mode: 0o600 }), tempDir: os.tmpdir() });

// Returns { applied, reason }; never throws, so a missing tool or a denied change does not stop the app.
export async function restrictWindowsDataRoot(input = {}) {
  const { dataRoot, desktop, platform, setting, run, ...rest } = { ...DEFAULTS(), ...input };
  if (!shouldRestrict({ platform, dataRoot, desktop, setting })) return { applied: false, reason: 'SKIPPED' };
  const { tool, options, target, save, restore, userSid } = context({ dataRoot, run, ...rest });
  const readDacl = () => save([target, '/q'], parseSavedDacl);
  try {
    const sid = await userSid();
    if (!sid) return { applied: false, reason: 'ACL_USER_SID_UNKNOWN' };
    await run(tool('icacls.exe'), icaclsGrant(target, sid), options);
    const before = await readDacl();
    if (!before) return { applied: false, reason: 'ACL_UNREADABLE' };
    if (daclFindings(before, sid).ok) return { applied: true, reason: null };
    // Other entries remain (also orphaned or unknown SIDs): write the exact DACL as a whole.
    await restore(path.win32.dirname(target), path.win32.basename(target), rootSddl(sid));
    const after = await readDacl();
    return after && daclFindings(after, sid).ok ? { applied: true, reason: null } : { applied: false, reason: 'ACL_VERIFY_FAILED' };
  } catch (error) {
    return { applied: false, reason: failureCode(error) };
  }
}

// Second pass over the existing files and folders below the root; same result shape, never throws.
// The tree is walked here (links are never followed) and each directory's own entries are read with
// icacls <dir>\* /save /l, so no object outside the data root is ever listed or changed. Directories are
// read and objects reset four at a time, so a larger profile still starts in time (Codex review of #117).
export async function restrictWindowsDataTree(input = {}) {
  const { dataRoot, desktop, platform, setting, run, ...rest } = { ...DEFAULTS(), ...input };
  if (!shouldRestrict({ platform, dataRoot, desktop, setting })) return { applied: false, reason: 'SKIPPED' };
  const { tool, options, target, save, userSid } = context({ dataRoot, run, ...rest });
  try {
    const { dirs, hardLinked } = await walkDataTree(target, input.listDir || listDirEntries);
    if (!dirs.length) return { applied: true, reason: null };
    const sid = await userSid();
    if (!sid) return { applied: false, reason: 'ACL_USER_SID_UNKNOWN' };
    const readDir = async dir => (await save([path.win32.join(dir, '*'), '/l', '/q'], parseSavedDacls)).map(({ name, aces }) => {
      // Each name is one entry of this directory; anything else is never touched.
      if (!name || /[\\/]/.test(name) || name === '.' || name === '..') throw Object.assign(new Error('ACL_PATH_INVALID'), { code: 'ACL_PATH_INVALID' });
      return { name: path.win32.join(dir, name), aces };
    });
    const readTree = async () => (await mapLimit(dirs, 4, readDir)).flat();
    const first = treeFindings(await readTree(), sid);
    const shared = name => hardLinked.has(name.toLowerCase());
    await mapLimit(first.repair.filter(name => !shared(name)), 4, object => run(tool('icacls.exe'), [object, '/reset', '/l', '/q'], options));
    if (first.ok) return { applied: true, reason: null };
    const after = treeFindings(await readTree(), sid);
    if (after.ok) return { applied: true, reason: null };
    return { applied: false, reason: after.repair.every(shared) ? 'ACL_HARDLINK_SKIPPED' : 'ACL_VERIFY_FAILED' };
  } catch (error) {
    return { applied: false, reason: failureCode(error) };
  }
}
