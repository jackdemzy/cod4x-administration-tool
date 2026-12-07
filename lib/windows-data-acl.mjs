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
// entries to inherit from their parent, removes every foreign SID from the whole tree and verifies again.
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
// - Every tree command uses /L, so a symbolic link or junction below the root is read, reset and
//   cleaned as the link itself and its target outside the data root is never changed.

export const SYSTEM_SID = 'S-1-5-18';
export const ADMINISTRATORS_SID = 'S-1-5-32-544';
export const OWNER_RIGHTS_SID = 'S-1-3-4';
const SID = /^S-1-\d+(?:-\d+){1,14}$/;
// SDDL aliases icacls may print instead of a SID (MS-DTYP 2.4.2.4); an unknown alias fails the check.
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
    return { type: fields[0], mask: fields[2] || '', sid: resolveSid(fields[5] || ''), raw: fields[5] || '' };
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
// A named (derived) capability SID; package SIDs and the well-known capabilities are foreign.
const derivedCapability = sid => typeof sid === 'string' && /^S-1-15-3-1024-\d+(?:-\d+)+$/.test(sid);
// Foreign entries on the descendants: anything but the user, SYSTEM, Administrators, a limited OWNER
// RIGHTS entry and derived capability SIDs.
export function treeFindings(objects, userSid) {
  const allowed = new Set([userSid, SYSTEM_SID, ADMINISTRATORS_SID]);
  const extra = [], unknown = [], repair = [];
  let unreadable = 0;
  for (const { name, aces } of objects) {
    if (!aces) { unreadable++; continue; }
    // A null DACL (everyone), or a protected DACL without a grant for the user (the app could lose its
    // own file once foreign entries go) or without the limited OWNER RIGHTS entry, is reset to inherit
    // from its parent (Codex review of #117).
    const complete = aces.some(ace => ace.type === 'A' && ace.sid === userSid) && aces.some(limitedOwnerRights);
    if (aces.nullDacl || (aces.protected && !complete)) repair.push(name);
    for (const ace of aces) {
      if (!ace.sid) unknown.push(ace.raw);
      else if (ace.sid === OWNER_RIGHTS_SID ? !limitedOwnerRights(ace) : !allowed.has(ace.sid) && !derivedCapability(ace.sid)) extra.push(ace);
    }
  }
  return { extra, unknown, repair, unreadable, ok: !extra.length && !unknown.length && !repair.length && !unreadable };
}

// What still has to go: every entry that is not an allow entry of an allowed SID, and whether the
// DACL is protected and holds exactly the allowed allow entries.
export function daclFindings(aces, userSid) {
  const allowed = new Set([userSid, SYSTEM_SID, ADMINISTRATORS_SID]);
  const extra = aces.filter(ace => !(ace.type === 'A' && allowed.has(ace.sid)) && !limitedOwnerRights(ace));
  const complete = [...allowed].every(sid => aces.some(ace => ace.type === 'A' && ace.sid === sid)) && aces.some(limitedOwnerRights);
  return { extra, unknown: extra.filter(ace => !ace.sid).map(ace => ace.raw), ok: extra.length === 0 && complete };
}

export function icaclsGrant(target, userSid) {
  if (!SID.test(String(userSid))) throw Object.assign(new Error('ACL_USER_SID_INVALID'), { code: 'ACL_USER_SID_INVALID' });
  const full = sid => `*${sid}:(OI)(CI)F`;
  return [target, '/inheritance:r', '/grant:r', full(userSid), full(SYSTEM_SID), full(ADMINISTRATORS_SID), `*${OWNER_RIGHTS_SID}:(OI)(CI)(S)`, '/q'];
}

export function icaclsRemove(target, extra, tree = false) {
  const grants = [...new Set(extra.filter(ace => ace.sid && ace.type !== 'D').map(ace => `*${ace.sid}`))];
  const denies = [...new Set(extra.filter(ace => ace.sid && ace.type === 'D').map(ace => `*${ace.sid}`))];
  const tail = tree ? ['/t', '/c', '/l', '/q'] : ['/q'];
  return [...(grants.length ? [[target, '/remove:g', ...grants, ...tail]] : []), ...(denies.length ? [[target, '/remove:d', ...denies, ...tail]] : [])];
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

function context({ dataRoot, systemRoot, run, readSaved, tempDir }) {
  const tool = name => path.win32.join(systemRoot, 'System32', name);
  const options = { windowsHide: true, timeout: 15000 };
  const target = path.win32.resolve(dataRoot);
  const save = async (args, parse, timeout = options.timeout) => {
    const saved = path.join(tempDir, `cod4x-acl-${process.pid}-${crypto.randomBytes(6).toString('hex')}.txt`);
    try { await run(tool('icacls.exe'), [args[0], '/save', saved, ...args.slice(1)], { ...options, timeout }); return parse(await readSaved(saved)); }
    finally { await fs.rm(saved, { force: true }).catch(() => {}); }
  };
  const userSid = async () => parseWhoamiSid((await run(tool('whoami.exe'), ['/user', '/fo', 'csv', '/nh'], options)).stdout);
  return { tool, options, target, save, userSid };
}
const DEFAULTS = () => ({ platform: process.platform, setting: process.env.COD4X_DATA_ACL, systemRoot: process.env.SystemRoot || 'C:\\Windows', run: promisify(execFile), readSaved: file => fs.readFile(file, 'utf16le'), tempDir: os.tmpdir() });

// Returns { applied, reason }; never throws, so a missing tool or a denied change does not stop the app.
export async function restrictWindowsDataRoot(input = {}) {
  const { dataRoot, desktop, platform, setting, run, ...rest } = { ...DEFAULTS(), ...input };
  if (!shouldRestrict({ platform, dataRoot, desktop, setting })) return { applied: false, reason: 'SKIPPED' };
  const { tool, options, target, save, userSid } = context({ dataRoot, run, ...rest });
  const readDacl = () => save([target, '/q'], parseSavedDacl);
  try {
    const sid = await userSid();
    if (!sid) return { applied: false, reason: 'ACL_USER_SID_UNKNOWN' };
    await run(tool('icacls.exe'), icaclsGrant(target, sid), options);
    const before = await readDacl();
    if (!before) return { applied: false, reason: 'ACL_UNREADABLE' };
    const first = daclFindings(before, sid);
    if (first.unknown.length) return { applied: false, reason: 'ACL_UNKNOWN_ENTRY' };
    for (const args of icaclsRemove(target, first.extra)) await run(tool('icacls.exe'), args, options);
    const after = first.extra.length ? await readDacl() : before;
    return after && daclFindings(after, sid).ok ? { applied: true, reason: null } : { applied: false, reason: 'ACL_VERIFY_FAILED' };
  } catch (error) {
    return { applied: false, reason: failureCode(error) };
  }
}

// Second pass over the existing files and folders below the root; same result shape, never throws.
export async function restrictWindowsDataTree(input = {}) {
  const { dataRoot, desktop, platform, setting, run, ...rest } = { ...DEFAULTS(), ...input };
  if (!shouldRestrict({ platform, dataRoot, desktop, setting })) return { applied: false, reason: 'SKIPPED' };
  const { tool, options, target, save, userSid } = context({ dataRoot, run, ...rest });
  const children = path.win32.join(target, '*');
  // The backend waits for this pass before it listens, and the window waits about 20 s for the backend.
  const treeTimeout = 15000;
  try {
    if (!(await (input.listChildren || (dir => fs.readdir(dir)))(target)).length) return { applied: true, reason: null };
    const sid = await userSid();
    if (!sid) return { applied: false, reason: 'ACL_USER_SID_UNKNOWN' };
    const readTree = () => save([children, '/t', '/c', '/l', '/q'], parseSavedDacls, treeTimeout);
    const before = await readTree();
    if (!before) return { applied: false, reason: 'ACL_UNREADABLE' };
    const first = treeFindings(before, sid);
    if (first.unknown.length) return { applied: false, reason: 'ACL_UNKNOWN_ENTRY' };
    for (const name of first.repair) {
      const object = path.win32.resolve(target, name);
      if (!object.toLowerCase().startsWith(`${target.toLowerCase()}\\`)) return { applied: false, reason: 'ACL_PATH_INVALID' };
      await run(tool('icacls.exe'), [object, '/reset', '/l', '/q'], options);
    }
    for (const args of icaclsRemove(children, first.extra, true)) await run(tool('icacls.exe'), args, { ...options, timeout: treeTimeout });
    const after = first.extra.length || first.repair.length ? await readTree() : before;
    return after && treeFindings(after, sid).ok ? { applied: true, reason: null } : { applied: false, reason: 'ACL_VERIFY_FAILED' };
  } catch (error) {
    return { applied: false, reason: failureCode(error) };
  }
}
