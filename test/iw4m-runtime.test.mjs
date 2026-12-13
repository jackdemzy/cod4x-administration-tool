import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Iw4mRuntime, redactIw4mOutput, iw4mLaunchArguments } from '../lib/iw4m-runtime.mjs';
import { iw4mPaths } from '../lib/iw4m-config.mjs';
import { IW4M_CONSTANTS } from '../lib/iw4m-release.mjs';
import { createFakeB3Processes } from './support/fake-b3-process.mjs';

// Lifecycle against a process-table double and a scripted health probe. The real .NET run is the spike
// (docs/IW4MADMIN-SPIKE.md) and the native check of PR D.
async function fixture(t, { platform = 'linux', healthAfter = 3, ...options } = {}) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'cod4x-iw4m-runtime-'));
  t.after(() => fs.rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const fake = createFakeB3Processes();
  const paths = iw4mPaths({ homePath: home });
  await fs.mkdir(paths.app, { recursive: true });
  const events = [];
  const probe = { calls: 0, healthAfter };
  const health = async () => { probe.calls += 1; return probe.healthAfter !== null && probe.calls >= probe.healthAfter; };
  // Windows identity is the command line (CIM); the double derives it from argv.
  const inspect = async pid => { const identity = await fake.inspect(pid); return platform === 'linux' || !identity.alive ? identity : { ...identity, commandLine: identity.argv.join(' ') }; };
  const execCalls = [];
  const execFileAsync = async (file, args) => { execCalls.push([file, ...args]); fake.kill(Number(args[1]), 'SIGKILL'); return { stdout: '' }; };
  const make = () => new Iw4mRuntime({ instanceId: 'iw4m-test', platform, stateFile: paths.state, paths, spawn: fake.spawn, inspect, kill: fake.kill,
    execFileAsync, health, getuid: () => 1000, geteuid: () => 1000, env: { PATH: '/usr/bin', HOME: home, SECRET: 'poisoned' }, onEvent: event => events.push(event), startTimeoutMs: 300, stopTimeoutMs: 200, pollMs: 5, ...options });
  const runtime = make(); await runtime.load();
  return { home, fake, paths, events, probe, make, runtime, execCalls, launch: { dotnetPath: '/usr/lib/dotnet/dotnet' } };
}

test('start spawns dotnet Lib/IW4MAdmin.dll --no-confirm in app, without shell or foreign env, and waits for health', async t => {
  const { runtime, fake, launch, paths, probe, events } = await fixture(t);
  const state = await runtime.start(launch);
  assert.equal(state.status, 'RUNNING');
  assert.equal(probe.calls, 3);
  const [call] = fake.spawned;
  assert.deepEqual(call.args, ['Lib/IW4MAdmin.dll', IW4M_CONSTANTS.noConfirmFlag]);
  assert.deepEqual(iw4mLaunchArguments(), call.args);
  assert.deepEqual([call.file, call.options.cwd, call.options.shell, call.options.detached, call.options.stdio[0]], [launch.dotnetPath, paths.app, false, true, 'ignore']);
  assert.equal(call.options.env.DOTNET_CLI_TELEMETRY_OPTOUT, '1');
  assert.equal(Object.values(call.options.env).includes('poisoned'), false);
  assert.equal('SECRET' in call.options.env, false);
  assert.ok(events.some(event => event.event === 'iw4m.started'));
  await assert.rejects(runtime.start(launch), { code: 'IW4M_RUNNING' });
  assert.equal((await runtime.stop()).status, 'STOPPED');
});

test('health never true is IW4M_START_TIMEOUT and the child is killed', async t => {
  const { runtime, fake, launch } = await fixture(t, { healthAfter: null });
  await assert.rejects(runtime.start(launch), { code: 'IW4M_START_TIMEOUT' });
  assert.equal((await fake.inspect(fake.spawned[0].pid)).alive, false);
  assert.equal(runtime.state.status, 'FAILED');
  assert.equal(runtime.running, false);
});

test('an early exit is IW4M_START_FAILED', async t => {
  const { runtime, fake, launch } = await fixture(t, { healthAfter: null });
  fake.behaviour.exitDuringStartup = 1;
  await assert.rejects(runtime.start(launch), error => error.code === 'IW4M_START_FAILED' && error.exitCode === 1);
  assert.equal(runtime.state.lastError, 'IW4M_START_FAILED');
});

test('an early exit after the RCON retry message is IW4M_SERVER_UNREACHABLE without output in the error', async t => {
  const { runtime, fake, launch, paths } = await fixture(t, { healthAfter: null });
  // The child writes to its stdout file (Linux) right before it exits.
  const original = fake.spawn;
  runtime.spawn = (file, args, options) => {
    const child = original(file, args, options);
    setTimeout(() => child.stdout.emit('data', Buffer.from('IW4MAdmin.Application.Misc.NetworkException: NetworkException: Reached maximum retry attempts to send RCon data to server\n')), 1);
    return child;
  };
  fake.behaviour.exitDuringStartup = 1;
  const start = runtime.start(launch);
  await assert.rejects(start, error => error.code === 'IW4M_SERVER_UNREACHABLE' && error.message === 'IW4M_SERVER_UNREACHABLE' && !JSON.stringify(error).includes('RCon data'));
  assert.equal(runtime.state.lastError, 'IW4M_SERVER_UNREACHABLE');
});

test('an identity mismatch after health is IW4M_IDENTITY_MISMATCH', async t => {
  const { runtime, fake, launch, probe } = await fixture(t, { healthAfter: null });
  const start = runtime.start(launch);
  while (!fake.spawned.length) await new Promise(resolve => setTimeout(resolve, 2));
  await new Promise(resolve => setTimeout(resolve, 20));
  const child = fake.processes.get(fake.spawned[0].pid).child;
  let signalled = false; child.kill = () => { signalled = true; };
  fake.reuse(child.pid);
  probe.healthAfter = 0;
  await assert.rejects(start, { code: 'IW4M_IDENTITY_MISMATCH' });
  assert.equal(signalled, false); // the PID may belong to another process now
});

test('an effective root UID (sudo) on Linux is IW4M_ROOT_BLOCKED too', async t => {
  const { runtime, launch, fake } = await fixture(t, { geteuid: () => 0 });
  await assert.rejects(runtime.start(launch), { code: 'IW4M_ROOT_BLOCKED' });
  assert.equal(fake.spawned.length, 0);
});

test('a start whose process start time cannot be captured fails closed and stops its own child', async t => {
  const { runtime, launch, fake } = await fixture(t);
  runtime.inspect = async pid => ({ ...(await fake.inspect(pid)), startTime: null });
  await assert.rejects(runtime.start(launch), { code: 'IW4M_START_FAILED' });
  assert.equal(runtime.running, false);
  assert.equal(fake.processes.get(fake.spawned[0].pid).alive, false);
});

test('a child that does not exit after the failed start stays counted as running (no second start)', async t => {
  const { runtime, launch, fake } = await fixture(t);
  fake.behaviour.ignoreHandleKill = true;
  runtime.inspect = async pid => ({ ...(await fake.inspect(pid)), startTime: null });
  await assert.rejects(runtime.start(launch), { code: 'IW4M_START_FAILED' });
  assert.equal(runtime.running, true);
  assert.equal(runtime.state.status, 'STOPPING');
});

test('progress output with carriage returns past the limit keeps its tail', async t => {
  const { runtime, launch, fake } = await fixture(t);
  await runtime.start(launch);
  const child = fake.processes.get(fake.spawned[0].pid).child;
  child.stdout.emit('data', Buffer.from('progress 1%\r'.repeat(4000) + 'done\r'));
  assert.match(await runtime.outputTail(), /done/);
  await runtime.stop();
});

test('an empty secret list does not unlock the on-disk log', async t => {
  const { make, paths } = await fixture(t);
  await fs.mkdir(paths.logDir, { recursive: true });
  await fs.writeFile(path.join(paths.logDir, 'IW4MAdmin-x.log'), 'Connecting with RconPw42\n');
  const runtime = make(); await runtime.load({ secrets: [] });
  assert.equal((await runtime.logs()).iw4mLog, '');
});

test('restart holds the runtime from stop to start: a concurrent start is IW4M_RUNTIME_BUSY', async t => {
  const { runtime, launch } = await fixture(t);
  await runtime.start(launch);
  const restart = runtime.restart(launch);
  await assert.rejects(runtime.start(launch), { code: 'IW4M_RUNTIME_BUSY' });
  assert.equal((await restart).status, 'RUNNING');
  await runtime.stop();
});

test('a line longer than the output limit is dropped up to its end, also in the next chunk', async t => {
  const { runtime, launch, fake } = await fixture(t);
  await runtime.start(launch);
  const child = fake.processes.get(fake.spawned[0].pid).child;
  child.stdout.emit('data', Buffer.from('x'.repeat(40 * 1024) + 'Pass'));
  child.stdout.emit('data', Buffer.from('word=geheim123 tail\nnext line\n'));
  const output = await runtime.outputTail();
  assert.equal(output.includes('geheim123'), false);
  assert.match(output, /next line/);
  await runtime.stop();
});

test('a secret split across two chunks is never stored half', async t => {
  const { runtime, launch, fake, paths } = await fixture(t);
  await runtime.start({ ...launch, secrets: ['abcd1234xyz'] });
  const child = fake.processes.get(fake.spawned[0].pid).child;
  child.stdout.emit('data', Buffer.from('login with abcd12'));
  await runtime.persist();
  assert.equal((await fs.readFile(paths.state, 'utf8')).includes('abcd12'), false);
  assert.equal((await runtime.outputTail()).includes('abcd12'), false);
  child.stdout.emit('data', Buffer.from('34xyz done\n'));
  assert.match(await runtime.outputTail(), /login with \[redacted\] done/);
  await runtime.stop();
});

test('an over-long line without a break keeps the stored lines before it', async t => {
  const { runtime, launch, fake } = await fixture(t);
  await runtime.start(launch);
  const child = fake.processes.get(fake.spawned[0].pid).child;
  child.stdout.emit('data', Buffer.from('before the crash\n'));
  child.stdout.emit('data', Buffer.from('y'.repeat(40 * 1024)));
  assert.match(runtime.state.output, /before the crash/);
  await runtime.stop();
});

test('a stderr chunk between two parts of a stdout line does not split its secret', async t => {
  const { runtime, launch, fake } = await fixture(t);
  await runtime.start({ ...launch, secrets: ['AbcDef123'] });
  const child = fake.processes.get(fake.spawned[0].pid).child;
  child.stdout.emit('data', Buffer.from('rcon pass Abc'));
  child.stderr.emit('data', Buffer.from('warn\n'));
  child.stdout.emit('data', Buffer.from('Def123\n'));
  const output = await runtime.outputTail();
  assert.equal(output.includes('Def123'), false);
  assert.match(output, /rcon pass \[redacted\]/);
  await runtime.stop();
});

test('the run is on disk while the health gate still waits', async t => {
  const { runtime, launch, paths, probe } = await fixture(t, { healthAfter: null, startTimeoutMs: 200 });
  const pending = runtime.start(launch);
  await new Promise(resolve => setTimeout(resolve, 60));
  const stored = JSON.parse(await fs.readFile(paths.state, 'utf8'));
  assert.equal(stored.status, 'STARTING');
  assert.ok(stored.pid);
  await assert.rejects(pending, { code: 'IW4M_START_TIMEOUT' });
});

test('a run found again as STARTING after a backend restart is adopted and becomes RUNNING on a ready probe', async t => {
  const { runtime, launch, make, probe } = await fixture(t, { healthAfter: null, startTimeoutMs: 2000 });
  const pending = runtime.start(launch).catch(() => {});
  await new Promise(resolve => setTimeout(resolve, 60));
  const restarted = make(); await restarted.load();
  assert.equal(restarted.state.status, 'STARTING');
  assert.equal(restarted.running, true);
  probe.healthAfter = 0;
  assert.equal((await restarted.health()).status, 'HEALTHY');
  assert.equal(restarted.state.status, 'RUNNING');
  await pending;
});

test('a state file that cannot be written after the spawn stops the child and fails the start', async t => {
  const { runtime, launch, fake, paths } = await fixture(t);
  await fs.mkdir(paths.state, { recursive: true }); // a directory where the state file goes: persist fails
  await assert.rejects(runtime.start(launch), { code: 'IW4M_START_FAILED' });
  assert.equal(fake.processes.get(fake.spawned[0].pid).alive, false);
});

test('an unreadable state file blocks a start until the state is known', async t => {
  const { make, launch, paths } = await fixture(t);
  await fs.mkdir(path.dirname(paths.state), { recursive: true });
  await fs.writeFile(paths.state, '{broken');
  const runtime = make(); await runtime.load();
  await assert.rejects(runtime.start(launch), { code: 'IW4M_INSPECTION_FAILED' });
});

test('a valid but rejected state snapshot (wrong version or instance) also blocks a start', async t => {
  const { make, launch, paths } = await fixture(t);
  await fs.mkdir(path.dirname(paths.state), { recursive: true });
  await fs.writeFile(paths.state, JSON.stringify({ version: 2, instanceId: 'other' }));
  const runtime = make(); await runtime.load();
  assert.equal(runtime.stateUnknown, true);
  await assert.rejects(runtime.start(launch), { code: 'IW4M_INSPECTION_FAILED' });
});

test('setSecrets is additive: a rotated secret stays redacted in earlier output', async t => {
  const { runtime, launch, fake } = await fixture(t);
  await runtime.start({ ...launch, secrets: ['old-pass-1'] });
  fake.processes.get(fake.spawned[0].pid).child.stdout.emit('data', Buffer.from('rcon old-pass-1 here\n'));
  runtime.setSecrets(['new-pass-2']);
  assert.match(await runtime.outputTail(), /rcon \[redacted\] here/);
  await runtime.stop();
});

test('root on Linux is IW4M_ROOT_BLOCKED', async t => {
  const { runtime, launch, fake } = await fixture(t, { getuid: () => 0 });
  await assert.rejects(runtime.start(launch), { code: 'IW4M_ROOT_BLOCKED' });
  assert.equal(fake.spawned.length, 0);
});

test('reconcile after a backend restart keeps a matching process and marks a foreign PID LOST', async t => {
  const { runtime, make, fake, launch } = await fixture(t);
  const state = await runtime.start(launch);
  runtime.release();
  const second = make(); await second.load();
  assert.equal(second.state.status, 'RUNNING');
  assert.equal(second.running, true);
  fake.reuse(state.pid);
  const third = make(); await third.load();
  assert.equal(third.state.status, 'LOST');
  assert.equal(third.state.lastError, 'IW4M_PROCESS_LOST');
});

test('Windows stop kills the tree with taskkill /T /F at once', async t => {
  const { runtime, launch, execCalls } = await fixture(t, { platform: 'win32' });
  const state = await runtime.start(launch);
  assert.equal((await runtime.stop()).status, 'STOPPED');
  assert.deepEqual(execCalls, [['taskkill.exe', '/PID', String(state.pid), '/T', '/F']]);
});

test('Linux stop is SIGTERM first, SIGKILL after the timeout, never for a reused PID', async t => {
  const { runtime, fake, launch } = await fixture(t);
  fake.behaviour.ignoreTerm = true;
  let state = await runtime.start(launch);
  const kills = [];
  const original = runtime.kill; runtime.kill = (pid, signal) => { kills.push(signal); return original(pid, signal); };
  assert.equal((await runtime.stop()).status, 'STOPPED');
  assert.deepEqual(kills, ['SIGTERM', 'SIGKILL']);
  fake.behaviour.ignoreTerm = false;
  state = await runtime.start(launch);
  fake.reuse(state.pid);
  kills.length = 0;
  await assert.rejects(runtime.stop(), { code: 'IW4M_IDENTITY_MISMATCH' });
  assert.deepEqual(kills, []);
});

test('redactIw4mOutput hides rcon_password, JSON and key=value secrets and bare secret literals', () => {
  const text = [
    'rcon_password abc',
    '{ "Password": "s3cret", "Port": 28960 }',
    'SslCertificatePassword=pfxpw',
    'ConnectionString: Data Source=x;Password=y',
    'sending to server with key Zq9!',
    'password: hunter2'
  ].join('\n');
  const result = redactIw4mOutput(text, { secrets: ['Zq9!', 'xy'] });
  for (const secret of ['abc', 's3cret', 'pfxpw', 'Data Source=x', 'Password=y', 'Zq9!', 'hunter2']) assert.equal(result.includes(secret), false, secret);
  assert.match(result, /"Port": 28960/);
  assert.match(result, /"Password": "\[redacted\]"/);
  assert.equal(redactIw4mOutput('a xy b', { secrets: ['xy'] }), 'a [redacted] b');
});

test('persisted state and the logs view are redacted, including the instance RCON password', async t => {
  const { runtime, launch, paths } = await fixture(t, { platform: 'win32' });
  await runtime.start({ ...launch, secrets: ['RconPw42'] });
  const child = runtime;
  await fs.mkdir(paths.logDir, { recursive: true });
  await fs.writeFile(path.join(paths.logDir, 'IW4MAdmin-2026-12-09.log'), 'Connecting with RconPw42\n"Password": "s3cret"\nConnectionString=Data Source=db;Password=pw\n');
  await runtime.stop();
  const stored = await fs.readFile(paths.state, 'utf8');
  assert.equal(stored.includes('should-not-leak'), false);
  const logs = await child.logs();
  assert.equal(logs.logFile, 'IW4MAdmin-2026-12-09.log');
  for (const secret of ['RconPw42', 's3cret', 'Data Source=db', 'pw\n']) assert.equal(logs.iw4mLog.includes(secret), false, secret);
  assert.equal(logs.output.includes('should-not-leak'), false);
});

test('after a backend restart the on-disk log is served only with the secrets rehydrated', async t => {
  const { make, paths } = await fixture(t);
  await fs.mkdir(paths.logDir, { recursive: true });
  await fs.writeFile(path.join(paths.logDir, 'IW4MAdmin-x.log'), 'Connecting with RconPw42\n');
  const fresh = make(); await fresh.load();
  assert.equal((await fresh.logs()).iw4mLog, '');
  const rehydrated = make(); await rehydrated.load({ secrets: ['RconPw42'] });
  const log = (await rehydrated.logs()).iw4mLog;
  assert.match(log, /Connecting with \[redacted\]/);
});

test('a linked Log folder is refused by the logs view', async t => {
  const { runtime, home, paths } = await fixture(t);
  const outside = path.join(home, 'outside-logs');
  await fs.mkdir(outside);
  await fs.writeFile(path.join(outside, 'secret.log'), 'outside');
  await fs.symlink(outside, paths.logDir, 'dir');
  await assert.rejects(runtime.logs(), { code: 'INSTALL_ARCHIVE_INVALID' });
});

test('a second start keeps the live run\'s secrets for its output', async t => {
  const { runtime, fake, launch } = await fixture(t);
  await runtime.start({ ...launch, secrets: ['OldRcon99'] });
  fake.processes.get(fake.spawned[0].pid).child.stdout.emit('data', Buffer.from('rcon OldRcon99\n'));
  await assert.rejects(runtime.start({ ...launch, secrets: [] }), { code: 'IW4M_RUNNING' });
  assert.equal((await runtime.outputTail()).includes('OldRcon99'), false);
});

test('a linked logs folder is refused: no state written and no file removed through it', async t => {
  const { home, make, launch } = await fixture(t);
  const outside = path.join(home, 'outside-logs');
  await fs.mkdir(outside);
  await fs.writeFile(path.join(outside, 'iw4m-stdout.log'), 'foreign');
  await fs.rm(path.join(home, 'logs'), { recursive: true, force: true });
  await fs.symlink(outside, path.join(home, 'logs'), 'dir');
  const runtime = make();
  await assert.rejects(runtime.load(), { code: 'INSTALL_ARCHIVE_INVALID' });
  await assert.rejects(runtime.start(launch), { code: 'INSTALL_ARCHIVE_INVALID' });
  await assert.rejects(runtime.persist(), { code: 'INSTALL_ARCHIVE_INVALID' });
  assert.deepEqual(await fs.readdir(outside), ['iw4m-stdout.log']);
});

test('a linked app folder is refused before anything is spawned', async t => {
  const { home, paths, make, fake, launch } = await fixture(t);
  const outside = path.join(home, 'outside-app');
  await fs.mkdir(path.join(outside, 'Lib'), { recursive: true });
  await fs.rm(paths.app, { recursive: true, force: true });
  await fs.symlink(outside, paths.app, 'dir');
  await assert.rejects(make().start(launch), { code: 'INSTALL_ARCHIVE_INVALID' });
  assert.equal(fake.spawned.length, 0);
});

test('a secret cut by the output limit never shows up in part', async t => {
  const { runtime, fake, launch } = await fixture(t);
  await runtime.start({ ...launch, secrets: ['SECRETXYZ'] });
  const child = fake.processes.get(fake.spawned[0].pid).child;
  child.stdout.emit('data', Buffer.from('a'.repeat(10) + 'SECRETXYZ\n'));
  child.stdout.emit('data', Buffer.from('b'.repeat(32 * 1024 - 5)));
  assert.equal((await runtime.outputTail()).includes('XYZ'), false);
});

test('a start that fails validation keeps the last run\'s secrets for its output', async t => {
  const { runtime, fake, launch } = await fixture(t);
  await runtime.start({ ...launch, secrets: ['OldRcon77'] });
  fake.processes.get(fake.spawned[0].pid).child.stdout.emit('data', Buffer.from('rcon OldRcon77\n'));
  await runtime.stop();
  await assert.rejects(runtime.start({ secrets: [] }), { code: 'IW4M_DOTNET_MISSING' });
  assert.equal((await runtime.outputTail()).includes('OldRcon77'), false);
});

test('a stalled health probe makes health() answer not ready instead of hanging', async t => {
  const { runtime, launch } = await fixture(t, { probeTimeoutMs: 20 });
  await runtime.start(launch);
  runtime.probe = () => new Promise(() => {});
  const result = await runtime.health();
  assert.equal(result.ready, false);
  assert.equal(result.status, 'DEGRADED');
});

test('a hard-linked log file is not served by the logs view', async t => {
  const { home, paths, runtime } = await fixture(t);
  const outside = path.join(home, 'outside.log');
  await fs.writeFile(outside, 'foreign secret line\n');
  await fs.mkdir(paths.logDir, { recursive: true });
  await fs.link(outside, path.join(paths.logDir, 'IW4MAdmin-x.log'));
  runtime.setSecrets(['x-secret']);
  assert.equal((await runtime.logs()).iw4mLog.includes('foreign'), false);
});

test('output goes through pipes on Linux too: no raw output file on disk', async t => {
  const { runtime, fake, launch, paths } = await fixture(t);
  await fs.mkdir(path.dirname(paths.stdout), { recursive: true });
  await fs.writeFile(paths.stdout, 'old raw rcon_password x');
  await runtime.start(launch);
  assert.deepEqual(fake.spawned[0].options.stdio, ['ignore', 'pipe', 'pipe']);
  await assert.rejects(fs.access(paths.stdout), { code: 'ENOENT' });
  assert.equal((await runtime.outputTail()).includes('should-not-leak'), false);
  await runtime.stop();
});

test('a failed inspection never counts as stopped', async t => {
  const { runtime, launch } = await fixture(t);
  await runtime.start(launch);
  const inspect = runtime.inspect;
  runtime.inspect = async () => ({ alive: null });
  await assert.rejects(runtime.stop(), { code: 'IW4M_STOP_FAILED' });
  assert.equal(runtime.running, true);
  await assert.rejects(runtime.start(launch), { code: 'IW4M_RUNNING' });
  runtime.inspect = inspect;
  assert.equal((await runtime.stop()).status, 'STOPPED');
});

test('a health probe that never answers ends in IW4M_START_TIMEOUT, not a hang', async t => {
  const { runtime, launch } = await fixture(t, { health: () => new Promise(() => {}) });
  await assert.rejects(runtime.start(launch), { code: 'IW4M_START_TIMEOUT' });
  assert.notEqual(runtime.state.status, "STARTING");
});
