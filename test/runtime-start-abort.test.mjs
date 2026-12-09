import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createRuntimeManager } from '../lib/runtime-manager.mjs';
import { createLinuxRuntimeAdapter, assertLinuxInstanceOwnership } from '../lib/linux-runtime-adapter.mjs';

// Security/debug check 2026-12-08 (H-1): a failure right after spawn left STARTING with an orphaned,
// unstoppable core and a blocked instance. These tests use a real native fixture process.
const exec = promisify(execFile);
const linuxOnly = { skip: process.platform !== 'linux' || process.getuid?.() === 0 };

async function fixture(port, inspectHook, { lostKills = 0 } = {}) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'cod4x-start-abort-'));
  const executable = path.join(directory, 'cod4x18_dedrun');
  const homePath = path.join(directory, 'instance');
  const stateFile = path.join(homePath, 'runtime.json');
  await fs.writeFile(path.join(directory, 'fixture.c'), 'extern int usleep(unsigned); int main(void){for(;;)usleep(100000);return 0;}');
  await exec('gcc', [path.join(directory, 'fixture.c'), '-o', executable]);
  const real = createLinuxRuntimeAdapter();
  const adapter = { ...real, inspectProcess: async pid => (await inspectHook(pid)) ?? real.inspectProcess(pid) };
  // lostKills: the first kills of a child do nothing (a kill that fails or is not delivered in time).
  const spawnChild = (...args) => { const child = spawn(...args); const kill = child.kill.bind(child); let lost = lostKills; child.kill = signal => (lost-- > 0 ? false : kill(signal)); return child; };
  const dependencies = { path, fs, crypto, process, spawn: spawnChild, execFileAsync: exec, linuxRuntimeAdapter: adapter, assertLinuxInstanceOwnership,
    dataPath: (...parts) => path.join(directory, ...parts),
    SERVER_CORE_DEFINITIONS: { linux: { executable: 'cod4x18_dedrun' }, windows: { executable: 'cod4x18_dedrun.exe' } },
    serverCoreDefinition: platform => ({ executable: platform === 'linux' ? 'cod4x18_dedrun' : 'cod4x18_dedrun.exe' }),
    normalizeServerPlatform: value => value, normalizeRuntimePath: value => value,
    resolveServerTarget: async () => ({ target: homePath, root: directory }),
    resolveRuntimeExecutable: async () => executable,
    verifiedRuntimeCoreStatus: async () => ({ verified: true, reasons: [] }),
    selectRuntimeBaseGamePath: value => value,
    resolveRuntimeLayout: async () => ({ coreWorkingDirectory: directory, filesystemBasePath: directory, filesystemHomePath: homePath }),
    mergeBaseGameState: (state, raw) => ({ ...state, ...raw }),
    policyState: { security: { allowedCod4xVersions: ['21.2'] } } };
  const runtime = createRuntimeManager(dependencies, { stateFile, ownership: { homePath, port }, seedState: { instanceId: 'abort-fixture', platform: 'linux' }, startVerifyTimeoutMs: 1500 });
  await runtime.loadRuntimeState();
  const launch = { relative: homePath, executablePath: executable, baseGamePath: directory, expectedCod4x: '21.2', platform: 'linux', args: ['+set', 'net_port', String(port)] };
  const alive = async () => (await exec('pgrep', ['-f', executable]).catch(() => ({ stdout: '' }))).stdout.trim();
  const cleanup = async () => { for (const pid of (await alive()).split('\n').filter(Boolean)) process.kill(Number(pid), 'SIGKILL'); await fs.rm(directory, { recursive: true, force: true }); };
  return { runtime, launch, stateFile, alive, cleanup };
}

test('a transient inspection failure right after spawn is retried and the start succeeds', linuxOnly, async () => {
  let failures = 1;
  const f = await fixture(49241, () => failures-- > 0 ? { alive: null, error: 'transient /proc read failure', errorCode: 'EIO' } : null);
  try {
    await f.runtime.startRuntime(f.launch);
    assert.equal(f.runtime.state.status, 'RUNNING');
    assert.ok(f.runtime.state.processCreatedAt);
    await f.runtime.stopRuntime();
    assert.equal(f.runtime.state.status, 'STOPPED');
    assert.equal(await f.alive(), '');
  } finally { await f.cleanup(); }
});

test('a persistent inspection failure after spawn ends the own child, persists FAILED and frees the instance', linuxOnly, async () => {
  let broken = true;
  const f = await fixture(49242, () => broken ? { alive: null, error: 'persistent /proc read failure', errorCode: 'EIO' } : null);
  try {
    await assert.rejects(f.runtime.startRuntime(f.launch), { code: 'RUNTIME_PROCESS_INSPECTION_FAILED' });
    assert.equal(f.runtime.state.status, 'FAILED');
    assert.equal(f.runtime.state.pid, null);
    assert.equal(f.runtime.state.processCreatedAt, null);
    assert.equal(f.runtime.busy, false);
    assert.equal(JSON.parse(await fs.readFile(f.stateFile, 'utf8')).status, 'FAILED');
    assert.equal(await f.alive(), '', 'the spawned core must not be left running');
    broken = false;
    await f.runtime.startRuntime(f.launch);
    assert.equal(f.runtime.state.status, 'RUNNING');
    await f.runtime.stopRuntime();
    assert.equal(await f.alive(), '');
  } finally { await f.cleanup(); }
});

test('a failed ownership check after spawn ends the own child and leaves FAILED, not STARTING', linuxOnly, async () => {
  const real = createLinuxRuntimeAdapter();
  let wrongOwner = true;
  // Report a foreign uid for the spawned process while the check is armed.
  const f = await fixture(49243, async pid => { if (!wrongOwner) return null; const info = await real.inspectProcess(pid); return info.alive ? { ...info, uid: info.uid + 1 } : info; });
  try {
    await assert.rejects(f.runtime.startRuntime(f.launch), { code: 'INSTANCE_PROCESS_IDENTITY_BLOCKED' });
    assert.equal(f.runtime.state.status, 'FAILED');
    assert.equal(f.runtime.busy, false);
    assert.equal(await f.alive(), '', 'the spawned core must not be left running');
    wrongOwner = false;
    await f.runtime.startRuntime(f.launch);
    assert.equal(f.runtime.state.status, 'RUNNING');
    await f.runtime.stopRuntime();
    assert.equal(await f.alive(), '');
  } finally { await f.cleanup(); }
});

// Codex review of #119: when the child does not end after the aborted start, its PID stays in the state (no new
// start, never inactive after a restart) and a stop ends it through the handle.
test('a child that survives the abort keeps blocking starts until a stop ends it through its handle', linuxOnly, async () => {
  let broken = true;
  const f = await fixture(49244, () => broken ? { alive: null, error: 'persistent /proc read failure', errorCode: 'EIO' } : null, { lostKills: 1 });
  try {
    await assert.rejects(f.runtime.startRuntime(f.launch), { code: 'RUNTIME_PROCESS_INSPECTION_FAILED' });
    assert.equal(f.runtime.state.status, 'FAILED');
    assert.ok(f.runtime.state.pid > 0, 'the live child keeps its PID in the state');
    assert.match(f.runtime.state.lastError, /did not end/);
    assert.ok(JSON.parse(await fs.readFile(f.stateFile, 'utf8')).pid > 0, 'also on disk');
    assert.notEqual(await f.alive(), '');
    await assert.rejects(f.runtime.startRuntime(f.launch), { code: 'RUNTIME_PROCESS_INSPECTION_FAILED' }, 'refused while the process cannot be inspected');
    broken = false;
    await assert.rejects(f.runtime.startRuntime(f.launch), /already running or requires recovery|identity/i, 'and refused once it can');
    await f.runtime.stopRuntime();
    assert.equal(f.runtime.state.status, 'STOPPED');
    assert.equal(f.runtime.state.pid, null);
    assert.equal(await f.alive(), '');
  } finally { await f.cleanup(); }
});
