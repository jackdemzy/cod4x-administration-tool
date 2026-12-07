import fs from 'node:fs/promises';
import path from 'node:path';
import { renameWithRetry } from './atomic-rename.mjs';

// Native security check 2026-12-07 (low finding 4): the login and vault brakes lived only in memory,
// so a restart of the app lifted every lock. Their live entries (client|user keys and timestamps, no
// secrets) are kept in one small file, written 0600 to a temporary name and renamed into place.
// A missing or damaged file starts with empty brakes; the backend never fails because of it.

export async function readThrottleState(file) {
  try {
    const data = JSON.parse(await fs.readFile(file, 'utf8'));
    return data && data.version === 1 && typeof data.throttles === 'object' && data.throttles ? data.throttles : {};
  } catch { return {}; }
}

// Returns save(): every call writes the current snapshot of all throttles, one write at a time;
// calls that arrive while a write runs collapse into one more write.
export function throttleStateWriter(file, throttles, { onError = () => {} } = {}) {
  let running = null, again = false;
  const write = async () => {
    const snapshot = Object.fromEntries(Object.entries(throttles).map(([name, throttle]) => [name, throttle.snapshot()]));
    await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    const temporary = `${file}.tmp-${process.pid}`;
    await fs.rm(temporary, { force: true });
    await fs.writeFile(temporary, `${JSON.stringify({ version: 1, throttles: snapshot })}\n`, { mode: 0o600 });
    await renameWithRetry(temporary, file);
  };
  const run = async () => {
    do { again = false; try { await write(); } catch (error) { onError(error); } } while (again);
    running = null;
  };
  const save = () => {
    if (running) { again = true; return running; }
    running = run();
    return running;
  };
  return save;
}
