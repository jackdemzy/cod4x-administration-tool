// Block 24 phase D: today's backend starts on data saved by earlier releases (4.18.3 to 4.18.31).
// The fixtures were written by those releases themselves (scripts/make-upgrade-fixtures.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { e2eBackend } from './support/e2e-backend.mjs';
import { STANDS, UPGRADE_ADMIN, VAULT_PASSPHRASE, upgradeRoot } from '../scripts/make-upgrade-fixtures.mjs';
import { normalizeCod4xVersion, normalizeFpsPromodVersion } from '../lib/component-versions.mjs';

const FIXTURES = new URL('./fixtures/upgrade/', import.meta.url);
const skip = process.platform !== 'linux' && 'the fixtures are Linux instances with Linux paths';

// Files a start or a login rewrites by design: the audit trail, the session store, monitor samples.
const VOLATILE = /^data\/(config\/(audit\/|sessions\.json$|auth-sessions\.json$)|monitor\/)/;

async function listFiles(root, relative = '') {
  const out = new Map();
  for (const entry of await fs.readdir(path.join(root, relative), { withFileTypes: true })) {
    const rel = path.posix.join(relative, entry.name);
    if (entry.isDirectory()) for (const [key, value] of await listFiles(root, rel)) out.set(key, value);
    else if (entry.isFile()) out.set(rel, crypto.createHash('sha256').update(await fs.readFile(path.join(root, rel))).digest('hex'));
  }
  return out;
}

for (const stand of STANDS) {
  test(`upgrade from ${stand.name} (${stand.note})`, { skip }, async t => {
    const from = path.join(FIXTURES.pathname, stand.name, 'root');
    const expected = JSON.parse(await fs.readFile(path.join(FIXTURES.pathname, stand.name, 'expected.json'), 'utf8'));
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
    if (stand.minimal) await assert.rejects(fs.access(path.join(root, 'data', 'credential-vault', 'vault.json')), { code: 'ENOENT' }, 'no vault is created on start');

    // Restore points of earlier releases stay listed and verify.
    const points = await request('/api/instances/upgrade-a/restore-points');
    assert.equal(points.status, 200, JSON.stringify(points.json));
    assert.ok(points.json.points.length >= expected.restorePoints, `${points.json.points.length} restore points`);
    for (const point of points.json.points) {
      assert.equal(point.valid, true, point.pointId);
      const integrity = await request(`/api/instances/upgrade-a/restore-points/${point.pointId}/integrity`);
      assert.equal(integrity.status, 200, JSON.stringify(integrity.json));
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

    // Nothing of the old stand is deleted, and a second start changes nothing (idempotent).
    await backend.stop();
    const first = await listFiles(root);
    for (const file of backend.seededFiles) assert.ok(first.has(file.split(path.sep).join('/')), `${file} was removed`);
    await backend.restart();
    await backend.stop();
    const second = await listFiles(root);
    const changed = [...new Set([...first.keys(), ...second.keys()])].filter(file => !VOLATILE.test(file) && first.get(file) !== second.get(file));
    assert.deepEqual(changed, [], 'files changed by a second start');
  });
}
