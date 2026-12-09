import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { downloadPinned, DEFAULT_RELEASE_HOSTS } from '../lib/release-download.mjs';

const START = 'https://github.com/RaidMax/IW4M-Admin/releases/download/2026.11.23.2/IW4MAdmin-2026.11.23.2.zip';
const PAYLOAD = Buffer.from('pinned release payload');
const HASH = crypto.createHash('sha256').update(PAYLOAD).digest('hex');

async function scratch(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'release-download-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  return directory;
}
const redirect = location => new Response(null, { status: 302, headers: { location } });
function fakeFetch(routes) {
  const calls = [];
  const impl = async (url, options) => {
    calls.push({ url: String(url), options });
    const route = routes[String(url)];
    if (!route) return new Response('missing', { status: 404 });
    return typeof route === 'function' ? route() : route;
  };
  return Object.assign(impl, { calls });
}
const leftovers = async directory => (await fs.readdir(directory)).sort();

test('default hosts are the GitHub release hosts', () => {
  assert.deepEqual([...DEFAULT_RELEASE_HOSTS], ['github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com']);
  assert.ok(Object.isFrozen(DEFAULT_RELEASE_HOSTS));
});

test('follows a redirect to objects.githubusercontent.com and returns a private file inside directory', async t => {
  const directory = await scratch(t);
  const asset = 'https://objects.githubusercontent.com/github-production-release-asset/1?sig=x';
  const fetchImpl = fakeFetch({ [START]: redirect(asset), [asset]: () => new Response(PAYLOAD) });
  const file = await downloadPinned({ url: START, sha256: HASH, directory, fetchImpl });
  assert.equal(path.dirname(file), directory);
  assert.equal(path.basename(file), 'IW4MAdmin-2026.11.23.2.zip');
  assert.deepEqual(await fs.readFile(file), PAYLOAD);
  assert.deepEqual(await leftovers(directory), ['IW4MAdmin-2026.11.23.2.zip']);
  assert.ok(fetchImpl.calls.every(call => call.options.redirect === 'manual'));
  if (process.platform !== 'win32') assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
});

test('accepts an upper-case pinned hash', async t => {
  const directory = await scratch(t);
  const file = await downloadPinned({ url: START, sha256: HASH.toUpperCase(), directory, fetchImpl: fakeFetch({ [START]: () => new Response(PAYLOAD) }) });
  assert.deepEqual(await fs.readFile(file), PAYLOAD);
});

test('refuses a redirect to example.com with IW4M_DOWNLOAD_REDIRECT_REFUSED', async t => {
  const directory = await scratch(t);
  const fetchImpl = fakeFetch({ [START]: redirect('https://example.com/evil.zip') });
  await assert.rejects(downloadPinned({ url: START, sha256: HASH, directory, fetchImpl }), { code: 'IW4M_DOWNLOAD_REDIRECT_REFUSED' });
  assert.equal(fetchImpl.calls.length, 1);
  assert.deepEqual(await leftovers(directory), []);
});

test('refuses a redirect to plain http even on an allowed host', async t => {
  const directory = await scratch(t);
  const fetchImpl = fakeFetch({ [START]: redirect('http://objects.githubusercontent.com/a') });
  await assert.rejects(downloadPinned({ url: START, sha256: HASH, directory, fetchImpl }), { code: 'IW4M_DOWNLOAD_REDIRECT_REFUSED' });
});

test('refuses a 4th redirect', async t => {
  const directory = await scratch(t);
  const hop = n => `https://objects.githubusercontent.com/hop${n}`;
  const fetchImpl = fakeFetch({ [START]: redirect(hop(1)), [hop(1)]: redirect(hop(2)), [hop(2)]: redirect(hop(3)), [hop(3)]: redirect(hop(4)), [hop(4)]: () => new Response(PAYLOAD) });
  await assert.rejects(downloadPinned({ url: START, sha256: HASH, directory, fetchImpl }), { code: 'IW4M_DOWNLOAD_REDIRECT_REFUSED' });
  assert.equal(fetchImpl.calls.length, 4);
});

test('three redirects are still allowed', async t => {
  const directory = await scratch(t);
  const hop = n => `https://objects.githubusercontent.com/hop${n}`;
  const fetchImpl = fakeFetch({ [START]: redirect(hop(1)), [hop(1)]: redirect(hop(2)), [hop(2)]: redirect(hop(3)), [hop(3)]: () => new Response(PAYLOAD) });
  assert.ok(await downloadPinned({ url: START, sha256: HASH, directory, fetchImpl }));
});

test('refuses http: urls and hosts outside the allowlist before fetching', async t => {
  const directory = await scratch(t);
  const fetchImpl = fakeFetch({});
  await assert.rejects(downloadPinned({ url: START.replace('https:', 'http:'), sha256: HASH, directory, fetchImpl }), { code: 'IW4M_DOWNLOAD_FAILED' });
  await assert.rejects(downloadPinned({ url: 'https://example.com/a.zip', sha256: HASH, directory, fetchImpl }), { code: 'IW4M_DOWNLOAD_FAILED' });
  assert.equal(fetchImpl.calls.length, 0);
});

test('HTTP errors give IW4M_DOWNLOAD_FAILED', async t => {
  const directory = await scratch(t);
  await assert.rejects(downloadPinned({ url: START, sha256: HASH, directory, fetchImpl: fakeFetch({ [START]: () => new Response('nope', { status: 500 }) }) }), { code: 'IW4M_DOWNLOAD_FAILED' });
  await assert.rejects(downloadPinned({ url: START, sha256: HASH, directory, fetchImpl: fakeFetch({ [START]: redirect('') }) }), { code: 'IW4M_DOWNLOAD_REDIRECT_REFUSED' });
  await assert.rejects(downloadPinned({ url: START, sha256: HASH, directory, fetchImpl: async () => { throw new TypeError('fetch failed'); } }), { code: 'IW4M_DOWNLOAD_FAILED' });
  assert.deepEqual(await leftovers(directory), []);
});

test('refuses a declared Content-Length above maxBytes', async t => {
  const directory = await scratch(t);
  const fetchImpl = fakeFetch({ [START]: () => new Response(PAYLOAD, { headers: { 'content-length': String(PAYLOAD.length) } }) });
  await assert.rejects(downloadPinned({ url: START, sha256: HASH, directory, maxBytes: 4, fetchImpl }), { code: 'IW4M_DOWNLOAD_FAILED' });
  assert.deepEqual(await leftovers(directory), []);
});

test('stops at maxBytes without Content-Length and deletes the temp file', async t => {
  const directory = await scratch(t);
  let pulled = 0;
  const endless = () => new Response(new ReadableStream({ pull(controller) { pulled += 1; controller.enqueue(new Uint8Array(1024)); } }));
  await assert.rejects(downloadPinned({ url: START, sha256: HASH, directory, maxBytes: 8 * 1024, fetchImpl: fakeFetch({ [START]: endless }) }), { code: 'IW4M_DOWNLOAD_FAILED' });
  assert.ok(pulled < 64, `pulled ${pulled} chunks`);
  assert.deepEqual(await leftovers(directory), []);
});

test('wrong hash gives IW4M_INTEGRITY_FAILED and deletes the file', async t => {
  const directory = await scratch(t);
  const fetchImpl = fakeFetch({ [START]: () => new Response(Buffer.from('tampered')) });
  await assert.rejects(downloadPinned({ url: START, sha256: HASH, directory, fetchImpl }), { code: 'IW4M_INTEGRITY_FAILED' });
  assert.deepEqual(await leftovers(directory), []);
});

test('a wrong hash never replaces an earlier good download', async t => {
  const directory = await scratch(t);
  const good = await downloadPinned({ url: START, sha256: HASH, directory, fetchImpl: fakeFetch({ [START]: () => new Response(PAYLOAD) }) });
  await assert.rejects(downloadPinned({ url: START, sha256: HASH, directory, fetchImpl: fakeFetch({ [START]: () => new Response(Buffer.from('tampered')) }) }), { code: 'IW4M_INTEGRITY_FAILED' });
  assert.deepEqual(await fs.readFile(good), PAYLOAD);
  assert.deepEqual(await leftovers(directory), ['IW4MAdmin-2026.11.23.2.zip']);
});

test('a malformed pinned hash is a programming error', async t => {
  const directory = await scratch(t);
  await assert.rejects(downloadPinned({ url: START, sha256: 'abc', directory, fetchImpl: fakeFetch({}) }), TypeError);
});

test('custom codes let another integration use its own error codes', async t => {
  const directory = await scratch(t);
  const codes = { failed: 'B3_DOWNLOAD_FAILED', redirectRefused: 'B3_DOWNLOAD_REDIRECT_REFUSED', integrity: 'B3_INTEGRITY_FAILED' };
  await assert.rejects(downloadPinned({ url: START, sha256: HASH, directory, codes, fetchImpl: fakeFetch({ [START]: () => new Response(Buffer.from('x')) }) }), { code: 'B3_INTEGRITY_FAILED' });
  await assert.rejects(downloadPinned({ url: START, sha256: HASH, directory, codes, fetchImpl: fakeFetch({ [START]: redirect('https://example.com/') }) }), { code: 'B3_DOWNLOAD_REDIRECT_REFUSED' });
});

test('a timeout aborts the download with IW4M_DOWNLOAD_FAILED', async t => {
  const directory = await scratch(t);
  const keepAlive = setTimeout(() => {}, 5000); // AbortSignal.timeout does not hold the event loop open
  t.after(() => clearTimeout(keepAlive));
  const fetchImpl = async (_url, { signal }) => new Response(new ReadableStream({ start(controller) { signal.addEventListener('abort', () => controller.error(signal.reason)); } }));
  await assert.rejects(downloadPinned({ url: START, sha256: HASH, directory, timeoutMs: 50, fetchImpl }), { code: 'IW4M_DOWNLOAD_FAILED' });
  assert.deepEqual(await leftovers(directory), []);
});
