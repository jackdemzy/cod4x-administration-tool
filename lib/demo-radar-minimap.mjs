// Demo Radar: finds a map's minimap texture (images/<name>.iwi) in the .iwd archives of a CoD4 installation.
// .iwd files are plain zip archives of 100+ MB, so only their central directory is read, never the whole file.
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';

export const MINIMAP_NAME = /^[a-z0-9_-]{1,64}$/;
const MAX_IMAGE_BYTES = 32 * 1024 * 1024;
const MAX_ARCHIVES_PER_ROOT = 400;
const EOCD_SEARCH = 65557; // 22-byte record plus the longest zip comment

async function readAt(handle, position, length) {
  const buffer = Buffer.alloc(length);
  const { bytesRead } = await handle.read(buffer, 0, length, position);
  return buffer.subarray(0, bytesRead);
}

/** Lists the images/*.iwi entries of one zip archive as Map(lower-case name -> entry), empty when it is no readable zip. */
export async function listIwiEntries(file) {
  const entries = new Map();
  const handle = await fs.open(file, 'r');
  try {
    const { size } = await handle.stat();
    const tailStart = Math.max(0, size - EOCD_SEARCH);
    const tail = await readAt(handle, tailStart, size - tailStart);
    const eocd = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    if (eocd < 0 || eocd + 22 > tail.length) return entries;
    const count = tail.readUInt16LE(eocd + 10), cdSize = tail.readUInt32LE(eocd + 12), cdOffset = tail.readUInt32LE(eocd + 16);
    if (cdOffset + cdSize > size || cdSize > 64 * 1024 * 1024) return entries; // zip64 or damaged
    const cd = await readAt(handle, cdOffset, cdSize);
    for (let p = 0, i = 0; i < count && p + 46 <= cd.length; i++) {
      if (cd.readUInt32LE(p) !== 0x02014b50) break;
      const method = cd.readUInt16LE(p + 10), compressed = cd.readUInt32LE(p + 20), uncompressed = cd.readUInt32LE(p + 24);
      const nameLength = cd.readUInt16LE(p + 28), extraLength = cd.readUInt16LE(p + 30), commentLength = cd.readUInt16LE(p + 32);
      const localOffset = cd.readUInt32LE(p + 42);
      const name = cd.toString('latin1', p + 46, p + 46 + nameLength).replace(/\\/g, '/').toLowerCase();
      const match = /^images\/([^/]+)\.iwi$/.exec(name);
      if (match && (method === 0 || method === 8)) entries.set(match[1], { file, method, compressed, uncompressed, localOffset });
      p += 46 + nameLength + extraLength + commentLength;
    }
    return entries;
  } finally {
    await handle.close();
  }
}

/** Reads and inflates one entry found by listIwiEntries. */
export async function readEntry(entry) {
  if (entry.compressed > MAX_IMAGE_BYTES || entry.uncompressed > MAX_IMAGE_BYTES) throw new Error('MINIMAP_TOO_LARGE');
  const handle = await fs.open(entry.file, 'r');
  try {
    const local = await readAt(handle, entry.localOffset, 30);
    if (local.length < 30 || local.readUInt32LE(0) !== 0x04034b50) throw new Error('MINIMAP_ARCHIVE_DAMAGED');
    const start = entry.localOffset + 30 + local.readUInt16LE(26) + local.readUInt16LE(28);
    const data = await readAt(handle, start, entry.compressed);
    if (data.length !== entry.compressed) throw new Error('MINIMAP_ARCHIVE_DAMAGED');
    const out = entry.method === 0 ? data : zlib.inflateRawSync(data, { maxOutputLength: MAX_IMAGE_BYTES });
    if (out.length !== entry.uncompressed) throw new Error('MINIMAP_ARCHIVE_DAMAGED');
    return out;
  } finally {
    await handle.close();
  }
}

async function iwdFiles(dir) {
  try {
    return (await fs.readdir(dir, { withFileTypes: true }))
      .filter(item => item.isFile() && /\.iwd$/i.test(item.name)).map(item => path.join(dir, item.name)).sort().reverse();
  } catch { return []; }
}

/** .iwd archives of a CoD4 folder: main/ first (later iw_NN.iwd win, like in the game), then usermaps/<map>/ (custom maps, capped). */
export async function installationArchives(root) {
  const custom = [];
  try {
    for (const item of await fs.readdir(path.join(root, 'usermaps'), { withFileTypes: true })) {
      if (custom.length >= MAX_ARCHIVES_PER_ROOT) break;
      if (item.isDirectory()) custom.push(...await iwdFiles(path.join(root, 'usermaps', item.name)));
    }
  } catch { /* no usermaps folder */ }
  return [...await iwdFiles(path.join(root, 'main')), ...custom.slice(0, MAX_ARCHIVES_PER_ROOT)];
}

/**
 * Finds minimap textures in CoD4 installations. The entry lists of the archives are cached by path, size and
 * modification time, so a lookup after the first one only stats the files.
 */
export function createMinimapFinder({ listRoots }) {
  const cache = new Map();
  async function entriesOf(file) {
    const stat = await fs.stat(file);
    const key = `${stat.size}:${stat.mtimeMs}`;
    const hit = cache.get(file);
    if (hit?.key === key) return hit.entries;
    const entries = await listIwiEntries(file).catch(() => new Map());
    cache.set(file, { key, entries });
    return entries;
  }
  return async function findMinimap(name) {
    if (!MINIMAP_NAME.test(String(name))) throw Object.assign(new Error('Invalid minimap name'), { code: 'MINIMAP_NAME_INVALID' });
    const roots = [...new Set((await listRoots()).filter(Boolean).map(root => path.resolve(root)))];
    for (const root of roots) {
      for (const file of await installationArchives(root)) {
        const entry = (await entriesOf(file).catch(() => new Map())).get(name);
        if (entry) return readEntry(entry);
      }
    }
    return null;
  };
}
