import test from 'node:test';
import assert from 'node:assert/strict';
import { ServerInstanceManager } from '../lib/server-instance-manager.mjs';

function manager({ fail = false, busy = false } = {}) {
  const changed = [];
  const instance = { id: 'server-a', platform: 'linux', homePath: '/srv/a', basePath: '/srv/base', port: 28960, serverCore: { executablePath: '/srv/core', version: '21.2' } };
  const store = { get: id => { if (id !== 'server-a') throw Object.assign(new Error('missing'), { code: 'INSTANCE_NOT_FOUND' }); return instance; }, validatePaths: async () => {} };
  const runtimeFactory = () => ({ loadRuntimeState: async () => {}, reconcileRuntimeState: async () => {}, busy });
  const credentialService = {
    set: async () => { if (fail) throw Object.assign(new Error('VAULT_CONFLICT'), { code: 'VAULT_CONFLICT' }); return { verified: true }; },
    remove: async () => ({ verified: true }),
  };
  return { changed, value: new ServerInstanceManager({ store, runtimeFactory, credentialService, onCredentialChanged: (id, kind) => changed.push([id, kind]) }) };
}

test('changeCredential calls onCredentialChanged after success, not on failure', async () => {
  const ok = manager();
  await ok.value.changeCredential('server-a', 'b3db', { value: 'x', expectedSha256: 'y' });
  await ok.value.changeCredential('server-a', 'b3db', { expectedSha256: 'y' }, true);
  await ok.value.changeCredential('server-a', 'rcon', { value: 'x', expectedSha256: 'y' });
  assert.deepEqual(ok.changed, [['server-a', 'b3db'], ['server-a', 'b3db'], ['server-a', 'rcon']]);
  const failing = manager({ fail: true });
  await assert.rejects(failing.value.changeCredential('server-a', 'b3db', { value: 'x', expectedSha256: 'y' }), { code: 'VAULT_CONFLICT' });
  assert.deepEqual(failing.changed, []);
});

test('b3db can change while the game server runs; server credentials still need a stopped server', async () => {
  const running = manager({ busy: true });
  await running.value.changeCredential('server-a', 'b3db', { value: 'x', expectedSha256: 'y' });
  await assert.rejects(running.value.changeCredential('server-a', 'rcon', { value: 'x', expectedSha256: 'y' }), { code: 'INSTANCE_RUNTIME_BUSY' });
  assert.deepEqual(running.changed, [['server-a', 'b3db']]);
});

test('C2: changeCredential waits for the credential-changed hook and reports its failure', async () => {
  let finished = false;
  const slow = manager();
  slow.value.onCredentialChanged = async () => { await new Promise(resolve => setTimeout(resolve, 20)); finished = true; };
  await slow.value.changeCredential('server-a', 'b3db', { value: 'x', expectedSha256: 'y' });
  assert.equal(finished, true);
  const failing = manager();
  failing.value.onCredentialChanged = async () => { throw Object.assign(new Error('B3_DATABASE_STATE_INVALID'), { code: 'B3_DATABASE_STATE_INVALID' }); };
  await assert.rejects(failing.value.changeCredential('server-a', 'b3db', { value: 'x', expectedSha256: 'y' }), { code: 'B3_DATABASE_STATE_INVALID' });
});

test('the RCON password cannot change while IW4MAdmin runs, other kinds can', async () => {
  const { value } = manager();
  value.iw4mService = { isRunning: async () => true, companion: { run: (id, action) => action() } };
  await assert.rejects(value.changeCredential('server-a', 'rcon', { value: 'x', expectedSha256: 'y' }), { code: 'INSTANCE_RUNTIME_BUSY' });
  await value.changeCredential('server-a', 'b3db', { value: 'x', expectedSha256: 'y' });
});

test('an RCON change waits for the IW4MAdmin companion lock (a start in progress)', async () => {
  const { value } = manager();
  let release; const held = new Promise(resolve => { release = resolve; });
  let ran = false;
  value.iw4mService = { isRunning: async () => false, companion: { run: async (id, action) => { await held; return action(); } } };
  const change = value.changeCredential('server-a', 'rcon', { value: 'x', expectedSha256: 'y' }).then(() => { ran = true; });
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(ran, false);
  release();
  await change;
  assert.equal(ran, true);
});
