import fs from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

// Shared process identity checks (PID reuse protection) for managed helper processes such as
// B3 and IW4MAdmin. Moved verbatim from lib/b3-runtime.mjs in Block 25.

// Linux: argv, owner and kernel start time from /proc (PID reuse protection).
export async function linuxProcessIdentity(pid, { readFile = fs.readFile } = {}) {
  try {
    const [cmdline, status, stat] = await Promise.all([readFile(`/proc/${pid}/cmdline`), readFile(`/proc/${pid}/status`, 'utf8'), readFile(`/proc/${pid}/stat`, 'utf8')]);
    const argv = cmdline.toString('utf8').split('\0').filter((value, index, all) => index < all.length - 1 || value);
    const uid = Number(/^Uid:\s+(\d+)/m.exec(status)?.[1]);
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    const zombie = fields[0] === 'Z';
    return { alive: !zombie, argv, uid, startTime: fields[19] || null };
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ESRCH') return { alive: false };
    return { alive: null, error: error.code || 'PROC_UNREADABLE' };
  }
}

export async function windowsProcessIdentity(pid, { execFileAsync = promisify(execFile) } = {}) {
  const command = `$ErrorActionPreference='Stop';$p=Get-CimInstance Win32_Process -Filter "ProcessId = ${Number(pid)}"; if($p){[Console]::Out.Write((@{found=$true;commandLine=$p.CommandLine;createdAt=$p.CreationDate.ToUniversalTime().ToString('o')}|ConvertTo-Json -Compress))}else{[Console]::Out.Write('{"found":false}')}`;
  try {
    const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], { windowsHide: true, timeout: 5000, maxBuffer: 1024 * 1024 });
    const data = JSON.parse(String(stdout || ''));
    return data.found ? { alive: true, commandLine: data.commandLine || '', startTime: data.createdAt || null } : { alive: false };
  } catch { return { alive: null, error: 'PROCESS_INSPECTION_FAILED' }; }
}

export function identityMatches(identity, expected, platform, uid) {
  if (!identity?.alive) return false;
  if (expected.startTime && identity.startTime !== expected.startTime) return false;
  if (platform === 'linux') return JSON.stringify(identity.argv) === JSON.stringify(expected.argv) && identity.uid === uid;
  const line = String(identity.commandLine || '').toLowerCase();
  return expected.argv.slice(1).every(argument => line.includes(String(argument).toLowerCase()));
}
