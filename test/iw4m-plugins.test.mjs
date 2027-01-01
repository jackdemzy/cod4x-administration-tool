import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { listIw4mPlugins, setIw4mPlugin, installIw4mPlugin, removeIw4mPlugin, listIw4mPluginConfigs, readIw4mPluginConfig, writeIw4mPluginConfig, readIw4mPluginCode, writeIw4mPluginCode } from '../lib/iw4m-plugins.mjs';

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cod4x-iw4m-plugins-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const app = path.join(root, 'home', 'iw4madmin', 'app');
  await fs.mkdir(path.join(app, 'Plugins'), { recursive: true });
  await fs.mkdir(path.join(app, 'Configuration'), { recursive: true });
  await fs.writeFile(path.join(root, 'home', 'iw4madmin', 'release-manifest.json'), JSON.stringify({ tag: 'v1', files: ['Plugins/Welcome.dll', 'Plugins/ParserCoD4x.js'] }));
  for (const name of ['Welcome.dll', 'ParserCoD4x.js', 'notes.txt']) await fs.writeFile(path.join(app, 'Plugins', name), name);
  await fs.writeFile(path.join(app, 'Configuration', 'IW4MAdminSettings.json'), '{"Password":"secret"}');
  await fs.writeFile(path.join(app, 'Configuration', 'Welcome.json'), '{"a":1}');
  return { root, app, instance: { homePath: path.join(root, 'home') } };
}
const find = async (instance, name) => (await listIw4mPlugins(instance)).find(plugin => plugin.name === name);
const exists = file => fs.lstat(file).then(() => true, () => false);

test('plugins are listed, switched by moving, and parsers stay on', async t => {
  const { app, instance } = await fixture(t);
  assert.deepEqual((await listIw4mPlugins(instance)).map(p => [p.name, p.state, p.bundled]), [['ParserCoD4x.js', 'FIXED', true], ['Welcome.dll', 'ENABLED', true]]);
  const { sha256 } = await find(instance, 'Welcome.dll');
  await assert.rejects(setIw4mPlugin(instance, 'Welcome.dll', { enabled: false, sha256: 'f'.repeat(64) }), { code: 'IW4M_PLUGIN_CHANGED' });
  await setIw4mPlugin(instance, 'Welcome.dll', { enabled: false, sha256 });
  assert.equal(await exists(path.join(app, 'Plugins', 'disabled', 'Welcome.dll')), true);
  assert.equal((await find(instance, 'Welcome.dll')).state, 'DISABLED');
  await setIw4mPlugin(instance, 'Welcome.dll', { enabled: true, sha256 });
  assert.equal((await find(instance, 'Welcome.dll')).state, 'ENABLED');
  await assert.rejects(setIw4mPlugin(instance, 'ParserCoD4x.js', { enabled: false, sha256 }), { code: 'IW4M_PLUGIN_FIXED' });
  await assert.rejects(setIw4mPlugin(instance, '../Welcome.dll', { enabled: false, sha256 }), { code: 'IW4M_PLUGIN_NAME_INVALID' });
});

test('a new file is installed switched off; only own files can be removed', async t => {
  const { root, app, instance } = await fixture(t);
  const source = path.join(root, 'Votify.dll');
  await fs.writeFile(source, 'votify');
  const { sha256 } = await installIw4mPlugin(instance, source);
  assert.equal((await find(instance, 'Votify.dll')).state, 'DISABLED');
  await assert.rejects(installIw4mPlugin(instance, source), { code: 'IW4M_PLUGIN_EXISTS' });
  await assert.rejects(removeIw4mPlugin(instance, 'Welcome.dll', { sha256 }), { code: 'IW4M_PLUGIN_BUNDLED' });
  await removeIw4mPlugin(instance, 'Votify.dll', { sha256 });
  assert.equal(await find(instance, 'Votify.dll'), undefined);
  assert.equal((await fs.readdir(path.join(app, 'Plugins', 'removed'))).length, 1);
});

test('configs: the settings file with the RCON password is out of reach, writes need valid JSON and the seen version', async t => {
  const { app, instance } = await fixture(t);
  assert.deepEqual(await listIw4mPluginConfigs(instance), ['Welcome.json']);
  for (const name of ['IW4MAdminSettings.json', 'iw4madminsettings.JSON', '../Welcome.json']) await assert.rejects(readIw4mPluginConfig(instance, name), { code: 'IW4M_PLUGIN_NAME_INVALID' }, name);
  const { sha256 } = await readIw4mPluginConfig(instance, 'Welcome.json');
  await assert.rejects(writeIw4mPluginConfig(instance, 'Welcome.json', '{', sha256), { code: 'IW4M_PLUGIN_CONFIG_INVALID' });
  await writeIw4mPluginConfig(instance, 'Welcome.json', '{"a":2}', sha256);
  await assert.rejects(writeIw4mPluginConfig(instance, 'Welcome.json', '{"a":3}', sha256), { code: 'IW4M_PLUGIN_CHANGED' });
  assert.equal(await fs.readFile(path.join(app, 'Configuration', 'Welcome.json'), 'utf8'), '{"a":2}');
  assert.equal(await fs.readFile(path.join(app, 'Configuration', 'Welcome.json.bak'), 'utf8'), '{"a":1}');
});

test('code: only script plugins, the previous version is kept, a stale or binary write is refused', async t => {
  const { app, instance } = await fixture(t);
  await fs.writeFile(path.join(app, 'Plugins', 'Mine.cs'), 'v1');
  for (const name of ['Welcome.dll', 'ParserCoD4x.js', '../Mine.cs']) await assert.rejects(readIw4mPluginCode(instance, name), /IW4M_PLUGIN_(NAME_INVALID|FIXED)/, name);
  const { sha256, text, bundled } = await readIw4mPluginCode(instance, 'Mine.cs');
  assert.deepEqual([text, bundled], ['v1', false]);
  await assert.rejects(writeIw4mPluginCode(instance, 'Mine.cs', 'a\0b', sha256), { code: 'IW4M_PLUGIN_FILE_INVALID' });
  await writeIw4mPluginCode(instance, 'Mine.cs', 'v2', sha256);
  await assert.rejects(writeIw4mPluginCode(instance, 'Mine.cs', 'v3', sha256), { code: 'IW4M_PLUGIN_CHANGED' });
  assert.equal(await fs.readFile(path.join(app, 'Plugins', 'Mine.cs'), 'utf8'), 'v2');
  const [backup] = await fs.readdir(path.join(app, 'Plugins', 'backup'));
  assert.equal(await fs.readFile(path.join(app, 'Plugins', 'backup', backup), 'utf8'), 'v1');
  await fs.writeFile(path.join(app, 'Plugins', 'Crlf.js'), 'a\r\nb\r\n');
  await writeIw4mPluginCode(instance, 'Crlf.js', 'a\nc\n', (await readIw4mPluginCode(instance, 'Crlf.js')).sha256);
  assert.equal(await fs.readFile(path.join(app, 'Plugins', 'Crlf.js'), 'utf8'), 'a\r\nc\r\n', 'line endings kept');
});

test('a linked Plugins folder is refused', { skip: process.platform === 'win32' }, async t => {
  const { root, app, instance } = await fixture(t);
  await fs.rm(path.join(app, 'Plugins'), { recursive: true });
  await fs.symlink(root, path.join(app, 'Plugins'));
  await assert.rejects(listIw4mPlugins(instance), { code: 'IW4M_PLUGIN_PATH_INVALID' });
});

test('page: enabling needs server.code, a running IW4MAdmin locks changes, bundled plugins cannot be removed', async () => {
  const { build } = await import('esbuild');
  const { fileURLToPath } = await import('node:url');
  const bundle = await build({
    stdin: { contents: `import React from 'react'; import {renderToStaticMarkup} from 'react-dom/server'; import {Iw4mPluginPanel} from './lib/instance-iw4m-plugins.jsx'; export const render = props => renderToStaticMarkup(React.createElement(Iw4mPluginPanel, props));`, resolveDir: fileURLToPath(new URL('../', import.meta.url)), loader: 'jsx' },
    bundle: true, platform: 'node', format: 'esm', write: false, jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
    banner: { js: `import {createRequire as testCreateRequire} from 'node:module'; const require = testCreateRequire(${JSON.stringify(new URL('../package.json', import.meta.url).href)});` },
  });
  const { render } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
  const data = { running: false, configs: ['Welcome.json'], plugins: [{ name: 'Welcome.dll', state: 'ENABLED', bundled: true, sha256: 'a' }, { name: 'Votify.dll', state: 'DISABLED', bundled: false, sha256: 'b' }] };
  const admin = render({ data, permissions: { manage: true, code: true }, de: false });
  assert.match(admin, />Enable</);
  assert.equal(admin.match(/Remove \(archive\)/g).length, 1);
  const operator = render({ data, permissions: { manage: true, code: false }, de: false });
  assert.match(operator, />Disable</);
  assert.doesNotMatch(operator, />Enable<|Remove/);
  assert.match(render({ data: { ...data, running: true }, permissions: { manage: true, code: true }, de: false }), /stop it to make changes[\s\S]*<button disabled="">Disable</);
});
