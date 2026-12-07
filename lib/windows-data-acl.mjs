import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

// Native security check 2026-12-07 (low finding 5): on Windows the app set no access rules of its own.
// Under %APPDATA% the profile's rules protect the data, but started with --user-data-dir in a shared
// folder, the vault, the user file and the logs inherited that folder's rules. The desktop app now
// gives its data root an explicit, protected ACL: full control for the current user, SYSTEM and the
// Administrators group, nothing inherited, and no entries for the broad groups. Children inherit it.
// Chosen over a warning because it closes the gap without asking anything of the user; icacls ships
// with every Windows, and the well-known SIDs avoid localised group names.

export const SYSTEM_SID = 'S-1-5-18';
export const ADMINISTRATORS_SID = 'S-1-5-32-544';
// Everyone, Authenticated Users, Users, Interactive, Guests: explicit entries for them are removed.
export const BROAD_SIDS = Object.freeze(['S-1-1-0', 'S-1-5-11', 'S-1-5-32-545', 'S-1-5-4', 'S-1-5-32-546']);
const SID = /^S-1-\d+(?:-\d+){1,14}$/;

// The SID of the current user from `whoami /user /fo csv /nh` ("DOMAIN\\user","S-1-5-21-...").
export function parseWhoamiSid(output) {
  const match = /"(S-1-[0-9-]+)"\s*$/m.exec(String(output || ''));
  return match && SID.test(match[1]) ? match[1] : null;
}

export function icaclsCommands(target, userSid) {
  if (!SID.test(String(userSid))) throw Object.assign(new Error('ACL_USER_SID_INVALID'), { code: 'ACL_USER_SID_INVALID' });
  const full = sid => `*${sid}:(OI)(CI)F`;
  return [
    [target, '/inheritance:r', '/grant:r', full(userSid), full(SYSTEM_SID), full(ADMINISTRATORS_SID), '/q'],
    [target, '/remove:g', ...BROAD_SIDS.map(sid => `*${sid}`), '/q'],
  ];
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
export async function restrictWindowsDataRoot({ dataRoot, desktop, platform = process.platform, setting = process.env.COD4X_DATA_ACL, systemRoot = process.env.SystemRoot || 'C:\\Windows', run = promisify(execFile) } = {}) {
  if (!shouldRestrict({ platform, dataRoot, desktop, setting })) return { applied: false, reason: 'SKIPPED' };
  const tool = name => path.win32.join(systemRoot, 'System32', name);
  const options = { windowsHide: true, timeout: 15000 };
  try {
    const { stdout } = await run(tool('whoami.exe'), ['/user', '/fo', 'csv', '/nh'], options);
    const sid = parseWhoamiSid(stdout);
    if (!sid) return { applied: false, reason: 'ACL_USER_SID_UNKNOWN' };
    for (const args of icaclsCommands(path.win32.resolve(dataRoot), sid)) await run(tool('icacls.exe'), args, options);
    return { applied: true, reason: null };
  } catch (error) {
    return { applied: false, reason: String(error?.code || 'ACL_FAILED').slice(0, 32) };
  }
}
