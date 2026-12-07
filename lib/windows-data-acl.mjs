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

export const SYSTEM_SID = 'S-1-5-18';
export const ADMINISTRATORS_SID = 'S-1-5-32-544';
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
export function parseSavedDacl(text) {
  const match = /D:[A-Z]*((?:\([^)]*\))*)/.exec(String(text || '').replace(/^\uFEFF/, ''));
  if (!match) return null;
  return [...match[1].matchAll(/\(([^)]*)\)/g)].map(([, ace]) => {
    const fields = ace.split(';');
    return { type: fields[0], sid: resolveSid(fields[5] || ''), raw: fields[5] || '' };
  });
}

// What still has to go: every entry that is not an allow entry of an allowed SID, and whether the
// DACL is protected and holds exactly the allowed allow entries.
export function daclFindings(aces, userSid) {
  const allowed = new Set([userSid, SYSTEM_SID, ADMINISTRATORS_SID]);
  const extra = aces.filter(ace => !(ace.type === 'A' && allowed.has(ace.sid)));
  return { extra, unknown: extra.filter(ace => !ace.sid).map(ace => ace.raw), ok: extra.length === 0 && [...allowed].every(sid => aces.some(ace => ace.type === 'A' && ace.sid === sid)) };
}

export function icaclsGrant(target, userSid) {
  if (!SID.test(String(userSid))) throw Object.assign(new Error('ACL_USER_SID_INVALID'), { code: 'ACL_USER_SID_INVALID' });
  const full = sid => `*${sid}:(OI)(CI)F`;
  return [target, '/inheritance:r', '/grant:r', full(userSid), full(SYSTEM_SID), full(ADMINISTRATORS_SID), '/q'];
}

export function icaclsRemove(target, extra) {
  const grants = [...new Set(extra.filter(ace => ace.sid && ace.type !== 'D').map(ace => `*${ace.sid}`))];
  const denies = [...new Set(extra.filter(ace => ace.sid && ace.type === 'D').map(ace => `*${ace.sid}`))];
  return [...(grants.length ? [[target, '/remove:g', ...grants, '/q']] : []), ...(denies.length ? [[target, '/remove:d', ...denies, '/q']] : [])];
}

// Whether the data root may be restricted: Windows, the desktop app (or COD4X_DATA_ACL=restrict), never
// switched off (COD4X_DATA_ACL=off), and never a drive root.
export function shouldRestrict({ platform, dataRoot, desktop, setting }) {
  if (platform !== 'win32' || setting === 'off') return false;
  if (!desktop && setting !== 'restrict') return false;
  const resolved = path.win32.resolve(String(dataRoot || ''));
  return Boolean(dataRoot) && path.win32.parse(resolved).root.toLowerCase() !== resolved.toLowerCase();
}

// Returns { applied, reason }; never throws, so a missing tool or a denied change does not stop the app.
export async function restrictWindowsDataRoot({ dataRoot, desktop, platform = process.platform, setting = process.env.COD4X_DATA_ACL, systemRoot = process.env.SystemRoot || 'C:\\Windows', run = promisify(execFile), readSaved = file => fs.readFile(file, 'utf16le'), tempDir = os.tmpdir() } = {}) {
  if (!shouldRestrict({ platform, dataRoot, desktop, setting })) return { applied: false, reason: 'SKIPPED' };
  const tool = name => path.win32.join(systemRoot, 'System32', name);
  const options = { windowsHide: true, timeout: 15000 };
  const target = path.win32.resolve(dataRoot);
  const saved = path.join(tempDir, `cod4x-acl-${process.pid}-${crypto.randomBytes(6).toString('hex')}.txt`);
  const readDacl = async () => {
    try { await run(tool('icacls.exe'), [target, '/save', saved, '/q'], options); return parseSavedDacl(await readSaved(saved)); }
    finally { await fs.rm(saved, { force: true }).catch(() => {}); }
  };
  try {
    const { stdout } = await run(tool('whoami.exe'), ['/user', '/fo', 'csv', '/nh'], options);
    const sid = parseWhoamiSid(stdout);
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
    return { applied: false, reason: String(error?.code || 'ACL_FAILED').slice(0, 32) };
  }
}
