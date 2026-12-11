import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ServerInstanceStore } from '../lib/server-instance-store.mjs';
import { normalizeIw4mSettings, normalizeIw4mInstalledTag } from '../lib/iw4m-settings.mjs';

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cod4x-instance-store-iw4m-'));
  t.after(() => fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const basePath = path.join(root, 'game');
  const executablePath = path.join(root, 'core', 'cod4x18_dedrun.exe');
  await fs.mkdir(path.join(basePath, 'main'), { recursive: true });
  await fs.mkdir(path.join(basePath, 'zone'), { recursive: true });
  await fs.mkdir(path.dirname(executablePath));
  await fs.writeFile(path.join(basePath, 'main', 'pak0.iwd'), 'fixture');
  await fs.writeFile(path.join(basePath, 'zone', 'common.ff'), 'fixture');
  await fs.writeFile(executablePath, 'unverified fixture');
  const options = { root: path.join(root, 'servers'), registryFile: path.join(root, 'instances.json'), checkPort: async () => {} };
  const store = new ServerInstanceStore(options);
  await store.load();
  const input = { id: 'public-01', name: 'Public 01', platform: 'windows', serverCore: { executablePath, version: '21.3' }, basePath, port: 28960 };
  return { store, input, options };
}

test('normalizeIw4mSettings: defaults, round trip values and refusals', () => {
  assert.deepEqual(normalizeIw4mSettings(undefined), { enabled: false, port: 1624, whitelist: [] });
  assert.deepEqual(normalizeIw4mSettings({}), { enabled: false, port: 1624, whitelist: [] });
  assert.deepEqual(normalizeIw4mSettings({ enabled: true, port: 1700, whitelist: ['192.168.1.10', '2001:db8::1', '192.168.1.10'] }), { enabled: true, port: 1700, whitelist: ['192.168.1.10', '2001:db8::1'] });
  assert.deepEqual(normalizeIw4mSettings({ whitelist: ['192.168.1.0/24', '2001:db8::/32'] }).whitelist, ['192.168.1.0/24', '2001:db8::/32'], 'CIDR ranges as in the IW4MAdmin wiki');
  for (const bad of [{ port: 0 }, { port: 80 }, { port: 65536 }, { port: '1624' }, { port: 1624.5 }, { whitelist: ['not-an-ip'] }, { whitelist: ['10.0.0.0/33'] }, { whitelist: ['2001:db8::/129'] }, { whitelist: ['10.0.0.0/8/1'] }, { whitelist: ['10.0.0.0/x'] }, { whitelist: 'x' },
    { whitelist: Array.from({ length: 33 }, (_, i) => `10.0.0.${i}`) }, { enabled: 'yes' }, { extra: 1 }, [], 'x']) {
    assert.throws(() => normalizeIw4mSettings(bad), { code: 'IW4M_SETTINGS_INVALID' }, JSON.stringify(bad));
  }
  assert.equal(normalizeIw4mInstalledTag(undefined), null);
  assert.equal(normalizeIw4mInstalledTag('2026.11.23.2'), '2026.11.23.2');
  assert.throws(() => normalizeIw4mInstalledTag('../x'), { code: 'IW4M_SETTINGS_INVALID' });
});

test('store: iw4m defaults on create and on legacy records', async t => {
  const { store, input, options } = await fixture(t);
  const created = await store.create(input);
  assert.deepEqual(created.iw4m, { enabled: false, port: 1624, whitelist: [] });
  assert.equal(created.iw4mInstalledTag, null);
  const raw = JSON.parse(await fs.readFile(options.registryFile, 'utf8'));
  delete raw.instances[0].iw4m; delete raw.instances[0].iw4mInstalledTag;
  await fs.writeFile(options.registryFile, JSON.stringify(raw));
  const reloaded = new ServerInstanceStore(options); await reloaded.load();
  assert.deepEqual(reloaded.get('public-01').iw4m, { enabled: false, port: 1624, whitelist: [] });
  assert.equal(reloaded.get('public-01').iw4mInstalledTag, null);
});

test('store: setIw4m and setIw4mInstalledTag persist across a reload', async t => {
  const { store, input, options } = await fixture(t);
  await store.create(input);
  const updated = await store.setIw4m('public-01', { enabled: true, port: 1700, whitelist: ['192.168.1.10'] });
  assert.deepEqual(updated.iw4m, { enabled: true, port: 1700, whitelist: ['192.168.1.10'] });
  await store.setIw4mInstalledTag('public-01', '2026.11.23.2');
  const reloaded = new ServerInstanceStore(options); await reloaded.load();
  assert.deepEqual(reloaded.get('public-01').iw4m, { enabled: true, port: 1700, whitelist: ['192.168.1.10'] });
  assert.equal(reloaded.get('public-01').iw4mInstalledTag, '2026.11.23.2');
  await assert.rejects(store.setIw4m('public-01', { port: 80 }), { code: 'IW4M_SETTINGS_INVALID' });
  assert.equal(store.get('public-01').iw4m.port, 1700, 'a refused change keeps the stored value');
});

test('store: a webfront port is unique across instances and a clone does not inherit iw4m', async t => {
  const { store, input } = await fixture(t);
  await store.create(input);
  await store.setIw4m('public-01', { enabled: true, port: 1624 });
  await store.setIw4mInstalledTag('public-01', '2026.11.23.2');
  const clone = await store.clone('public-01', { id: 'public-02', name: 'Public 02', port: 28961 });
  assert.deepEqual(clone.iw4m, { enabled: false, port: 1624, whitelist: [] });
  assert.equal(clone.iw4mInstalledTag, null);
  await assert.rejects(store.setIw4m('public-02', { enabled: true, port: 1624 }), { code: 'IW4M_PORT_IN_USE' });
  assert.equal((await store.setIw4m('public-02', { enabled: true, port: 1625 })).iw4m.port, 1625);
  // Disabled instances keep the default port without blocking anyone (Codex #129).
  await store.setIw4m('public-02', { enabled: false, port: 1624 });
  await store.setIw4m('public-01', { enabled: false, port: 1624 });
  assert.equal((await store.setIw4m('public-02', { enabled: true, port: 1624 })).iw4m.enabled, true);
  await assert.rejects(store.setIw4m('public-01', { enabled: true, port: 1624 }), { code: 'IW4M_PORT_IN_USE' });
});

test('store: restoring a record cannot bring back a webfront port another instance now listens on', async t => {
  const { store, input } = await fixture(t);
  await store.create(input);
  await store.setIw4m('public-01', { enabled: true, port: 1624 });
  const old = store.get('public-01');
  await store.setIw4m('public-01', { enabled: true, port: 1625 });
  await store.clone('public-01', { id: 'public-02', name: 'Public 02', port: 28961 });
  await store.setIw4m('public-02', { enabled: true, port: 1624 });
  await assert.rejects(store.checkRecord('public-01', old), { code: 'IW4M_PORT_IN_USE' });
  await assert.rejects(store.replaceRecord('public-01', old), { code: 'IW4M_PORT_IN_USE' });
  assert.equal(store.get('public-01').iw4m.port, 1625);
});

test('store: creating an instance cannot take an enabled webfront port another instance listens on', async t => {
  const { store, input } = await fixture(t);
  await store.create(input);
  await store.setIw4m('public-01', { enabled: true, port: 1624 });
  await assert.rejects(store.create({ ...input, id: 'public-02', name: 'Public 02', port: 28961, iw4m: { enabled: true, port: 1624 } }), { code: 'IW4M_PORT_IN_USE' });
  assert.throws(() => store.get('public-02'), { code: 'INSTANCE_NOT_FOUND' });
});
