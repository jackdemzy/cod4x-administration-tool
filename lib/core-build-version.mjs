import fs from 'node:fs/promises';
import { normalizeCod4xVersion } from './component-versions.mjs';

// 2026-12-02 desktop run: a core adopted as "21.3" was the 21.2 build (6790029 bytes, "build 1154 May 1
// 2022"); CONTROL had written the chosen version into the manifest without looking at the file. The
// CoD4x core embeds its version next to the branch and the git commit of the build, e.g.
// "21.2\0master\00beb470e...\0" (Windows) or "21.2\0\0\0\00beb470e...\0" (Linux).
const BUILD_MARKER = /\x00(\d{2}\.\d{1,2})\x00+(?:[\x20-\x7e]{1,64}\x00+)?([0-9a-f]{40})\x00/g;
const MAX_CORE_BYTES = 64 * 1024 * 1024;

export function parseCoreBuild(bytes) {
  const text = Buffer.from(bytes).toString('latin1');
  const found = new Map();
  // The embedded value is the evidence: it is not mapped like a saved legacy label (PR #108 review).
  for (const match of text.matchAll(BUILD_MARKER)) found.set(`${match[1]}:${match[2]}`, { version: match[1], commit: match[2] });
  // Exactly one marker, or the reading is not trusted.
  return found.size === 1 ? [...found.values()][0] : null;
}

export async function readCoreBuild(executablePath) {
  try {
    const stats = await fs.stat(executablePath);
    if (!stats.isFile() || stats.size > MAX_CORE_BYTES) return null;
    return parseCoreBuild(await fs.readFile(executablePath));
  } catch { return null; }
}

// Same file, same answer: the start gate asks on every verification, so the reading is kept per
// SHA-256 the caller has already checked (a few cores at most).
const buildsBySha256 = new Map();
export async function readCoreBuildForSha256(executablePath, sha256) {
  const key = String(sha256 || '').toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(key)) return readCoreBuild(executablePath);
  if (buildsBySha256.has(key)) return buildsBySha256.get(key);
  const build = await readCoreBuild(executablePath);
  if (buildsBySha256.size >= 16) buildsBySha256.delete(buildsBySha256.keys().next().value);
  buildsBySha256.set(key, build);
  return build;
}

// Refuses a chosen version the file contradicts; an unreadable build stays the operator's choice.
export async function assertCoreBuildMatches(executablePath, version) {
  const build = await readCoreBuild(executablePath);
  if (build && build.version !== normalizeCod4xVersion(version)) {
    throw Object.assign(new Error(`The selected core is CoD4x ${build.version} (build ${build.commit.slice(0, 7)}), not ${normalizeCod4xVersion(version)}.`), { code: 'CORE_VERSION_MISMATCH', detected: build.version, requested: normalizeCod4xVersion(version) });
  }
  return build;
}
