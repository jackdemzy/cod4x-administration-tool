import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseDotnetRuntimes, probeDotnet, evaluateIw4mDependencies, Iw4mEnvironment, validDotnetPath } from '../lib/iw4m-dependencies.mjs';
import { IW4M_RELEASES, IW4M_DEFAULT_RELEASE, IW4M_DB_BOOTSTRAP_RELEASE, IW4M_CONSTANTS, iw4mReleaseByTag } from '../lib/iw4m-release.mjs';
import { iw4mMessage } from '../lib/iw4m-messages.mjs';

const WINDOWS = [
  'Microsoft.AspNetCore.App 9.0.11 [C:\\Program Files\\dotnet\\shared\\Microsoft.AspNetCore.App]',
  'Microsoft.AspNetCore.App 10.0.2 [C:\\Program Files\\dotnet\\shared\\Microsoft.AspNetCore.App]',
  'Microsoft.NETCore.App 10.0.2 [C:\\Program Files\\dotnet\\shared\\Microsoft.NETCore.App]',
  'Microsoft.WindowsDesktop.App 10.0.2 [C:\\Program Files\\dotnet\\shared\\Microsoft.WindowsDesktop.App]'
].join('\r\n');
const LINUX = 'Microsoft.AspNetCore.App 10.0.16 [/usr/lib/dotnet/shared/Microsoft.AspNetCore.App]\nMicrosoft.NETCore.App 10.0.16 [/usr/lib/dotnet/shared/Microsoft.NETCore.App]\n';
const rt = (name, version) => parseDotnetRuntimes(`Microsoft.${name} ${version} [/x]`)[0];
const base = { release: IW4M_DEFAULT_RELEASE, gameLog: 'games_mp.log', gameLogSync: '1', port: 1624, portFree: true, portUsedBy: null, b3Enabled: false };
const codeOf = (result, id) => result.rows.find(row => row.id === id).code;

test('parseDotnetRuntimes reads Windows and Linux output and ignores garbage', () => {
  const windows = parseDotnetRuntimes(`${WINDOWS}\r\nnot a runtime\r\n\r\n`);
  assert.equal(windows.length, 4);
  assert.deepEqual(windows[1], { name: 'Microsoft.AspNetCore.App', version: '10.0.2', major: 10, prerelease: false });
  assert.deepEqual(parseDotnetRuntimes(LINUX).map(runtime => runtime.name), ['Microsoft.AspNetCore.App', 'Microsoft.NETCore.App']);
  assert.deepEqual(rt('NETCore.App', '10.0.0-rc.2.25502.107'), { name: 'Microsoft.NETCore.App', version: '10.0.0-rc.2.25502.107', major: 10, prerelease: true });
  assert.deepEqual(parseDotnetRuntimes('garbage\nMicrosoft.NETCore.App ten [x]'), []);
});

test('probeDotnet runs --list-runtimes without a shell; a missing binary is IW4M_DOTNET_MISSING', async () => {
  const calls = [];
  const runtimes = await probeDotnet('/opt/dotnet/dotnet', { execFileAsync: async (file, args, options) => { calls.push({ file, args, options }); return { stdout: LINUX }; } });
  assert.equal(runtimes.length, 2);
  assert.equal(calls[0].file, '/opt/dotnet/dotnet');
  assert.deepEqual(calls[0].args, ['--list-runtimes']);
  assert.equal(calls[0].options.shell, false);
  await assert.rejects(probeDotnet('dotnet', { execFileAsync: async () => { throw Object.assign(new Error('spawn dotnet ENOENT'), { code: 'ENOENT' }); } }), { code: 'IW4M_DOTNET_MISSING' });
});

test('evaluateIw4mDependencies: all good is ready', () => {
  const result = evaluateIw4mDependencies({ ...base, runtimes: parseDotnetRuntimes(LINUX) });
  assert.equal(result.ready, true);
  assert.deepEqual(result.rows.map(row => row.id), ['dotnet', 'aspnetcore', 'game-log', 'port', 'b3']);
});

test('evaluateIw4mDependencies: .NET cases', () => {
  assert.equal(codeOf(evaluateIw4mDependencies({ ...base, runtimes: [] }), 'dotnet'), 'IW4M_DOTNET_MISSING');
  assert.equal(codeOf(evaluateIw4mDependencies({ ...base, runtimes: parseDotnetRuntimes(LINUX), dotnetError: 'IW4M_DOTNET_MISSING' }), 'dotnet'), 'IW4M_DOTNET_MISSING');
  const netOnly = evaluateIw4mDependencies({ ...base, runtimes: [rt('NETCore.App', '10.0.2')] });
  assert.equal(codeOf(netOnly, 'dotnet'), undefined);
  assert.equal(codeOf(netOnly, 'aspnetcore'), 'IW4M_DOTNET_INCOMPATIBLE');
  const nine = evaluateIw4mDependencies({ ...base, runtimes: [rt('NETCore.App', '9.0.23'), rt('AspNetCore.App', '9.0.11')] });
  assert.equal(codeOf(nine, 'dotnet'), 'IW4M_DOTNET_INCOMPATIBLE');
  assert.equal(codeOf(nine, 'aspnetcore'), 'IW4M_DOTNET_INCOMPATIBLE');
  // What the Windows ASP.NET Core installer alone leaves behind (spike part 2).
  const aspOnly = evaluateIw4mDependencies({ ...base, runtimes: [rt('AspNetCore.App', '10.0.16'), rt('NETCore.App', '9.0.23')] });
  assert.equal(aspOnly.ready, false);
  assert.equal(codeOf(aspOnly, 'dotnet'), 'IW4M_DOTNET_INCOMPATIBLE');
  for (const lang of ['en', 'de']) {
    const text = iw4mMessage('IW4M_DOTNET_INCOMPATIBLE', lang);
    assert.match(text, /\.NET Runtime 10/);
    assert.match(text, /ASP\.NET Core Runtime 10/);
    assert.match(text, /Hosting Bundle/);
  }
  const preview = evaluateIw4mDependencies({ ...base, runtimes: [rt('NETCore.App', '10.0.0-rc.2.25502.107'), rt('AspNetCore.App', '10.0.0-rc.2.25502.107')] });
  assert.equal(codeOf(preview, 'dotnet'), 'IW4M_DOTNET_INCOMPATIBLE');
  assert.equal(codeOf(preview, 'aspnetcore'), 'IW4M_DOTNET_INCOMPATIBLE');
});

test('evaluateIw4mDependencies: game log, port and B3', () => {
  const runtimes = parseDotnetRuntimes(LINUX);
  assert.equal(codeOf(evaluateIw4mDependencies({ ...base, runtimes, gameLog: '' }), 'game-log'), 'IW4M_GAME_LOG_NOT_CONFIGURED');
  assert.equal(codeOf(evaluateIw4mDependencies({ ...base, runtimes, gameLogSync: '0' }), 'game-log'), 'IW4M_GAME_LOG_NOT_CONFIGURED');
  assert.equal(codeOf(evaluateIw4mDependencies({ ...base, runtimes, portFree: false }), 'port'), 'IW4M_PORT_IN_USE');
  assert.equal(codeOf(evaluateIw4mDependencies({ ...base, runtimes, portUsedBy: 'other-instance' }), 'port'), 'IW4M_PORT_IN_USE');
  assert.equal(codeOf(evaluateIw4mDependencies({ ...base, runtimes, port: 80 }), 'port'), 'IW4M_SETTINGS_INVALID');
  assert.equal(codeOf(evaluateIw4mDependencies({ ...base, runtimes, b3Enabled: true }), 'b3'), 'IW4M_B3_CONFLICT');
});

test('evaluateIw4mDependencies fails closed when a probe is missing', () => {
  const runtimes = parseDotnetRuntimes(LINUX);
  for (const missing of ['portFree', 'b3Enabled', 'gameLogSync', 'gameLog', 'port']) {
    const input = { ...base, runtimes };
    delete input[missing];
    assert.equal(evaluateIw4mDependencies(input).ready, false, `${missing} omitted`);
    assert.equal(evaluateIw4mDependencies({ ...input, [missing]: undefined }).ready, false, `${missing} undefined`);
  }
  assert.equal(codeOf(evaluateIw4mDependencies({ ...base, runtimes, portFree: undefined }), 'port'), 'IW4M_PORT_IN_USE');
  assert.equal(codeOf(evaluateIw4mDependencies({ ...base, runtimes, b3Enabled: undefined }), 'b3'), 'IW4M_B3_CONFLICT');
  assert.equal(codeOf(evaluateIw4mDependencies({ ...base, runtimes, gameLogSync: undefined }), 'game-log'), 'IW4M_GAME_LOG_NOT_CONFIGURED');
  assert.equal(codeOf(evaluateIw4mDependencies({ ...base, runtimes, gameLogSync: '4' }), 'game-log'), 'IW4M_GAME_LOG_NOT_CONFIGURED');
  for (const sync of ['1', '2', '3', 2]) assert.equal(codeOf(evaluateIw4mDependencies({ ...base, runtimes, gameLogSync: sync }), 'game-log'), undefined, `g_logsync ${sync}`);
  assert.equal(evaluateIw4mDependencies().ready, false);
});

test('release pin and bootstrap release', () => {
  assert.equal(IW4M_DEFAULT_RELEASE.sha256, '145d1b37ff17ab79303cb2abb61486d943620d3cef0a23988a0600ab7657b2bc');
  assert.equal(IW4M_DEFAULT_RELEASE.bytes, 36056382);
  assert.equal(IW4M_DEFAULT_RELEASE.needsDbBootstrap, true);
  const url = new URL(IW4M_DEFAULT_RELEASE.url);
  assert.equal(url.protocol, 'https:');
  assert.equal(url.hostname, 'github.com');
  assert.equal(IW4M_DB_BOOTSTRAP_RELEASE.sha256, '5c00c45297e3ee80cbc3d042561253a4673319ff3c5e641ab89aae6a1977fe1e');
  assert.equal(new URL(IW4M_DB_BOOTSTRAP_RELEASE.url).hostname, 'github.com');
  assert.ok(!IW4M_RELEASES.some(release => release.tag === IW4M_DB_BOOTSTRAP_RELEASE.tag), 'bootstrap release is never offered for install');
  assert.equal(iw4mReleaseByTag(IW4M_DB_BOOTSTRAP_RELEASE.tag), null);
  assert.ok(Object.isFrozen(IW4M_RELEASES) && Object.isFrozen(IW4M_RELEASES[0]) && Object.isFrozen(IW4M_DB_BOOTSTRAP_RELEASE));
  assert.equal(IW4M_CONSTANTS.noConfirmFlag, '--no-confirm');
  assert.equal(IW4M_CONSTANTS.healthPath, '/api/server');
  assert.equal(IW4M_CONSTANTS.rconParser, 'CoD4 X - win_mingw-x86 build 1056 Dec 12 2020');
});

async function scratch(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'iw4m-env-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  return directory;
}

test('Iw4mEnvironment saves and reloads an absolute dotnetPath with mode 0600 and probes it', async t => {
  const directory = await scratch(t);
  const bin = path.join(directory, 'dotnet-home');
  await fs.mkdir(bin, { mode: 0o755 });
  await fs.chmod(bin, 0o755);
  const dotnet = path.join(bin, process.platform === 'win32' ? 'dotnet.exe' : 'dotnet');
  await fs.writeFile(dotnet, '', { mode: 0o755 });
  const probed = [];
  const env = new Iw4mEnvironment(path.join(directory, 'iw4m-environment.json'), { execFileAsync: async file => { probed.push(file); return { stdout: LINUX }; } });
  assert.deepEqual(await env.read(), { dotnetPath: null, updatedAt: null });
  const saved = await env.save({ dotnetPath: dotnet });
  assert.equal(saved.dotnetPath, dotnet);
  assert.deepEqual(await env.read(), saved);
  if (process.platform !== 'win32') assert.equal((await fs.stat(env.file)).mode & 0o777, 0o600);
  const checked = await env.check();
  assert.equal(checked.dotnetError, null);
  assert.equal(checked.runtimes.length, 2);
  assert.deepEqual(probed, [dotnet]);
  await env.save({ dotnetPath: null });
  await env.check();
  assert.deepEqual(probed, [dotnet, 'dotnet'], 'without an override dotnet on PATH is probed');
});

test('Iw4mEnvironment refuses relative paths, control characters, other names and extra keys', async t => {
  const env = new Iw4mEnvironment(path.join(await scratch(t), 'iw4m-environment.json'));
  for (const input of [{ dotnetPath: 'dotnet' }, { dotnetPath: '/opt/dot\nnet/dotnet' }, { dotnetPath: '/usr/bin/python3' }, { dotnetPath: '/usr/bin/dotnet', extra: 1 }, null, []]) {
    await assert.rejects(env.save(input), { code: 'IW4M_SETTINGS_INVALID' }, JSON.stringify(input));
  }
  assert.throws(() => validDotnetPath(42), { code: 'IW4M_SETTINGS_INVALID' });
});

test('Iw4mEnvironment refuses a dotnet in a world-writable directory', { skip: process.platform === 'win32' }, async t => {
  const directory = await scratch(t);
  const open = path.join(directory, 'open');
  await fs.mkdir(open);
  await fs.chmod(open, 0o777);
  const dotnet = path.join(open, 'dotnet');
  await fs.writeFile(dotnet, '', { mode: 0o755 });
  const env = new Iw4mEnvironment(path.join(directory, 'iw4m-environment.json'));
  await assert.rejects(env.save({ dotnetPath: dotnet }), { code: 'B3_PATH_WRITABLE_BY_OTHERS' });
  await fs.writeFile(env.file, JSON.stringify({ version: 1, dotnetPath: dotnet, updatedAt: 'x' }));
  const checked = await env.check();
  assert.equal(checked.dotnetError, 'B3_PATH_WRITABLE_BY_OTHERS');
});
