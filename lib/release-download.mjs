import fs from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { renameWithRetry } from './atomic-rename.mjs';

// Block 25: downloads one pinned release asset (IW4MAdmin now, B3 later) into a private file.
// https only, redirects followed by hand (at most maxRedirects, only to allowed hosts), size cap with
// and without Content-Length, SHA-256 checked over the stream before the file gets its final name.
export const DEFAULT_RELEASE_HOSTS = Object.freeze(['github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com']);
const DEFAULT_CODES = Object.freeze({ failed: 'IW4M_DOWNLOAD_FAILED', redirectRefused: 'IW4M_DOWNLOAD_REDIRECT_REFUSED', integrity: 'IW4M_INTEGRITY_FAILED' });
const REDIRECTS = new Set([301, 302, 303, 307, 308]);

function failure(code, message) { return Object.assign(new Error(message), { code }); }

function allowedUrl(value, hosts) {
  let url;
  try { url = new URL(value); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) return null;
  return hosts.includes(url.hostname.toLowerCase()) ? url : null;
}

function assetName(url) {
  const name = decodeURIComponent(path.posix.basename(url.pathname)).replace(/[^A-Za-z0-9._-]/g, '_').replace(/^\.+/, '');
  return name || 'release.bin';
}

export async function downloadPinned({ url, sha256, directory, maxBytes = 64 * 1024 ** 2, timeoutMs = 120_000, maxRedirects = 3, allowedRedirectHosts = DEFAULT_RELEASE_HOSTS, fetchImpl = fetch, codes = {} } = {}) {
  if (!/^[0-9a-f]{64}$/i.test(String(sha256 || ''))) throw new TypeError('downloadPinned needs a 64-character SHA-256');
  if (!directory || !path.isAbsolute(directory)) throw new TypeError('downloadPinned needs an absolute directory');
  const code = { ...DEFAULT_CODES, ...codes };
  const hosts = allowedRedirectHosts.map(host => String(host).toLowerCase());
  const start = allowedUrl(url, hosts);
  if (!start) throw failure(code.failed, 'Download refused: only https URLs on the release hosts are allowed');
  const signal = AbortSignal.timeout(timeoutMs);
  let current = start;
  let response;
  for (let hops = 0; ; hops += 1) {
    try { response = await fetchImpl(current.href, { redirect: 'manual', signal }); }
    catch (error) { throw failure(code.failed, `Download failed: ${error?.name === 'TimeoutError' ? 'timeout' : 'network error'}`); }
    if (!REDIRECTS.has(response.status)) break;
    await response.body?.cancel().catch(() => {});
    const location = response.headers.get('location');
    let next = null;
    try { next = location ? allowedUrl(new URL(location, current).href, hosts) : null; } catch { next = null; }
    if (!next) throw failure(code.redirectRefused, 'Download refused: redirect to a host that is not allowed');
    if (hops + 1 > maxRedirects) throw failure(code.redirectRefused, `Download refused: more than ${maxRedirects} redirects`);
    current = next;
  }
  if (!response.ok || !response.body) { await response.body?.cancel().catch(() => {}); throw failure(code.failed, `Download failed: HTTP ${response.status}`); }
  const declared = Number(response.headers.get('content-length') || 0);
  if (declared > maxBytes) { await response.body.cancel().catch(() => {}); throw failure(code.failed, `Download refused: larger than ${maxBytes} bytes`); }

  const target = path.join(directory, assetName(start));
  const temp = path.join(directory, `.download-${crypto.randomBytes(8).toString('hex')}.part`);
  const hash = crypto.createHash('sha256');
  let received = 0;
  const meter = new Transform({
    transform(chunk, _encoding, done) {
      received += chunk.length;
      if (received > maxBytes) return done(failure(code.failed, `Download refused: larger than ${maxBytes} bytes`));
      hash.update(chunk);
      done(null, chunk);
    }
  });
  try {
    try { await pipeline(Readable.fromWeb(response.body), meter, createWriteStream(temp, { flags: 'wx', mode: 0o600 }), { signal }); }
    catch (error) { throw error?.code === code.failed ? error : failure(code.failed, `Download failed: ${signal.aborted ? 'timeout' : 'stream error'}`); }
    if (hash.digest('hex') !== sha256.toLowerCase()) throw failure(code.integrity, 'Download refused: SHA-256 does not match the pinned value');
    await fs.chmod(temp, 0o600).catch(() => {});
    await renameWithRetry(temp, target);
    return target;
  } catch (error) {
    await fs.rm(temp, { force: true }).catch(() => {});
    throw error;
  }
}
