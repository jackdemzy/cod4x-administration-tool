import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { iw4mPaths, renderIw4mSettings, redactIw4mSettings, readIw4mSettings, writeIw4mSettings, restoreIw4mSettings, iw4mInside } from '../lib/iw4m-config.mjs';
import { IW4M_DEFAULT_SETTINGS } from '../lib/iw4m-default-settings.mjs';

const fixture = JSON.parse(await fs.readFile(new URL('./fixtures/iw4m/settings-after-run.json', import.meta.url), 'utf8'));
const LOG = path.resolve('/srv/cod4x/servers/public-01/main/logs/games_mp.log');
const base = { netPort: 28960, rconPassword: 'Rcon-Secret-123', gameLogFile: LOG, settings: { enabled: true, port: 1700, whitelist: ['192.168.1.10'] } };

test('iw4mPaths derives everything from the instance home', () => {
  const home = path.resolve('/srv/cod4x/servers/public-01');
  const paths = iw4mPaths({ homePath: home });
  assert.equal(paths.root, path.join(home, 'iw4madmin'));
  assert.equal(paths.app, path.join(home, 'iw4madmin', 'app'));
  assert.equal(paths.settings, path.join(home, 'iw4madmin', 'app', 'Configuration', 'IW4MAdminSettings.json'));
  assert.equal(paths.database, path.join(home, 'iw4madmin', 'app', 'Database'));
  assert.equal(paths.logDir, path.join(home, 'iw4madmin', 'app', 'Log'));
  assert.equal(paths.state, path.join(home, 'logs', 'iw4m-runtime-state.json'));
  assert.throws(() => iw4mPaths({ homePath: 'relative' }), { code: 'IW4M_SETTINGS_INVALID' });
});

test('owned keys are set exactly as in the plan', () => {
  const out = renderIw4mSettings({ existing: null, ...base });
  assert.equal(out.Webfront.Enabled, true);
  assert.equal(out.Webfront.BindUrl, 'http://0.0.0.0:1700');
  assert.equal(out.Webfront.EnableConnectionWhitelist, true);
  assert.deepEqual(out.Webfront.ConnectionWhitelist, ['192.168.1.10']);
  assert.equal(out.DatabaseProvider, 'sqlite');
  assert.equal(out.Servers.length, 1);
  assert.deepEqual(
    (({ IPAddress, Port, Password, ManualLogPath, RConParserVersion, EventParserVersion }) => ({ IPAddress, Port, Password, ManualLogPath, RConParserVersion, EventParserVersion }))(out.Servers[0]),
    { IPAddress: '127.0.0.1', Port: 28960, Password: 'Rcon-Secret-123', ManualLogPath: LOG, RConParserVersion: 'CoD4 X - win_mingw-x86 build 1056 Dec 12 2020', EventParserVersion: 'CoD4 X - win_mingw-x86 build 1056 Dec 12 2020' });
  assert.equal(renderIw4mSettings({ existing: null, ...base, settings: { port: 1624 } }).Webfront.EnableConnectionWhitelist, false);
});

test('a fresh install starts from the full default document and never writes MasterUrl', () => {
  const out = renderIw4mSettings({ existing: null, ...base });
  for (const key of Object.keys(IW4M_DEFAULT_SETTINGS)) assert.ok(key in out, key);
  assert.ok(Object.keys(out).length >= 40, 'not a minimal file');
  assert.equal('MasterUrl' in out, false);
  assert.equal('Id' in out, false);
  assert.ok(out.AutoMessagePeriod >= 60, 'passes the validation the minimal file failed');
});

test('keeps keys IW4MAdmin added', () => {
  const existing = structuredClone(fixture);
  existing.SomeFutureKey = { nested: [1, 2] };
  existing.Webfront.ThemePreset = 'custom-by-admin';
  existing.Servers[0].Rules = ['be nice'];
  const out = renderIw4mSettings({ existing, ...base });
  assert.equal(out.Id, fixture.Id);
  assert.equal(out.MasterUrl, fixture.MasterUrl, 'MasterUrl present in the file stays untouched');
  assert.deepEqual(out.SomeFutureKey, { nested: [1, 2] });
  assert.equal(out.Webfront.ThemePreset, 'custom-by-admin');
  assert.deepEqual(out.Webfront.PermissionSets, fixture.Webfront.PermissionSets);
  assert.deepEqual(out.Servers[0].Rules, ['be nice'], 'keys of the instance server entry survive');
  for (const key of Object.keys(fixture)) assert.ok(key in out, key);
  assert.equal(existing.Servers[0].Password, '<redacted>', 'the input is not changed');
});

test('a second server entry is replaced by the single instance entry', () => {
  const existing = structuredClone(fixture);
  existing.Servers = [{ ...fixture.Servers[0], Port: 28961, Rules: ['other'] }, { ...fixture.Servers[0], Port: 28960, Rules: ['mine'] }];
  const out = renderIw4mSettings({ existing, ...base });
  assert.equal(out.Servers.length, 1);
  assert.equal(out.Servers[0].Port, 28960);
  assert.deepEqual(out.Servers[0].Rules, ['mine'], 'the entry for this port is the one kept');
});

test('missing RCON password, bad log path or bad existing document are refused', () => {
  assert.throws(() => renderIw4mSettings({ existing: null, ...base, rconPassword: '' }), { code: 'RCON_PASSWORD_MISSING' });
  assert.throws(() => renderIw4mSettings({ existing: null, ...base, rconPassword: undefined }), { code: 'RCON_PASSWORD_MISSING' });
  assert.throws(() => renderIw4mSettings({ existing: null, ...base, gameLogFile: 'games_mp.log' }), { code: 'IW4M_GAME_LOG_NOT_CONFIGURED' });
  assert.throws(() => renderIw4mSettings({ existing: [], ...base }), { code: 'IW4M_SETTINGS_INVALID' });
  assert.throws(() => renderIw4mSettings({ existing: null, ...base, settings: { port: 80 } }), { code: 'IW4M_SETTINGS_INVALID' });
});

test('redaction hides passwords, the connection string and the id', () => {
  const doc = renderIw4mSettings({ existing: { ...structuredClone(fixture), ConnectionString: 'Data Source=x;Password=y', Id: 'abc' }, ...base });
  doc.Webfront.SslCertificatePassword = 'pfxpw';
  const out = redactIw4mSettings(doc);
  const text = JSON.stringify(out);
  for (const secret of ['Rcon-Secret-123', 'pfxpw', 'Password=y', '"abc"']) assert.ok(!text.includes(secret), secret);
  assert.equal(out.Servers[0].Password, '<redacted>');
  assert.equal(doc.Servers[0].Password, 'Rcon-Secret-123', 'redaction works on a copy');
  assert.equal(redactIw4mSettings(fixture).Webfront.SslCertificatePassword, null, 'null stays null');
});

test('write is atomic with mode 0600, restore puts back the previous text or removes the file', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'iw4m-config-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'Configuration', 'IW4MAdminSettings.json');
  const first = await writeIw4mSettings(file, { a: 1 }, { home: directory });
  assert.equal(first.previous, null);
  assert.deepEqual(await readIw4mSettings(file, { home: directory }), { a: 1 });
  if (process.platform !== 'win32') assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
  const second = await writeIw4mSettings(file, { a: 2 }, { home: directory });
  assert.deepEqual(JSON.parse(second.previous), { a: 1 });
  await restoreIw4mSettings(file, second.previous, { home: directory });
  assert.deepEqual(await readIw4mSettings(file, { home: directory }), { a: 1 });
  await restoreIw4mSettings(file, null, { home: directory });
  assert.equal(await readIw4mSettings(file, { home: directory }), null);
  assert.deepEqual(await fs.readdir(path.dirname(file)), [], 'no temp files left');
  await fs.writeFile(file, '\uFEFF{"b":true}');
  assert.deepEqual(await readIw4mSettings(file, { home: directory }), { b: true }, 'a BOM written by Windows tools is accepted');
  await fs.writeFile(file, '{broken');
  await assert.rejects(readIw4mSettings(file, { home: directory }), { code: 'IW4M_SETTINGS_INVALID' });
});

test('settings are never written through a linked Configuration folder', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'iw4m-config-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const outside = path.join(directory, 'outside');
  await fs.mkdir(outside);
  await fs.mkdir(path.join(directory, 'home', 'iw4madmin', 'app'), { recursive: true });
  await fs.symlink(outside, path.join(directory, 'home', 'iw4madmin', 'app', 'Configuration'), 'dir');
  const file = path.join(directory, 'home', 'iw4madmin', 'app', 'Configuration', 'IW4MAdminSettings.json');
  await assert.rejects(writeIw4mSettings(file, { secret: 1 }, { home: path.join(directory, 'home') }), { code: 'INSTALL_ARCHIVE_INVALID' });
  await assert.rejects(restoreIw4mSettings(file, 'x', { home: path.join(directory, 'home') }), { code: 'INSTALL_ARCHIVE_INVALID' });
  await assert.rejects(writeIw4mSettings(file, { secret: 1 }), { code: 'IW4M_SETTINGS_INVALID' });
  assert.deepEqual(await fs.readdir(outside), []);
});

test('iw4mInside accepts names that only start with two dots and refuses a real parent step', async () => {
  const root = path.join(os.tmpdir(), 'cod4x-iw4m-inside-does-not-exist');
  assert.equal(await iw4mInside(root, '..version'), path.join(root, '..version'));
  await assert.rejects(iw4mInside(root, '../x'), { code: 'INSTALL_ARCHIVE_INVALID' });
  await assert.rejects(iw4mInside(root, '..'), { code: 'INSTALL_ARCHIVE_INVALID' });
});

test('readIw4mSettings refuses a linked settings file and needs the home', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'cod4x-iw4m-read-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const outside = path.join(directory, 'outside.json');
  await fs.writeFile(outside, '{"foreign":true}');
  const home = path.join(directory, 'home');
  const file = path.join(home, 'Configuration', 'IW4MAdminSettings.json');
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.symlink(outside, file);
  await assert.rejects(readIw4mSettings(file, { home }), { code: 'INSTALL_ARCHIVE_INVALID' });
  await assert.rejects(readIw4mSettings(file), { code: 'IW4M_SETTINGS_INVALID' });
});
