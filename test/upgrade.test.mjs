// Block 24 phase D: today's backend starts on data saved by earlier releases (4.18.3 to 4.18.31).
// The fixtures were written by those releases themselves (scripts/make-upgrade-fixtures.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { e2eBackend, hashTree, claimFixedRoot, FIXED_ROOT_MARKER } from './support/e2e-backend.mjs';
import os from 'node:os';
import { openVault } from '../lib/credential-vault-codec.mjs';
import { STANDS, UPGRADE_ADMIN, VAULT_PASSPHRASE, RCON_PASSWORD, upgradeRoot } from '../scripts/make-upgrade-fixtures.mjs';
import { normalizeCod4xVersion, normalizeFpsPromodVersion } from '../lib/component-versions.mjs';

const FIXTURES = fileURLToPath(new URL('./fixtures/upgrade/', import.meta.url));
const skip = process.platform !== 'linux' && 'the fixtures are Linux instances with Linux paths';

// Files a start or a login rewrites by design: the audit trail, the session store, monitor samples.
const VOLATILE = /^data\/(config\/(audit\/|sessions\.json$|auth-sessions\.json$)|monitor\/)/;

test('a fixed upgrade root never replaces a folder it did not create', async t => {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'cod4x-upgrade-claim-'));
  t.after(() => fs.rm(parent, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const root = path.join(parent, 'root');
  await fs.mkdir(root);
  await fs.writeFile(path.join(root, 'keep.txt'), 'user data');
  await assert.rejects(claimFixedRoot(root), /not an upgrade fixture root/);
  assert.equal(await fs.readFile(path.join(root, 'keep.txt'), 'utf8'), 'user data');
  await fs.rm(path.join(root, 'keep.txt'));
  await claimFixedRoot(root); // empty: taken
  await fs.writeFile(path.join(root, 'old.txt'), 'leftover');
  await claimFixedRoot(root); // marked: replaced
  assert.deepEqual(await fs.readdir(root), [FIXED_ROOT_MARKER]);
});

for (const stand of STANDS) {
  test(`upgrade from ${stand.name} (${stand.note})`, { skip }, async t => {
    const from = path.join(FIXTURES, stand.name, 'root');
    const expected = JSON.parse(await fs.readFile(path.join(FIXTURES, stand.name, 'expected.json'), 'utf8'));
    const backend = await e2eBackend(t, { seeded: { from, root: upgradeRoot(stand.name), credentials: UPGRADE_ADMIN, vaultPassphrase: stand.minimal ? null : VAULT_PASSPHRASE } });
    const { request, root } = backend;
    const coreBefore = crypto.createHash('sha256').update(await fs.readFile(path.join(from, 'core', 'cod4x18_dedrun'))).digest('hex');

    // Instances: same ids, ports and paths; core labels of earlier releases are migrated (#84).
    const listed = await request('/api/instances');
    assert.equal(listed.status, 200, JSON.stringify(listed.json));
    const byId = new Map(listed.json.instances.map(instance => [instance.id, instance]));
    assert.deepEqual([...byId.keys()].sort(), expected.instances.map(instance => instance.id).sort());
    for (const saved of expected.instances) {
      const instance = byId.get(saved.id);
      assert.equal(instance.port, saved.port, saved.id);
      assert.equal(instance.homePath, path.join(root, 'data', 'servers', saved.id));
      assert.equal(instance.serverCore.version, normalizeCod4xVersion(saved.savedCoreLabel), `${saved.id} core label`);
    }

    // Vault: unlocked with the old passphrase (e2eBackend did that), the old secrets still bound.
    const vault = await request('/api/credentials/vault');
    assert.equal(vault.json.vault.initialized, !stand.minimal);
    for (const instance of expected.instances) {
      const credentials = await request(`/api/instances/${instance.id}/credentials`);
      assert.equal(credentials.status, 200, JSON.stringify(credentials.json));
      const shouldHave = expected.vaultEntries.some(entry => entry.instance === instance.id && entry.kind === 'rcon');
      assert.equal(Boolean(credentials.json.credentials.rcon?.configured), shouldHave, `${instance.id} rcon`);
    }
    // The stored secret itself still decrypts to what the old release was given.
    if (!stand.minimal) {
      const envelope = JSON.parse(await fs.readFile(path.join(root, 'data', 'credential-vault', 'vault.json'), 'utf8'));
      const document = JSON.parse(Buffer.from(await openVault(envelope, VAULT_PASSPHRASE)).toString('utf8'));
      for (const entry of expected.vaultEntries.filter(entry => entry.kind === 'rcon')) {
        const record = document.credentials.find(value => value.instanceId === entry.instance && value.kind === 'rcon');
        assert.equal(record?.value, RCON_PASSWORD, `${entry.instance} rcon value`);
      }
    }
    if (stand.minimal) await assert.rejects(fs.access(path.join(root, 'data', 'credential-vault', 'vault.json')), { code: 'ENOENT' }, 'no vault is created on start');

    // Restore points of earlier releases stay listed and verify.
    const points = await request('/api/instances/upgrade-a/restore-points');
    assert.equal(points.status, 200, JSON.stringify(points.json));
    assert.ok(points.json.points.length >= expected.restorePoints, `${points.json.points.length} restore points`);
    for (const point of points.json.points) {
      assert.equal(point.valid, true, point.pointId);
      const integrity = await request(`/api/instances/upgrade-a/restore-points/${point.pointId}/integrity`);
      assert.equal(integrity.status, 200, JSON.stringify(integrity.json));
      assert.equal(integrity.json.valid, true, `${point.pointId} integrity`);
    }

    const profiles = await request('/api/config/profiles');
    for (const name of expected.profiles) assert.ok(profiles.json.profiles.some(profile => profile.name === name), name);

    // The standard server's adopted core: still verified by its SHA-256, labels migrated (#84).
    if (expected.runtime) {
      const preflight = await request('/api/runtime/preflight');
      assert.equal(preflight.json.core.verified, true, JSON.stringify(preflight.json.core.reasons));
      assert.equal(preflight.json.core.manifest.cod4x, normalizeCod4xVersion(expected.runtime.savedCod4x));
      assert.equal(preflight.json.core.manifest.fpsPromod, normalizeFpsPromodVersion(expected.runtime.savedFpsPromod));
      const status = await request('/api/runtime/status');
      assert.equal(status.json.runtime.cod4x, normalizeCod4xVersion(expected.runtime.savedCod4x));
    }
    const coreAfter = crypto.createHash('sha256').update(await fs.readFile(path.join(root, 'core', 'cod4x18_dedrun'))).digest('hex');
    assert.equal(coreAfter, coreBefore, 'the core file is never rewritten');

    // The first start migrates nothing on disk: no old file is removed or rewritten, nothing new
    // is written except the volatile files. A second start then changes nothing either.
    // alerts.json (Web Push keys) is left out of the fixtures, so the first start creates it.
    const generated = file => file === 'data/config/alerts.json' && !backend.seededHashes.has(file);
    const changedFiles = (before, after) => [...new Set([...before.keys(), ...after.keys()])].filter(file => !VOLATILE.test(file) && before.get(file) !== after.get(file) && !(before === backend.seededHashes && generated(file)));
    await backend.stop();
    const first = await hashTree(root);
    for (const file of backend.seededFiles) assert.ok(first.has(file.split(path.sep).join('/')), `${file} was removed`);
    assert.deepEqual(changedFiles(backend.seededHashes, first), [], 'files changed by the first start');
    await backend.restart();
    await backend.stop();
    assert.deepEqual(changedFiles(first, await hashTree(root)), [], 'files changed by a second start');
  });
}
