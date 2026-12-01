// Block 24 phase J: today's backend on a COPY of a real CONTROL data folder (the userData folder of an
// installed release, e.g. %APPDATA%\cod4x-control-installer). Skipped unless COD4X_UPGRADE_DATA names
// that copy; the copy itself is copied again into a temp folder, so not even the copy is changed.
//   COD4X_UPGRADE_DATA=<copy> node --test test/upgrade-real-data.test.mjs
// Optional, typed by the owner on the machine (never stored): COD4X_UPGRADE_USER and
// COD4X_UPGRADE_PASSWORD to log in and list the instances, COD4X_UPGRADE_VAULT to unlock the vault.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { e2eBackend, hashTree } from './support/e2e-backend.mjs';

const source = process.env.COD4X_UPGRADE_DATA;
const skip = !source && 'set COD4X_UPGRADE_DATA to a copy of a real data folder';
// Written by a start or a login by design: audit trail, sessions, monitor samples, logs. Electron's own
// caches (only the desktop shell touches them) are left out of the comparison.
const VOLATILE = /^data\/(config\/(audit\/|sessions\.json$|auth-sessions\.json$)|monitor\/|logs\/)/;
const ELECTRON = /^data\/(Cache|Code Cache|GPUCache|DawnCache|DawnGraphiteCache|DawnWebGPUCache|Local Storage|Session Storage|Network|Shared Dictionary|blob_storage|Crashpad|Preferences$|Local State$|SharedStorage|Trust Tokens|TransportSecurity$|Cookies|DIPS|WebStorage|Partitions)/;
const counted = file => !VOLATILE.test(file) && !ELECTRON.test(file);

test('today\'s backend starts on a copy of real data, keeps every file and migrates nothing on disk', { skip, timeout: 180_000 }, async t => {
  const user = process.env.COD4X_UPGRADE_USER, password = process.env.COD4X_UPGRADE_PASSWORD;
  const credentials = user && password ? { username: user, password } : null;
  // Instance records keep absolute paths below the original data folder; CONTROL refuses a registry whose
  // paths do not match its own data root. The original root is read from those records (or given as
  // COD4X_UPGRADE_ORIGINAL_ROOT) and rewritten to the test's data root while copying.
  const registry = await fs.readFile(path.join(source, 'config', 'server-instances.json'), 'utf8').then(JSON.parse, () => null);
  const homePath = registry?.instances?.[0]?.homePath;
  const rewriteFrom = process.env.COD4X_UPGRADE_ORIGINAL_ROOT || (homePath ? homePath.replace(/[\\/]servers[\\/][^\\/]+$/, '') : null);
  const backend = await e2eBackend(t, { prefix: 'cod4x-upgrade-real-', seeded: { from: path.resolve(source), into: 'data', rewriteFrom, credentials, vaultPassphrase: credentials ? process.env.COD4X_UPGRADE_VAULT || null : null } });
  const { request, root } = backend;
  console.log(`instances in the copy: ${registry?.instances?.length ?? 0}${rewriteFrom ? `, paths moved from ${rewriteFrom}` : ''}`);
  assert.doesNotMatch(backend.diagnostics(), /registry unavailable/, 'every registry loads');

  const status = await request('/api/auth/status');
  assert.equal(status.status, 200, JSON.stringify(status.json));
  assert.equal(status.json.initialized, true, 'the existing users are recognised (no new setup asked for)');
  if (credentials) {
    const instances = await request('/api/instances');
    assert.equal(instances.status, 200, JSON.stringify(instances.json));
    assert.equal(instances.json.instances.length, registry?.instances?.length ?? 0, 'every saved instance is listed');
    console.log(`instances: ${instances.json.instances.length}`);
    const vault = await request('/api/credentials/vault');
    assert.equal(vault.status, 200, JSON.stringify(vault.json));
  }

  // alerts.json (Web Push keys) is created by the first start when an older release had none.
  const generated = (before, file) => file === 'data/config/alerts.json' && !before.has(file);
  const changed = (before, after) => [...new Set([...before.keys(), ...after.keys()])].filter(file => counted(file) && before.get(file) !== after.get(file) && !generated(before, file));
  await backend.stop();
  const first = await hashTree(root);
  const relative = file => file.split(path.sep).join('/');
  for (const file of backend.seededFiles) assert.ok(first.has(relative(file)), `${file} was removed`);
  assert.deepEqual(changed(backend.seededHashes, first), [], 'files changed by the first start');
  await backend.restart();
  await backend.stop();
  assert.deepEqual(changed(first, await hashTree(root)), [], 'files changed by a second start');
  console.log(`checked ${backend.seededFiles.length} files from ${source}`);
});
