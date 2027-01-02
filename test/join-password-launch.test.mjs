import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createRconFixture } from './support/rcon-instance-fixture.mjs';

// The join password stored in the vault reaches a local core as g_password, through the private launch file only.
const join = 'Join-Pass+24';
async function fixture(t) {
  const value = await createRconFixture();
  t.after(value.cleanup);
  const change = async (id, secret) => value.manager.changeCredential(id, 'join',
    { expectedSha256: (await value.credentialService.status()).sha256, ...(secret === null ? {} : { value: secret }) }, secret === null);
  // The first stored secret creates and unlocks the vault.
  const setJoin = async (id, secret) => { await value.setRcon(id, 'RconPass-join'); await change(id, secret); };
  return { ...value, setJoin, removeJoin: id => change(id, null) };
}

test('join password: sent in the launch file as g_password, never as an argument', async t => {
  const { manager, children, create, setJoin, store } = await fixture(t);
  await create('join-a');
  await setJoin('join-a', join);
  assert.equal(store.get('join-a').joinPassword, true);
  const child = children.get((await manager.launch('join-a')).pid);
  assert.equal(child.execedSettings.g_password, join);
  assert.ok(!child.args.join(' ').includes(join));
});

test('join password: a locked vault refuses the start instead of opening the server', async t => {
  const { manager, children, create, setJoin, credentialService } = await fixture(t);
  await create('join-b');
  await setJoin('join-b', join);
  credentialService.lock();
  await assert.rejects(manager.launch('join-b'), { code: 'JOIN_PASSWORD_UNAVAILABLE' });
  assert.equal(children.size, 0);
});

test('join password: removing it lifts the block', async t => {
  const { manager, children, create, setJoin, removeJoin, credentialService, store } = await fixture(t);
  await create('join-c');
  await setJoin('join-c', join);
  await removeJoin('join-c');
  assert.equal(store.get('join-c').joinPassword, false);
  credentialService.lock();
  const child = children.get((await manager.launch('join-c')).pid);
  assert.equal(child.execedSettings.g_password, undefined);
});

test('join password: server.cfg cannot override it, a g_password line there is refused', async t => {
  const { manager, children, create, setJoin, store } = await fixture(t);
  await create('join-d');
  await setJoin('join-d', join);
  await fs.appendFile(store.get('join-d').configPath, 'set g_password ""\n');
  await assert.rejects(manager.launch('join-d'), { code: 'CONFIG_SCHEMA_INVALID' });
  assert.equal(children.size, 0);
});

test('join password: a clone does not inherit the marker', async t => {
  const { create, setJoin, store } = await fixture(t);
  await create('join-e');
  await setJoin('join-e', join);
  const clone = await store.clone('join-e', { id: 'join-f', name: 'copy', port: store.get('join-e').port + 1 });
  assert.equal(clone.joinPassword, false);
});

test('join password: a server that never confirms the launch file is stopped, it could be open', async t => {
  const value = await createRconFixture({ printExecing: false, managerOptions: { launchFileWaitMs: 300 } });
  t.after(value.cleanup);
  await value.create('join-g');
  await value.setRcon('join-g', 'RconPass-join');
  await value.manager.changeCredential('join-g', 'join', { expectedSha256: (await value.credentialService.status()).sha256, value: join });
  await assert.rejects(value.manager.launch('join-g'), { code: 'JOIN_PASSWORD_UNCONFIRMED' });
  assert.notEqual((await value.manager.status('join-g')).runtime.status, 'RUNNING');
});
