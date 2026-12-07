'use strict';
const fs = require('node:fs/promises');

// Phase J (native Windows run): a virus scanner or the indexer can hold the fresh file for a
// moment, and the atomic rename then fails with EPERM/EACCES/EBUSY. Windows only; the rename itself
// stays atomic, and any other error (or one that outlasts the time budget) is thrown.
// Phase J: first seen on the vault, then on B3 plugin code (restore guard); now used by every
// write-to-temporary-then-rename in lib/, installer-server.mjs and electron-main.cjs. CommonJS, so the
// Electron main process can require it; lib/atomic-rename.mjs re-exports it for the ES modules.
// Native test run on main c302734: the old fixed schedule (7 waits, about 0.7 s in total) was too short,
// the B3 plugin write still failed with EPERM in 2 of 6 runs. The retry now runs on a time budget
// (default 10 s) with an exponential backoff capped at 500 ms, in the spirit of graceful-fs, which npm
// uses for the same Windows problem (it retries EACCES/EPERM/EBUSY renames for up to 60 s).
const RENAME_BUSY = new Set(['EPERM', 'EACCES', 'EBUSY']);
const RENAME_RETRY_BUDGET_MS = 10_000;
const RENAME_RETRY_MAX_DELAY_MS = 500;

function renameRetryDelay(attempt) {
  return Math.min(25 * 2 ** (attempt - 1), RENAME_RETRY_MAX_DELAY_MS);
}

async function permanentlyBlocked(target, stat) {
  try {
    const info = await stat(target);
    return info.isDirectory() || (info.mode & 0o200) === 0;
  } catch { return false; }
}

async function renameWithRetry(from, to, {
  platform = process.platform,
  rename = (a, b) => fs.rename(a, b),
  wait = ms => new Promise(resolve => setTimeout(resolve, ms)),
  now = () => Date.now(),
  budgetMs = RENAME_RETRY_BUDGET_MS,
  attempts = Infinity,
  stat = target => fs.stat(target)
} = {}) {
  const start = now();
  let waited = 0;
  for (let attempt = 1; ; attempt++) {
    try { return await rename(from, to); }
    catch (error) {
      if (platform !== 'win32' || !RENAME_BUSY.has(error.code) || attempt >= attempts) throw error;
      // Windows also answers EPERM for a target that can never be replaced: a directory or a read-only
      // file. Waiting does not help there, so fail at once instead of holding the caller for the budget.
      if (await permanentlyBlocked(to, stat)) throw error;
      const delay = renameRetryDelay(attempt);
      // Elapsed time counts the slower of the clock and the planned waits, so an injected wait that
      // returns at once still ends the loop.
      if (Math.max(now() - start, waited) + delay > budgetMs) throw error;
      await wait(delay);
      waited += delay;
    }
  }
}

module.exports = { renameWithRetry, renameRetryDelay, RENAME_RETRY_BUDGET_MS, RENAME_RETRY_MAX_DELAY_MS };
