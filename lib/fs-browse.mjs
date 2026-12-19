// Folder browser for the UI: lists directories (and optionally files) below a short allow-list of roots,
// so no page needs a typed path. Names and types only; never file contents.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export const FS_BROWSE_MAX_ENTRIES = 2000;
const POSIX_ROOTS = ['/mnt', '/media', '/opt', '/srv', '/home', '/usr/local', '/usr/bin'];

async function exists(p) { try { await fs.access(p); return true; } catch { return false; } }
const within = (root, target) => { const rel = path.relative(root, target); return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel)); };

export async function browseRoots({ platform = process.platform, home = os.homedir(), extra = [] } = {}) {
  const candidates = platform === 'win32'
    ? [home, ...'CDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map(letter => `${letter}:\\`)]
    : [home, ...POSIX_ROOTS];
  const roots = [];
  for (const candidate of [...candidates, ...extra]) {
    if (!candidate || !(await exists(candidate))) continue;
    try { const real = await fs.realpath(candidate); if (!roots.includes(real)) roots.push(real); } catch { /* skip */ }
  }
  return roots;
}

export class FsBrowseError extends Error {
  constructor(code, message, status = 400) { super(message); this.code = code; this.status = status; }
}

export async function browseDirectory(requested, { kind = 'dir', roots } = {}) {
  const allowed = roots || await browseRoots();
  if (!['dir', 'file'].includes(kind)) throw new FsBrowseError('FS_BROWSE_KIND', 'kind must be dir or file');
  const text = String(requested ?? '');
  if (!text) return { path: '', parent: null, roots: allowed, entries: allowed.map(name => ({ name, type: 'dir' })), truncated: false };
  if (text.includes('\0') || !path.isAbsolute(text)) throw new FsBrowseError('FS_BROWSE_PATH', 'An absolute path is required');
  let real;
  try { real = await fs.realpath(path.resolve(text)); } catch { throw new FsBrowseError('FS_BROWSE_NOT_FOUND', 'Folder not found', 404); }
  if (!allowed.some(root => within(root, real))) throw new FsBrowseError('FS_BROWSE_OUTSIDE', 'This folder is outside the browsable locations', 403);
  const stat = await fs.stat(real);
  if (!stat.isDirectory()) throw new FsBrowseError('FS_BROWSE_NOT_DIR', 'Not a folder');
  const entries = [];
  let truncated = false;
  for (const entry of await fs.readdir(real, { withFileTypes: true })) {
    let type = entry.isDirectory() ? 'dir' : entry.isFile() ? 'file' : null;
    if (entry.isSymbolicLink()) {
      // A link counts only when its target stays inside the allowed roots.
      try {
        const target = await fs.realpath(path.join(real, entry.name));
        if (!allowed.some(root => within(root, target))) continue;
        type = (await fs.stat(target)).isDirectory() ? 'dir' : 'file';
      } catch { continue; }
    }
    if (!type || (type === 'file' && kind === 'dir')) continue;
    entries.push({ name: entry.name, type });
  }
  entries.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'dir' ? -1 : 1));
  if (entries.length > FS_BROWSE_MAX_ENTRIES) { entries.length = FS_BROWSE_MAX_ENTRIES; truncated = true; }
  const parentPath = path.dirname(real);
  const parent = parentPath !== real && allowed.some(root => within(root, parentPath)) ? parentPath : null;
  return { path: real, parent, roots: allowed, entries, truncated };
}
