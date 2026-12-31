import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fetchOfficialPlugin, OFFICIAL_PLUGIN_RELEASE, OFFICIAL_PLUGINS } from '../lib/official-plugins.mjs';
import { PLUGIN_CATALOG } from '../lib/plugin-manager.mjs';

const AdmZip = createRequire(import.meta.url)('adm-zip');

// Fake download: writes a ZIP with inert bytes into the work directory (no network).
function fakeDownload(entries) {
  const calls = [];
  const download = async ({ url, sha256, directory }) => {
    calls.push({ url, sha256 });
    const zip = new AdmZip();
    for (const [name, bytes] of Object.entries(entries)) zip.addFile(name, bytes);
    const file = path.join(directory, 'plugins.zip');
    await fs.writeFile(file, zip.toBuffer());
    return file;
  };
  return { download, calls };
}

test('official plugins: pinned release, every plugin has a catalog entry', () => {
  assert.equal(OFFICIAL_PLUGIN_RELEASE.version, '21.3');
  for (const platform of ['windows', 'linux']) {
    const { url, sha256 } = OFFICIAL_PLUGIN_RELEASE.assets[platform];
    assert.match(url, /^https:\/\/github\.com\/callofduty4x\/CoD4x_Server\/releases\/download\/21\.3\/plugins_\w+\.zip$/);
    assert.match(sha256, /^[0-9a-f]{64}$/);
  }
  for (const name of OFFICIAL_PLUGINS) assert.ok(PLUGIN_CATALOG[name], `${name} in catalog`);
});

test('official plugin is cut out of the verified ZIP for the platform', async () => {
  const bytes = Buffer.from('inert plugin bytes '.repeat(20));
  const { download, calls } = fakeDownload({ 'plugins/censor.so': bytes, 'plugins/warn.so': Buffer.from('x'.repeat(200)) });
  const { file, cleanup } = await fetchOfficialPlugin({ platform: 'linux', name: 'censor', coreVersion: '21.3', download });
  assert.equal(path.basename(file), 'censor.so');
  assert.equal(crypto.createHash('sha256').update(await fs.readFile(file)).digest('hex'), crypto.createHash('sha256').update(bytes).digest('hex'));
  assert.deepEqual(calls, [{ url: OFFICIAL_PLUGIN_RELEASE.assets.linux.url, sha256: OFFICIAL_PLUGIN_RELEASE.assets.linux.sha256 }]);
  await cleanup();
  await assert.rejects(fs.stat(file), { code: 'ENOENT' });
});

test('official plugin refuses unknown names, other cores, missing entries and failed downloads', async () => {
  const { download } = fakeDownload({ 'plugins/censor.dll': Buffer.from('x'.repeat(200)) });
  const base = { platform: 'windows', coreVersion: '21.3', download };
  await assert.rejects(fetchOfficialPlugin({ ...base, name: 'evil' }), { code: 'PLUGIN_OFFICIAL_UNKNOWN' });
  await assert.rejects(fetchOfficialPlugin({ ...base, name: '../censor' }), { code: 'PLUGIN_NAME_INVALID' });
  await assert.rejects(fetchOfficialPlugin({ ...base, name: 'censor', coreVersion: '21.2' }), { code: 'PLUGIN_OFFICIAL_CORE_MISMATCH' });
  await assert.rejects(fetchOfficialPlugin({ ...base, name: 'warn' }), { code: 'PLUGIN_OFFICIAL_UNKNOWN' });
  await assert.rejects(fetchOfficialPlugin({ ...base, platform: 'macos', name: 'censor' }), { code: 'PLUGIN_WRONG_PLATFORM' });
  await assert.rejects(fetchOfficialPlugin({ ...base, name: 'censor', download: async () => { throw Object.assign(new Error('x'), { code: 'PLUGIN_DOWNLOAD_INTEGRITY_FAILED' }); } }), { code: 'PLUGIN_DOWNLOAD_INTEGRITY_FAILED' });
});
