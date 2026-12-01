import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { RemoteHostStore } from '../../lib/remote-host-store.mjs';
import { RemoteInstanceStore } from '../../lib/remote-instance-store.mjs';
import { RemoteStateStore } from '../../lib/remote-runtime-state.mjs';
import { RemoteInstanceManager } from '../../lib/remote-instance-manager.mjs';
import { createLoopbackServer, buildFakeCore } from './loopback-transport.mjs';

// A whole "remote" setup on this machine: the loopback server with a base game, the control PC side
// with a compiled fake core, the real host/instance/state stores and the real manager.
export const sha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex');

export async function createRemoteFixture(t, { ignoreTerm = false, timing = {}, backups = true, managerOptions = {}, buildCore = buildFakeCore } = {}) {
  const loopback = await createLoopbackServer();
  const local = await fs.mkdtemp(path.join(os.tmpdir(), 'cod4x-remote-fixture-'));
  t.after(async () => { await loopback.cleanup(); await fs.rm(local, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
  await fs.mkdir(loopback.path('game', 'main'), { recursive: true }); await fs.mkdir(loopback.path('game', 'zone'), { recursive: true });
  await fs.writeFile(loopback.path('game', 'main', 'pak0.iwd'), 'iwd'); await fs.writeFile(loopback.path('game', 'zone', 'common.ff'), 'ff');
  await fs.mkdir(loopback.path('servers'));
  const corePath = await buildCore(path.join(local, 'core'), 'cod4x18_dedrun', { ignoreTerm });
  const coreSha256 = sha256(await fs.readFile(corePath));

  const hostStore = new RemoteHostStore({ file: path.join(local, 'hosts.json'), inUse: id => instances.hasInstancesFor(id) });
  await hostStore.load();
  for (const id of ['lab-1', 'lab-2']) await hostStore.create({ id, label: id, host: `${id}.example.org`, port: 22, username: 'cod4x' });
  const instances = new RemoteInstanceStore({ file: path.join(local, 'instances.json'), hosts: hostStore });
  await instances.load();
  const state = new RemoteStateStore({ root: path.join(local, 'remote') });

  const connects = [], closes = [], audits = [];
  const control = { error: null, gate: null, session: loopback.session };
  const hosts = {
    store: hostStore,
    async connect(hostId) {
      connects.push(hostId);
      if (control.gate) await control.gate;
      if (control.error) throw Object.assign(new Error(control.error), { code: control.error });
      const session = Object.create(control.session);
      session.close = () => { closes.push(hostId); };
      return { session, uid: process.getuid(), gid: process.getgid() };
    },
  };
  const manager = new RemoteInstanceManager({
    instances, hosts, state, coreImportRoot: local, uploadChunkBytes: 64 * 1024, backupRoot: backups ? path.join(local, 'backups') : null,
    // startConfirmMs only bounds a failing start; 10 s, not 3 s (Phase J): under the full suite in WSL every fake
    // docker call is a new node process and the first alive look came later than 3 s.
    pollMs: 20, startConfirmMs: 10_000, startSettleMs: 60, stopGraceMs: 400, killWaitMs: 2000, ...timing, ...managerOptions,
    audit: (level, event, details) => audits.push({ level, event, ...details }),
  });
  let nextPort = 28960;
  const install = (id, overrides = {}) => manager.install({
    id, name: `Server ${id}`, hostId: 'lab-1', port: nextPort++, remoteRoot: loopback.path('servers'), basePath: loopback.path('game'),
    corePath, coreVersion: '21.3', expectedCoreSha256: coreSha256, ...overrides,
  });
  return { loopback, local, corePath, coreSha256, hostStore, instances, state, manager, install, connects, closes, audits, control };
}

export const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
// Monotonic (Phase J): the WSL2 wall clock can step by seconds.
export const until = async (predicate, ms = 3000) => { for (const end = performance.now() + ms; performance.now() < end; await new Promise(resolve => setTimeout(resolve, 20))) if (await predicate()) return true; return false; };
