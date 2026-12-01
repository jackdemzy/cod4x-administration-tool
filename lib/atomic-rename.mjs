import fs from 'node:fs/promises';

// Phase J (native Windows run): a virus scanner or the indexer can hold the fresh vault file for a
// moment, and the atomic rename then fails with EPERM/EACCES/EBUSY. Windows only, a few short
// retries; the rename itself stays atomic, and any other error (or one that lasts) is thrown.
// Phase J: first seen on the vault, then on B3 plugin code (restore guard); now used by every
// write-to-temporary-then-rename in lib/.
const RENAME_BUSY = new Set(['EPERM', 'EACCES', 'EBUSY']);
export async function renameWithRetry(from, to, { platform = process.platform, rename = (a, b) => fs.rename(a, b), wait = ms => new Promise(resolve => setTimeout(resolve, ms)), attempts = 8 } = {}) {
  for (let attempt = 1; ; attempt++) {
    try { return await rename(from, to); }
    catch (error) {
      if (platform !== 'win32' || !RENAME_BUSY.has(error.code) || attempt >= attempts) throw error;
      await wait(25 * attempt);
    }
  }
}
