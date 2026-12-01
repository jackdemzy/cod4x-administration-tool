import fs from 'node:fs/promises';
import path from 'node:path';
import { redactAuthCommands } from './runtime-secret-redaction.mjs';

const LIMIT = 64 * 1024;
const samePath = (a, b) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
// Read a bounded, fresh snapshot on API polling. Never mix file output with stdout.
// Only current vanilla instance homes are supported; no user-supplied log filename.
// `inspect` sees the unredacted tail internally; only its return value leaves.
export async function readInstanceConsoleLog(homePath, { inspect = null } = {}) {
  const result = { source: 'qconsole.log', status: 'waiting', text: '', truncated: false };
  if (typeof homePath !== 'string' || !path.isAbsolute(homePath)) return { ...result, status: 'blocked' };
  const home = path.resolve(homePath);
  const folder = path.join(home, 'main');
  const file = path.join(folder, 'qconsole.log');
  let handle;
  try {
    for (const target of [home, folder, file]) {
      const stat = await fs.lstat(target);
      if (stat.isSymbolicLink() || !samePath(await fs.realpath(target), target)) throw new Error('Console path alias blocked');
      if (target === file ? (!stat.isFile() || stat.nlink > 1) : !stat.isDirectory()) throw new Error('Invalid console file');
    }
    const before = await fs.lstat(file);
    handle = await fs.open(file, 'r');
    const opened = await handle.stat();
    if (!opened.isFile() || opened.nlink > 1 || before.dev !== opened.dev || before.ino !== opened.ino) throw new Error('Console file changed while opening');
    const start = Math.max(0, opened.size - LIMIT);
    const buffer = Buffer.alloc(Math.min(LIMIT, opened.size));
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, start);
    // Recheck aliases after the read and do not expose a file redirected during it.
    for (const target of [home, folder, file]) {
      if ((await fs.lstat(target)).isSymbolicLink() || !samePath(await fs.realpath(target), target)) throw new Error('Console path changed');
    }
    const after = await fs.lstat(file);
    if (opened.dev !== after.dev || opened.ino !== after.ino) throw new Error('Console rotated during read');
    let retained = buffer.subarray(0, bytesRead);
    if (start > 0) {
      const firstNewline = retained.indexOf(10);
      retained = firstNewline < 0 ? Buffer.alloc(0) : retained.subarray(firstNewline + 1);
    }
    // Wait for complete lines to avoid split UTF-8 and partial secret labels.
    retained = retained.subarray(0, retained.lastIndexOf(10) + 1);
    const inspection = typeof inspect === 'function' ? inspect(retained.toString('utf8')) : undefined;
    let text = retained.toString('utf8').split(/(?<=\n)/).map(line =>
      /(?:password|passwd|rcon[_ -]?password|(?:master|auth|api|server)[_ -]?token|api[_ -]?key|secret|authorization)/i.test(line) ? '[sensitive log line hidden]\n' : redactAuthCommands(line)
    ).join('');
    // Redaction placeholders can be longer than input; enforce the bound again.
    let truncated = start > 0;
    if (Buffer.byteLength(text) > LIMIT) {
      const tail = Buffer.from(text).subarray(-LIMIT);
      text = tail.subarray(tail.indexOf(10) + 1).toString('utf8');
      truncated = true;
    }
    return { ...result, status: 'available', text, truncated, ...(inspection === undefined ? {} : { inspection }) };
  } catch (error) {
    return { ...result, status: error.code === 'ENOENT' ? 'waiting' : 'blocked' };
  } finally { if (handle) await handle.close(); }
}

const SEARCH_LIMIT = 4 * 1024 * 1024;
async function consoleFile(homePath) {
  if (typeof homePath !== 'string' || !path.isAbsolute(homePath)) return null;
  const home = path.resolve(homePath), folder = path.join(home, 'main'), file = path.join(folder, 'qconsole.log');
  for (const target of [home, folder, file]) {
    const stat = await fs.lstat(target);
    if (stat.isSymbolicLink() || !samePath(await fs.realpath(target), target)) throw new Error('Console path alias blocked');
    if (target === file ? (!stat.isFile() || stat.nlink > 1) : !stat.isDirectory()) throw new Error('Invalid console file');
  }
  return file;
}

// Size of qconsole.log now (0 when there is none yet): the start of what the next run appends.
export async function consoleLogSize(homePath) {
  try { const file = await consoleFile(homePath); return file ? (await fs.stat(file)).size : 0; } catch { return 0; }
}

// Whether `needle` appears in what was appended to qconsole.log since `from`, read up to 4 MiB, independent
// of the 64 KiB tail the UI shows (Phase J: the Windows core confirms the launch file only in this log).
// Internal check only: nothing read here leaves this function.
export async function consoleLogIncludes(homePath, needle, { from = 0 } = {}) {
  let handle;
  try {
    const file = await consoleFile(homePath);
    if (!file) return false;
    handle = await fs.open(file, 'r');
    const { size } = await handle.stat();
    const start = size < from ? 0 : from; // rotated or truncated since: read it from the beginning
    const buffer = Buffer.alloc(Math.min(SEARCH_LIMIT, size - start));
    let filled = 0;
    while (filled < buffer.length) {
      const { bytesRead } = await handle.read(buffer, filled, buffer.length - filled, start + filled);
      if (!bytesRead) break;
      filled += bytesRead;
    }
    return buffer.subarray(0, filled).includes(Buffer.from(needle, 'utf8'));
  } catch { return false; } finally { if (handle) await handle.close(); }
}
