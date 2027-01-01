import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { renameWithRetry } from './atomic-rename.mjs';
import { iw4mInside } from './iw4m-config.mjs';
import { readRegular } from './safe-file.mjs';

// IW4MAdmin loads the top level of app/Plugins only (release 2026.11.23.2, Directory.GetFiles), so a
// plugin is switched off by moving it into Plugins/disabled and removed by moving it into Plugins/removed.
const PLUGINS = 'iw4madmin/app/Plugins';
const CONFIGS = 'iw4madmin/app/Configuration';
// Also the restore-point name rule: a name outside it would silently drop out of every restore point.
const PLUGIN_FILE = /^[A-Za-z0-9_][A-Za-z0-9_+()\[\]=,. -]{0,99}\.(dll|cs|js)$/i;
const CONFIG_FILE = /^[A-Za-z0-9_][A-Za-z0-9_+()\[\]=,. -]{0,99}\.json$/i;
// Parsers and libraries other parts depend on; switching them off breaks IW4MAdmin itself.
const FIXED = /^(Parser.*\.(cs|js)|Microsoft\..*\.dll)$/i;
// Holds the RCON password; CONTROL writes it itself on every start.
const SETTINGS = 'iw4madminsettings.json';
const MAX_PLUGIN_BYTES = 20 * 1024 * 1024;
const MAX_CONFIG_BYTES = 512 * 1024;
const MAX_CODE_BYTES = 512 * 1024;
const fail = code => { throw Object.assign(new Error(code), { code }); };
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');

const inside = (instance, name) => iw4mInside(instance.homePath, name).catch(error => { if (error.code === 'INSTALL_ARCHIVE_INVALID') fail('IW4M_PLUGIN_PATH_INVALID'); throw error; });
async function entries(directory) {
  try { return await fs.readdir(directory, { withFileTypes: true }); }
  catch (error) { if (error.code === 'ENOENT') return []; throw error; }
}
// Opened first, then checked (safe-file.mjs): nothing can be swapped in between.
async function readFile(file, maxBytes, missing) {
  try { return await readRegular(file, { maxBytes }); }
  catch (error) {
    if (error.code === 'ENOENT') fail(missing);
    // ELOOP: the name is a symbolic link.
    if (['UNSAFE_FILE', 'FILE_TOO_LARGE', 'ELOOP'].includes(error.code)) fail('IW4M_PLUGIN_FILE_INVALID');
    throw error;
  }
}
const pluginName = file => { if (typeof file !== 'string' || !PLUGIN_FILE.test(file)) fail('IW4M_PLUGIN_NAME_INVALID'); return file; };
const configName = name => { if (typeof name !== 'string' || !CONFIG_FILE.test(name) || name.toLowerCase() === SETTINGS) fail('IW4M_PLUGIN_NAME_INVALID'); return name; };

async function bundledNames(instance) {
  try {
    const manifest = JSON.parse(await fs.readFile(path.join(instance.homePath, 'iw4madmin', 'release-manifest.json'), 'utf8'));
    return new Set(manifest.files.filter(name => /^Plugins\/[^/]+$/.test(name)).map(name => name.slice(8).toLowerCase()));
  } catch { return new Set(); }
}

// A browser textarea returns LF only; a CRLF file keeps its line endings.
const keepLineEndings = (previous, text) => (previous.includes('\r\n') && !text.includes('\r') ? text.replace(/\n/g, '\r\n') : text);

export async function listIw4mPlugins(instance) {
  const root = await inside(instance, PLUGINS), bundled = await bundledNames(instance), result = [];
  for (const [directory, state] of [[root, 'ENABLED'], [path.join(root, 'disabled'), 'DISABLED']]) {
    for (const entry of await entries(directory)) {
      if (!entry.isFile() || !PLUGIN_FILE.test(entry.name)) continue;
      const bytes = await readFile(path.join(directory, entry.name), MAX_PLUGIN_BYTES, 'IW4M_PLUGIN_MISSING').catch(() => null);
      result.push({ name: entry.name, state: bytes === null ? 'INVALID' : FIXED.test(entry.name) && state === 'ENABLED' ? 'FIXED' : state,
        bundled: bundled.has(entry.name.toLowerCase()), sha256: bytes === null ? null : hash(bytes) });
    }
  }
  return result.sort((a, b) => a.name.localeCompare(b.name));
}

// The file the caller saw: same name, same content, in the given folder.
async function expectFile(instance, relative, sha256) {
  const file = await inside(instance, relative);
  if (hash(await readFile(file, MAX_PLUGIN_BYTES, 'IW4M_PLUGIN_MISSING')) !== sha256) fail('IW4M_PLUGIN_CHANGED');
  return file;
}
async function move(from, to) {
  await fs.mkdir(path.dirname(to), { recursive: true });
  if (await fs.lstat(to).then(() => true, () => false)) fail('IW4M_PLUGIN_EXISTS');
  await renameWithRetry(from, to);
}

export async function setIw4mPlugin(instance, file, { enabled, sha256 }) {
  pluginName(file);
  if (FIXED.test(file)) fail('IW4M_PLUGIN_FIXED');
  const [from, to] = enabled ? [`${PLUGINS}/disabled/${file}`, `${PLUGINS}/${file}`] : [`${PLUGINS}/${file}`, `${PLUGINS}/disabled/${file}`];
  await move(await expectFile(instance, from, sha256), await inside(instance, to));
}

// A new file is installed switched off, like a CoD4x plugin.
export async function installIw4mPlugin(instance, sourcePath) {
  if (typeof sourcePath !== 'string' || !path.isAbsolute(sourcePath) || /[\x00-\x1f]/.test(sourcePath)) fail('IW4M_PLUGIN_NAME_INVALID');
  const name = pluginName(path.basename(sourcePath));
  const bytes = await readFile(path.resolve(sourcePath), MAX_PLUGIN_BYTES, 'IW4M_PLUGIN_MISSING');
  if ((await listIw4mPlugins(instance)).some(plugin => plugin.name.toLowerCase() === name.toLowerCase()) || FIXED.test(name)) fail('IW4M_PLUGIN_EXISTS');
  const target = await inside(instance, `${PLUGINS}/disabled/${name}`);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, bytes, { flag: 'wx', mode: 0o600 });
  return { name, sha256: hash(bytes) };
}

export async function removeIw4mPlugin(instance, file, { sha256 }) {
  pluginName(file);
  // The next update would bring a bundled plugin back, switched on.
  if ((await bundledNames(instance)).has(file.toLowerCase())) fail('IW4M_PLUGIN_BUNDLED');
  const plugin = (await listIw4mPlugins(instance)).find(entry => entry.name === file);
  if (!plugin) fail('IW4M_PLUGIN_MISSING');
  const from = await expectFile(instance, `${PLUGINS}/${plugin.state === 'DISABLED' ? 'disabled/' : ''}${file}`, sha256);
  await move(from, await inside(instance, `${PLUGINS}/removed/${Date.now()}-${file}`));
}

export async function listIw4mPluginConfigs(instance) {
  return (await entries(await inside(instance, CONFIGS)))
    .filter(entry => entry.isFile() && CONFIG_FILE.test(entry.name) && entry.name.toLowerCase() !== SETTINGS)
    .map(entry => entry.name).sort((a, b) => a.localeCompare(b));
}

export async function readIw4mPluginConfig(instance, name) {
  const bytes = await readFile(await inside(instance, `${CONFIGS}/${configName(name)}`), MAX_CONFIG_BYTES, 'IW4M_PLUGIN_MISSING');
  return { name, text: bytes.toString('utf8'), sha256: hash(bytes) };
}

export async function writeIw4mPluginConfig(instance, name, text, baseSha256) {
  if (typeof text !== 'string' || Buffer.byteLength(text) > MAX_CONFIG_BYTES) fail('IW4M_PLUGIN_CONFIG_INVALID');
  try { JSON.parse(text.replace(/^﻿/, '')); } catch { fail('IW4M_PLUGIN_CONFIG_INVALID'); }
  const current = await readIw4mPluginConfig(instance, name);
  if (current.sha256 !== baseSha256) fail('IW4M_PLUGIN_CHANGED');
  text = keepLineEndings(current.text, text);
  const file = await inside(instance, `${CONFIGS}/${name}`), temporary = await inside(instance, `${CONFIGS}/.${name}.tmp-${crypto.randomUUID()}`);
  // The previous version stays next to the file.
  await fs.writeFile(await inside(instance, `${CONFIGS}/${name}.bak`), current.text, { mode: 0o600 });
  try {
    await fs.writeFile(temporary, text, { flag: 'wx', mode: 0o600 });
    await renameWithRetry(temporary, file);
  } catch (error) { await fs.rm(temporary, { force: true }).catch(() => {}); throw error; }
  return { name, sha256: hash(Buffer.from(text)) };
}

// Script plugins (.cs, .js) as text. The file stays where it is, switched on or off.
async function codeFile(instance, file) {
  pluginName(file);
  if (!/\.(cs|js)$/i.test(file)) fail('IW4M_PLUGIN_NAME_INVALID');
  if (FIXED.test(file)) fail('IW4M_PLUGIN_FIXED');
  const plugin = (await listIw4mPlugins(instance)).find(entry => entry.name === file);
  if (!plugin) fail('IW4M_PLUGIN_MISSING');
  const target = await inside(instance, `${PLUGINS}/${plugin.state === 'DISABLED' ? 'disabled/' : ''}${file}`);
  const bytes = await readFile(target, MAX_CODE_BYTES, 'IW4M_PLUGIN_MISSING');
  // A text editor must not mangle a binary or another encoding on the way back.
  const text = bytes.toString('utf8');
  if (bytes.includes(0) || !Buffer.from(text).equals(bytes)) fail('IW4M_PLUGIN_FILE_INVALID');
  return { target, text, sha256: hash(bytes), bundled: plugin.bundled };
}

export async function readIw4mPluginCode(instance, file) {
  const { text, sha256, bundled } = await codeFile(instance, file);
  return { name: file, text, sha256, bundled };
}

export async function writeIw4mPluginCode(instance, file, text, baseSha256) {
  if (typeof text !== 'string' || text.includes('\0') || Buffer.byteLength(text) > MAX_CODE_BYTES) fail('IW4M_PLUGIN_FILE_INVALID');
  const current = await codeFile(instance, file);
  if (current.sha256 !== baseSha256) fail('IW4M_PLUGIN_CHANGED');
  text = keepLineEndings(current.text, text);
  // The previous version is kept; IW4MAdmin does not load subfolders.
  const backup = await inside(instance, `${PLUGINS}/backup/${Date.now()}-${file}`), temporary = await inside(instance, `${PLUGINS}/.${file}.tmp-${crypto.randomUUID()}`);
  await fs.mkdir(path.dirname(backup), { recursive: true });
  await fs.writeFile(backup, current.text, { mode: 0o600 });
  try {
    await fs.writeFile(temporary, text, { flag: 'wx', mode: 0o600 });
    await renameWithRetry(temporary, current.target);
  } catch (error) { await fs.rm(temporary, { force: true }).catch(() => {}); throw error; }
  return { name: file, sha256: hash(Buffer.from(text)) };
}
