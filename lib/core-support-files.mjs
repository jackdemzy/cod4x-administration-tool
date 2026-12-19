import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { extractArchive } from './archive-install.mjs';
import { renameWithRetry } from './atomic-rename.mjs';

// 2026-12-02 desktop run: the core folder held only cod4x18_dedrun.exe. The CoD4x server package also
// ships the Steam libraries (next to the executable) and xbase_00.iwd, jcod4x_00.iwd and
// cod4x_patchv2.ff, which a stock server finds below its own folder because that folder is the game
// folder. CONTROL keeps the game folder (fs_basepath) read-only and gives every instance its own
// fs_homepath, so the core log said "steam_api.dll not found" and "Could not find zone
// ...\zone\english\cod4x_patchv2.ff". The 21.3 release on GitHub carries only the executables; the
// package files are those of the 21.2 server package.

const fail = (code, extra = {}) => { throw Object.assign(new Error(code), { code, ...extra }); };

// Libraries the core loads from its own folder.
export const CORE_LIBRARIES = Object.freeze({
  windows: Object.freeze(['steam_api.dll', 'steamclient.dll', 'tier0_s.dll', 'vstdlib_s.dll']),
  linux: Object.freeze(['steam_api.so', 'steamclient.so']),
});
// Game files: kept in the core folder as delivered, copied into each instance home at start, where the
// core searches (fs_homepath/main for .iwd, fs_homepath/zone/<language> for fast files).
export const GAME_SUPPORT_FILES = Object.freeze([
  Object.freeze({ from: 'main/xbase_00.iwd', to: 'main/xbase_00.iwd' }),
  Object.freeze({ from: 'main/jcod4x_00.iwd', to: 'main/jcod4x_00.iwd' }),
  Object.freeze({ from: 'zone/cod4x_patchv2.ff', to: 'zone/english/cod4x_patchv2.ff' }),
]);

function librariesFor(platform) {
  const libraries = CORE_LIBRARIES[platform];
  if (!libraries) fail('CORE_SUPPORT_PLATFORM_UNSUPPORTED');
  return libraries;
}
export function supportFileNames(platform) { return [...librariesFor(platform), ...GAME_SUPPORT_FILES.map(file => file.from)]; }

// Every file system call takes a path that lies below the folder it belongs to (CodeQL js/path-injection).
function within(root, file) {
  const base = path.resolve(root), target = path.resolve(file);
  if (!target.startsWith(base.endsWith(path.sep) ? base : base + path.sep)) throw new Error('Unsafe path rejected');
  return target;
}

// Only regular files count; a link could point anywhere.
async function regularFile(root, name) {
  const file = within(root, path.join(root, name));
  try { const stats = await fs.lstat(file); return stats.isFile() && stats.size > 0 ? stats : null; } catch { return null; }
}
async function sha256File(root, name) { return crypto.createHash('sha256').update(await fs.readFile(within(root, path.join(root, name)))).digest('hex'); }

// A file that cannot be read for another reason than absence (ACL, I/O) is "unreadable", not missing (PR #112 review).
export async function inspectCoreSupport(coreDir, platform) {
  const missing = [], unreadable = [];
  for (const name of supportFileNames(platform)) {
    const file = within(coreDir, path.join(coreDir, name));
    try { const stats = await fs.lstat(file); if (!stats.isFile() || stats.size === 0) missing.push(name); }
    catch (error) { (error?.code === 'ENOENT' || error?.code === 'ENOTDIR' ? missing : unreadable).push(name); }
  }
  return { complete: missing.length === 0 && unreadable.length === 0, missing, unreadable };
}

// The package root is the folder that holds main/xbase_00.iwd (the zip nests it one or two levels deep).
async function findPackageRoot(dir, depth = 0) {
  if (await regularFile(dir, 'main/xbase_00.iwd')) return dir;
  if (depth >= 4) return null;
  let entries;
  try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { return null; }
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
    const found = await findPackageRoot(path.join(dir, entry.name), depth + 1);
    if (found) return found;
  }
  return null;
}

async function copyAtomic(fromRoot, fromName, toRoot, toName) {
  const from = within(fromRoot, path.join(fromRoot, fromName)), to = within(toRoot, path.join(toRoot, toName));
  await fs.mkdir(path.dirname(to), { recursive: true });
  const temp = `${to}.${crypto.randomUUID()}.tmp`;
  try { await fs.copyFile(from, temp); await renameWithRetry(temp, to); }
  catch (error) { await fs.rm(temp, { force: true }).catch(() => {}); throw error; }
}

// Copies the package files (never an executable) from an extracted package folder or a .zip/.tar.gz
// into the core folder. Existing identical files are kept; a different existing file is refused.
export async function importCoreSupport({ source, coreDir, platform, extract = extractArchive }) {
  const names = supportFileNames(platform);
  if (typeof source !== 'string' || !path.isAbsolute(source)) fail('CORE_SUPPORT_SOURCE_INVALID');
  let stats;
  try { stats = await fs.stat(source); } catch { fail('CORE_SUPPORT_SOURCE_NOT_FOUND'); }
  let staging = null;
  try {
    let folder = source;
    if (stats.isFile()) {
      if (!/\.(zip|tar|tar\.gz|tgz)$/i.test(source)) fail('CORE_SUPPORT_SOURCE_INVALID');
      staging = await fs.mkdtemp(path.join(os.tmpdir(), 'cod4x-core-support-'));
      await extract(source, staging);
      folder = staging;
    } else if (!stats.isDirectory()) fail('CORE_SUPPORT_SOURCE_INVALID');
    const root = await findPackageRoot(folder);
    if (!root) fail('CORE_SUPPORT_PACKAGE_INVALID');
    // A Windows package for a Linux core (or the other way round) has none of the libraries.
    const libraries = librariesFor(platform);
    const present = [];
    for (const name of names) if (await regularFile(root, name)) present.push(name);
    if (!libraries.some(name => present.includes(name))) fail('CORE_SUPPORT_PLATFORM_MISMATCH');
    const conflicts = [], plan = [];
    for (const name of present) {
      const sha256 = await sha256File(root, name);
      if (await regularFile(coreDir, name)) {
        if (await sha256File(coreDir, name) === sha256) continue;
        conflicts.push(name);
      } else plan.push({ name, sha256 });
    }
    if (conflicts.length) fail('CORE_SUPPORT_FILE_CONFLICT', { conflicts });
    for (const item of plan) await copyAtomic(root, item.name, coreDir, item.name);
    return { imported: plan.map(({ name, sha256 }) => ({ name, sha256 })), ...await inspectCoreSupport(coreDir, platform) };
  } finally {
    if (staging) await fs.rm(staging, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
  }
}

// At start: brings the game files of the core folder into the instance home, where the core finds them.
export async function provisionInstanceSupport({ coreDir, homePath }) {
  const copied = [], missing = [];
  for (const file of GAME_SUPPORT_FILES) {
    const source = await regularFile(coreDir, file.from);
    if (!source) { missing.push(file.from); continue; }
    const target = await regularFile(homePath, file.to);
    if (target && target.size === source.size && await sha256File(homePath, file.to) === await sha256File(coreDir, file.from)) continue;
    await copyAtomic(coreDir, file.from, homePath, file.to);
    copied.push(file.to);
  }
  return { copied, missing };
}
