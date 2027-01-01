import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { downloadPinned } from './release-download.mjs';
import { OFFICIAL_PLUGINS } from './official-plugin-names.mjs';
import { pluginExtension, validPluginName } from './plugin-manager.mjs';

const require = createRequire(import.meta.url);
const AdmZip = require('adm-zip');
const fail = code => { throw Object.assign(new Error(code), { code }); };

// Official plugin packages of the CoD4x 21.3 release (2026-11-14), one ZIP per platform. The SHA-256 of each
// ZIP is pinned here (checked against the release page and a download); a plugin is cut out of the verified ZIP.
// Plugins are tied to the server's plugin handler version, so only a 21.3 core may use them (no 21.2 package is known).
const BASE = 'https://github.com/callofduty4x/CoD4x_Server/releases/download/21.3/';
export const OFFICIAL_PLUGIN_RELEASE = Object.freeze({
  version: '21.3',
  assets: Object.freeze({
    windows: Object.freeze({ url: `${BASE}plugins_windows.zip`, sha256: 'ce791a4dba54c3a0649de749e40036d3f5b8fc84fd6f620401c0c7d4d7408b00' }),
    linux: Object.freeze({ url: `${BASE}plugins_linux.zip`, sha256: '6e9dac2a3e5237f3cfc57c7c8070a2951f9e0f4435594ab424f36f4798774999' }),
  }),
});
export { OFFICIAL_PLUGINS };
const MAX_ENTRY_BYTES = 8 * 1024 * 1024;

// Downloads and verifies the platform ZIP, extracts <name> into a fresh private directory and returns
// { file, cleanup }. The caller installs the file with installPluginFile (which pins its own SHA-256).
export async function fetchOfficialPlugin({ platform, name, coreVersion, download = downloadPinned }) {
  const asset = OFFICIAL_PLUGIN_RELEASE.assets[platform];
  if (!asset) fail('PLUGIN_WRONG_PLATFORM');
  validPluginName(name);
  if (!OFFICIAL_PLUGINS.includes(name)) fail('PLUGIN_OFFICIAL_UNKNOWN');
  if (coreVersion !== OFFICIAL_PLUGIN_RELEASE.version) fail('PLUGIN_OFFICIAL_CORE_MISMATCH');
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'cod4x-official-plugin-'));
  const cleanup = () => fs.rm(directory, { recursive: true, force: true }).catch(() => {});
  try {
    const zipPath = await download({ url: asset.url, sha256: asset.sha256, directory, maxBytes: 4 * 1024 * 1024, codes: { failed: 'PLUGIN_DOWNLOAD_FAILED', redirectRefused: 'PLUGIN_DOWNLOAD_FAILED', integrity: 'PLUGIN_DOWNLOAD_INTEGRITY_FAILED' } });
    const entry = new AdmZip(zipPath).getEntry(`plugins/${name}${pluginExtension(platform)}`);
    if (!entry || entry.isDirectory || entry.header.size > MAX_ENTRY_BYTES) fail('PLUGIN_OFFICIAL_UNKNOWN');
    const file = path.join(directory, `${name}${pluginExtension(platform)}`);
    await fs.writeFile(file, entry.getData(), { flag: 'wx', mode: 0o600 });
    return { file, cleanup };
  } catch (error) { await cleanup(); throw error; }
}
