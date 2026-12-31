import fs from 'node:fs/promises';
import { openRegular } from './safe-file.mjs';
import path from 'node:path';
import { redactAuthCommands } from './runtime-secret-redaction.mjs';

const LIMIT = 64 * 1024;
const samePath = (a, b) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
// Read a bounded, fresh snapshot on API polling. Never mix file output with stdout.
// The core writes it to the fs_game folder ("mods/<name>" of the instance), to main/ without a mod; no user-supplied log filename.
// `inspect` sees the unredacted tail internally; only its return value leaves.
const logSegments = fsGame => (fsGame ? fsGame.split('/') : ['main']);
// Every directory from the home down to the log folder, each checked for links.
const logFolders = (home, fsGame) => logSegments(fsGame).reduce((folders, segment) => [...folders, path.join(folders.at(-1), segment)], [home]);

export async function readInstanceConsoleLog(homePath, { inspect = null, fsGame = '' } = {}) {
  const result = { source: 'qconsole.log', status: 'waiting', text: '', truncated: false };
  if (typeof homePath !== 'string' || !path.isAbsolute(homePath)) return { ...result, status: 'blocked' };
  const home = path.resolve(homePath);
  const folders = logFolders(home, fsGame);
  const file = path.join(folders.at(-1), 'qconsole.log');
  let handle;
  try {
    for (const target of folders) {
      const stat = await fs.lstat(target);
      if (stat.isSymbolicLink() || !samePath(await fs.realpath(target), target) || !stat.isDirectory()) throw new Error('Console path alias blocked');
    }
    // The file is opened first and checked as the file we hold (plain, one link, still the path's file).
    const held = await openRegular(file, { singleLink: true });
    handle = held.handle;
    const opened = held.stats;
    if (!samePath(await fs.realpath(file), file)) throw new Error('Console path alias blocked');
    const start = Math.max(0, opened.size - LIMIT);
    const buffer = Buffer.alloc(Math.min(LIMIT, opened.size));
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, start);
    // Recheck aliases after the read and do not expose a file redirected during it.
    for (const target of [...folders, file]) {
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
async function consoleFile(homePath, fsGame) {
  if (typeof homePath !== 'string' || !path.isAbsolute(homePath)) return null;
  const folders = logFolders(path.resolve(homePath), fsGame), file = path.join(folders.at(-1), 'qconsole.log');
  for (const target of [...folders, file]) {
    const stat = await fs.lstat(target);
    if (stat.isSymbolicLink() || !samePath(await fs.realpath(target), target)) throw new Error('Console path alias blocked');
    if (target === file ? (!stat.isFile() || stat.nlink > 1) : !stat.isDirectory()) throw new Error('Invalid console file');
  }
  return file;
}

// Size of qconsole.log now (0 when there is none yet): the start of what the next run appends.
export async function consoleLogSize(homePath, { fsGame = '' } = {}) {
  try { const file = await consoleFile(homePath, fsGame); return file ? (await fs.stat(file)).size : 0; } catch { return 0; }
}

// Whether `needle` appears in what was appended to qconsole.log since `from`, read up to 4 MiB, independent
// of the 64 KiB tail the UI shows (Phase J: the Windows core confirms the launch file only in this log).
// Internal check only: nothing read here leaves this function.
export async function consoleLogIncludes(homePath, needle, { from = 0, fsGame = '' } = {}) {
  let handle;
  try {
    const file = await consoleFile(homePath, fsGame);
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
