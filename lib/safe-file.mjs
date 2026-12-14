import fs from 'node:fs/promises';

// One way to read a file that must be a plain file: open it first, then check that the file we hold is a
// regular file and is the very file the path names now (no symlink, same device and inode, optionally one
// link only). Checking the path first and opening it afterwards left a gap for a swap in between.
// Errors: ENOENT etc. from the open, UNSAFE_FILE (not a plain file, replaced, linked, refused by check),
// FILE_TOO_LARGE.
const NOFOLLOW = fs.constants.O_NOFOLLOW ?? 0;
const fail = code => Object.assign(new Error(code), { code });

// allowLink: the path may be a symlink to a plain file (a core executable); check: extra test on the opened stats.
export async function openRegular(file, { maxBytes = Infinity, singleLink = false, allowLink = false, check = null } = {}) {
  const handle = await fs.open(file, fs.constants.O_RDONLY | (allowLink ? 0 : NOFOLLOW));
  try {
    const opened = await handle.stat();
    if (!opened.isFile() || (singleLink && opened.nlink !== 1) || (check && !check(opened))) throw fail('UNSAFE_FILE');
    if (!allowLink) {
      const named = await fs.lstat(file);
      if (named.isSymbolicLink() || named.dev !== opened.dev || named.ino !== opened.ino) throw fail('UNSAFE_FILE');
    }
    if (opened.size > maxBytes) throw fail('FILE_TOO_LARGE');
    return { handle, stats: opened };
  } catch (error) { await handle.close().catch(() => {}); throw error; }
}

// The whole file as a Buffer.
export async function readRegular(file, options = {}) {
  const { handle } = await openRegular(file, options);
  try {
    const bytes = await handle.readFile();
    if (bytes.length > (options.maxBytes ?? Infinity)) throw fail('FILE_TOO_LARGE');
    return bytes;
  } finally { await handle.close().catch(() => {}); }
}
