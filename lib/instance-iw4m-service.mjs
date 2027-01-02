import net from 'node:net';
import { Iw4mRuntime } from './iw4m-runtime.mjs';
import { iw4mPaths, renderIw4mSettings, readIw4mSettings, writeIw4mSettings, restoreIw4mSettings, redactIw4mSettings } from './iw4m-config.mjs';
import { evaluateIw4mDependencies } from './iw4m-dependencies.mjs';
import { IW4M_CONSTANTS, IW4M_DEFAULT_RELEASE, iw4mReleaseByTag } from './iw4m-release.mjs';
import { installIw4m, rollbackIw4m, sweepIw4mDbBackups } from './iw4m-install.mjs';
import { normalizeIw4mSettings } from './iw4m-settings.mjs';
import { Iw4mApiClient, maskIw4mResult, validateIw4mQuery } from './iw4m-api.mjs';
import { maskPlayerData } from './b3-admin.mjs';
import { gameLogPath, modGameLog } from './b3-config.mjs';
import { ConfigEngineStorage } from './config-engine-storage.mjs';
import { createCompanionLock } from './companion-lock.mjs';
import { listIw4mPlugins, setIw4mPlugin, installIw4mPlugin, removeIw4mPlugin, listIw4mPluginConfigs, readIw4mPluginConfig, writeIw4mPluginConfig, readIw4mPluginCode, writeIw4mPluginCode } from './iw4m-plugins.mjs';

const fail = (code, extra) => { throw Object.assign(new Error(code), { code, ...extra }); };

// The webfront binds 0.0.0.0 (Rafiki 2026-12-09): free means free on all addresses.
export const tcpPortFree = port => new Promise(resolve => {
  const server = net.createServer();
  server.once('error', () => resolve(false));
  server.listen(port, '0.0.0.0', () => server.close(() => resolve(true)));
});

// Per-instance IW4MAdmin lifecycle (Block 25). Separate process, state file and runtime from the CoD4x server
// and from B3; both companions share the lock in lib/companion-lock.mjs. Audit events (onEvent) carry ids,
// tags, ports and counts only: never a password, IP, GUID, name or reason.
export class InstanceIw4mService {
  #runtimes = new Map();
  #apis = new Map();
  #probe = null;
  constructor({ store, credentials, environment, b3 = null, exclusive = (id, action) => action(), guard = (id, action, options) => options.change(), pointStore = null,
    companion = createCompanionLock(), configEngine = new ConfigEngineStorage(), runtimeFactory = options => new Iw4mRuntime(options), apiFactory = options => new Iw4mApiClient(options),
    installFn = installIw4m, rollbackFn = rollbackIw4m, portCheck = tcpPortFree, serverReachable = async () => false, recoveryCheck = async () => {},
    onEvent = () => {}, dependencyCacheMs = 30_000, now = () => Date.now(), fetchImpl = fetch }) {
    Object.assign(this, { store, credentials, environment, b3, exclusive, guard, pointStore, companion, configEngine, runtimeFactory, apiFactory, installFn, rollbackFn, portCheck, serverReachable, recoveryCheck, onEvent, dependencyCacheMs, now, fetchImpl });
  }
  // IW4MAdmin answers /api/server without a login once its webfront is up (spike).
  async #healthy(id) {
    try {
      const response = await this.fetchImpl(`http://127.0.0.1:${this.store.get(id).iw4m.port}${IW4M_CONSTANTS.healthPath}`, { redirect: 'manual', signal: AbortSignal.timeout(3000) });
      return response.status === 200;
    } catch { return false; }
  }
  // The literals the runtime redacts from its log; undefined (vault locked or busy) serves no raw log.
  async #secrets(id) {
    if (!this.credentials) return undefined;
    try { return await this.credentials.withRuntimeCredentials(id, c => [c.rcon, c.iw4m && JSON.parse(c.iw4m.toString()).password].filter(Boolean).map(String)); }
    catch { return undefined; }
  }
  #live(runtime) { return runtime.running || runtime.stateUnknown === true; }
  async #runtime(id) {
    if (!this.#runtimes.has(id)) {
      const instance = this.store.get(id), paths = iw4mPaths(instance);
      const runtime = this.runtimeFactory({ instanceId: id, platform: instance.platform, stateFile: paths.state, paths, health: () => this.#healthy(id), onEvent: this.onEvent });
      this.#runtimes.set(id, (async () => { await runtime.load({ secrets: await this.#secrets(id) }); return runtime; })().catch(error => { this.#runtimes.delete(id); throw error; }));
    }
    return this.#runtimes.get(id);
  }
  #api(id) {
    const { port } = this.store.get(id).iw4m;
    if (this.#apis.get(id)?.port !== port) this.#apis.set(id, { port, api: this.apiFactory({ port, account: () => this.credentials.withRuntimeCredentials(id, c => (c.iw4m ? JSON.parse(c.iw4m.toString()) : null)) }) });
    return this.#apis.get(id).api;
  }
  // A cached login session must not outlive the vault lock: the API is only used while the vault is unlocked.
  async #unlockedApi(id) {
    if ((await this.credentials.status()).locked) { this.#apis.delete(id); fail('VAULT_LOCKED'); }
    return this.#api(id);
  }
  async #gameLog(instance) {
    const entries = (await this.configEngine.read(instance)).entries;
    const value = name => entries.find(entry => entry.name === name)?.value;
    let gameLog = null;
    try { gameLog = gameLogPath(instance, modGameLog(instance, value('g_log'))); } catch { /* reported as a dependency row */ }
    return { gameLog, gameLogSync: value('g_logsync') };
  }
  async #b3Active(id) { return Boolean(this.store.get(id).b3?.enabled) || (this.b3 ? (await this.b3.isRunning(id)) || (await this.b3.stateUnknown?.(id)) === true : false); }
  // Delete guard: only a live process blocks, a merely enabled setting does not.
  async isRunning(id) {
    if (!this.store.get(id).iw4mInstalledTag && !this.#runtimes.has(id)) return false;
    return this.#live(await this.#runtime(id));
  }
  async isEnabledOrRunning(id) {
    const instance = this.store.get(id);
    if (instance.iw4m?.enabled) return true;
    if (!instance.iw4mInstalledTag && !this.#runtimes.has(id)) return false;
    return this.#live(await this.#runtime(id));
  }
  // The .NET probe spawns `dotnet`; dashboards reuse a recent result.
  async #dotnet(fresh) {
    if (!fresh && this.#probe && this.now() - this.#probe.at < this.dependencyCacheMs) return this.#probe.value;
    const value = await this.environment.check();
    this.#probe = { at: this.now(), value };
    return value;
  }
  async dependencies(id, { fresh = false } = {}) {
    const instance = this.store.get(id), { port } = instance.iw4m;
    const probe = await this.#dotnet(fresh), log = await this.#gameLog(instance), runtime = await this.#runtime(id);
    const portUsedBy = this.store.list().find(other => other.id !== id && other.iw4m?.enabled && other.iw4m.port === port)?.id ?? null;
    // Our own running IW4MAdmin holds the port; only a stopped one needs a free port.
    const portFree = runtime.running ? true : await this.portCheck(port);
    const result = evaluateIw4mDependencies({ runtimes: probe.runtimes, dotnetError: probe.dotnetError, release: iw4mReleaseByTag(instance.iw4mInstalledTag) ?? IW4M_DEFAULT_RELEASE,
      gameLog: log.gameLog, gameLogSync: log.gameLogSync, port, portFree, portUsedBy, b3Enabled: await this.#b3Active(id) });
    return { ...result, environment: probe.environment, checkedAt: new Date(this.now()).toISOString() };
  }
  async status(id) {
    const instance = this.store.get(id), runtime = await this.#runtime(id);
    await runtime.reconcile();
    const health = await runtime.health();
    const vault = this.credentials?.instanceStatus ? await this.credentials.instanceStatus(id).catch(() => null) : null, account = vault?.iw4m ?? null;
    return { instanceId: id, installed: Boolean(instance.iw4mInstalledTag), installedTag: instance.iw4mInstalledTag, latestTag: IW4M_DEFAULT_RELEASE.tag, settings: instance.iw4m, account, vaultSha256: vault?.sha256 ?? null,
      runtime: runtime.stateUnknown ? { ...runtime.snapshot(), status: 'UNKNOWN' } : runtime.snapshot(), health: runtime.stateUnknown ? { ...health, status: 'UNKNOWN' } : health, exposure: { bindAll: true, port: instance.iw4m.port }, heartbeat: 'iw4madmin-default', heartbeatHost: await this.#heartbeatHost(instance) };
  }
  // The host of MasterUrl from the settings file, or null when the file names none (IW4MAdmin's default master).
  async #heartbeatHost(instance) {
    try {
      const url = (await readIw4mSettings(iw4mPaths(instance).settings, { home: instance.homePath }))?.MasterUrl;
      return typeof url === 'string' && url ? new URL(url).host || null : null;
    } catch { return null; }
  }
  async setSettings(id, input, actor = null) {
    const settings = normalizeIw4mSettings(input);
    return this.companion.run(id, async () => {
      if (this.#live(await this.#runtime(id))) fail('IW4M_RUNNING');
      if (settings.enabled && await this.#b3Active(id)) fail('IW4M_B3_CONFLICT');
      const saved = await this.store.setIw4m(id, settings);
      this.#apis.delete(id);
      this.onEvent({ event: 'iw4m.settings_changed', instanceId: id, actor, port: settings.port, whitelistCount: settings.whitelist.length });
      return saved.iw4m;
    });
  }
  async setAccount(id, input, actor = null) {
    const result = await this.credentials.setIw4mAccount(id, input);
    this.#apis.delete(id);
    this.onEvent({ event: 'iw4m.account_set', instanceId: id, actor, clientId: result.clientId });
    return result;
  }
  // Install, update and rollback share the lock with start/stop and take the instance lock like a config change.
  #change(id, event, change) {
    return this.companion.run(id, () => this.exclusive(id, async () => {
      const instance = this.store.get(id), runtime = await this.#runtime(id);
      await runtime.reconcile();
      const result = await change({ instance, running: this.#live(runtime) });
      this.onEvent({ event, instanceId: id, ...result.event });
      return result.value;
    }));
  }
  async install(id, actor = null) {
    return this.#change(id, 'iw4m.installed', async ({ instance, running }) => {
      const value = await this.installFn({ instance, release: IW4M_DEFAULT_RELEASE, guard: this.guard, store: this.store, pointStore: this.pointStore, actor, running, gameLogFile: (await this.#gameLog(instance)).gameLog, bootstrapOptions: { dotnetPath: (await this.environment.read()).dotnetPath || 'dotnet' } });
      return { value, event: { actor, tag: value.tag } };
    });
  }
  async update(id, actor = null) {
    return this.#change(id, 'iw4m.updated', async ({ instance, running }) => {
      if (!instance.iw4mInstalledTag) fail('IW4M_NOT_INSTALLED'); // checked under the lock: a rollback may have cleared it
      const value = await this.installFn({ instance, release: IW4M_DEFAULT_RELEASE, guard: this.guard, store: this.store, pointStore: this.pointStore, actor, running, gameLogFile: (await this.#gameLog(instance)).gameLog, bootstrapOptions: { dotnetPath: (await this.environment.read()).dotnetPath || 'dotnet' } });
      return { value, event: { actor, tag: value.tag } };
    });
  }
  async rollback(id, pointId, actor = null) {
    return this.#change(id, 'iw4m.rolled_back', async ({ instance, running }) => {
      const value = await this.rollbackFn({ instance, pointId, store: this.store, pointStore: this.pointStore, guard: this.guard, actor, running });
      return { value, event: { actor, pointId } };
    });
  }
  // Plugins (2027-01-01). Changes only while IW4MAdmin is stopped: it loads them at its start.
  async plugins(id) {
    const instance = this.store.get(id);
    if (!instance.iw4mInstalledTag) return { installed: false, running: false, plugins: [], configs: [] };
    const runtime = await this.#runtime(id);
    await runtime.reconcile();
    return { installed: true, running: this.#live(runtime), plugins: await listIw4mPlugins(instance), configs: await listIw4mPluginConfigs(instance) };
  }
  #pluginChange(id, event, actor, details, change) {
    return this.#change(id, event, async ({ instance, running }) => {
      if (running) fail('IW4M_RUNNING');
      if (!instance.iw4mInstalledTag) fail('IW4M_NOT_INSTALLED');
      await this.recoveryCheck(id);
      const value = await change(instance);
      return { value: value ?? null, event: { actor, ...details } };
    });
  }
  async setPlugin(id, file, enabled, sha256, actor = null) {
    return this.#pluginChange(id, enabled ? 'iw4m.plugin.enabled' : 'iw4m.plugin.disabled', actor, { file, sha256 }, instance => setIw4mPlugin(instance, file, { enabled, sha256 }));
  }
  async installPlugin(id, sourcePath, actor = null) {
    return this.#pluginChange(id, 'iw4m.plugin.installed', actor, {}, instance => installIw4mPlugin(instance, sourcePath));
  }
  async removePlugin(id, file, sha256, actor = null) {
    return this.#pluginChange(id, 'iw4m.plugin.removed', actor, { file, sha256 }, instance => removeIw4mPlugin(instance, file, { sha256 }));
  }
  async pluginConfig(id, name) { return readIw4mPluginConfig(this.store.get(id), name); }
  async savePluginConfig(id, name, text, baseSha256, actor = null) {
    return this.#pluginChange(id, 'iw4m.plugin.config_saved', actor, { file: name }, instance => writeIw4mPluginConfig(instance, name, text, baseSha256));
  }
  async pluginCode(id, file) { return readIw4mPluginCode(this.store.get(id), file); }
  async savePluginCode(id, file, text, baseSha256, actor = null) {
    return this.#pluginChange(id, 'iw4m.plugin.code_saved', actor, { file }, instance => writeIw4mPluginCode(instance, file, text, baseSha256));
  }
  async start(id, actor = null, restart = false) {
    const value = await this.companion.run(id, () => this.#start(id, restart));
    this.onEvent({ event: restart ? 'iw4m.restart.requested' : 'iw4m.start.requested', instanceId: id, actor });
    return value;
  }
  async restart(id, actor = null) { return this.start(id, actor, true); }
  async #start(id, restart) {
    await this.recoveryCheck(id); // RECOVERY_REQUIRED blocks the start as for B3
    const instance = this.store.get(id);
    if (!instance.iw4mInstalledTag) fail('IW4M_NOT_INSTALLED');
    if (await this.#b3Active(id)) fail('IW4M_B3_CONFLICT');
    const runtime = await this.#runtime(id);
    // A sweep between a fresh backup and its capture would delete it: it runs under the instance lock like install.
    if (this.pointStore) await this.exclusive(id, () => sweepIw4mDbBackups({ instance, store: this.pointStore })).catch(error => { if (error.code === 'INSTANCE_OPERATION_BUSY') throw error; /* a failed sweep only leaves old backups */ });
    const blocked = (await this.dependencies(id, { fresh: true })).rows.find(row => !row.ok);
    if (blocked) fail(blocked.code);
    // The game server must answer before the settings file is written or anything spawns.
    if (!await this.serverReachable(id)) fail('IW4M_SERVER_UNREACHABLE');
    const { gameLog } = await this.#gameLog(instance);
    const { dotnetPath } = await this.environment.read();
    const paths = iw4mPaths(instance), home = instance.homePath;
    let previous, written = false;
    try {
      // The file with the RCON password is written inside the verified vault scope; the spawn waits for the
      // health gate (up to a minute) and runs after it, so one slow start never holds the vault for others.
      const secrets = await this.credentials.withRuntimeCredentials(id, async (credentials, signal) => {
        if (signal?.aborted) fail('VAULT_LOCKED');
        if (!credentials.rcon) fail('RCON_PASSWORD_MISSING');
        const rcon = credentials.rcon.toString(), account = credentials.iw4m ? JSON.parse(credentials.iw4m.toString()) : null;
        const document = renderIw4mSettings({ existing: await readIw4mSettings(paths.settings, { home }), netPort: instance.port, rconPassword: rcon, gameLogFile: gameLog, settings: instance.iw4m });
        if (signal?.aborted) fail('VAULT_LOCKED');
        ({ previous } = await writeIw4mSettings(paths.settings, document, { home }));
        written = true;
        return [rcon, account?.password].filter(Boolean);
      });
      const options = { dotnetPath: dotnetPath || 'dotnet', secrets };
      return { runtime: restart ? await runtime.restart(options) : await runtime.start(options) };
    } catch (error) {
      // A failed start leaves the previous settings file (or none) behind, never a fresh password file.
      if (written) await restoreIw4mSettings(paths.settings, previous, { home });
      throw error;
    }
  }
  async stop(id, actor = null) {
    const value = await this.companion.run(id, async () => {
      const runtime = await this.#runtime(id);
      if (runtime.stateUnknown) fail('IW4M_INSPECTION_FAILED'); // never report "stopped" for a run that cannot be inspected
      return { runtime: await runtime.stop('manual') };
    });
    this.onEvent({ event: 'iw4m.stop.requested', instanceId: id, actor });
    return value;
  }
  async logs(id, { full = false } = {}) {
    const runtime = await this.#runtime(id);
    // A runtime built while the vault was locked has no secrets; refresh them now so the raw log can be served redacted.
    const secrets = await this.#secrets(id);
    if (secrets) runtime.setSecrets(secrets);
    const logs = await runtime.logs();
    return full ? logs : { ...logs, iw4mLog: maskPlayerData(logs.iw4mLog), output: maskPlayerData(logs.output) };
  }
  // Redacted settings document (no RCON password, no installation id).
  async config(id) {
    const instance = this.store.get(id);
    const document = await readIw4mSettings(iw4mPaths(instance).settings, { home: instance.homePath });
    return document === null ? { exists: false, config: null } : { exists: true, config: redactIw4mSettings(document) };
  }
  async query(id, name, params = {}, { full = false } = {}) { validateIw4mQuery(name, params);
    return maskIw4mResult(name, await (await this.#unlockedApi(id)).query(name, params), full); }
  async unban(id, clientId, reason, actor = null) {
    validateIw4mQuery('unban', { clientId, reason });
    const result = await (await this.#unlockedApi(id)).query('unban', { clientId, reason });
    this.onEvent({ event: 'iw4m.unbanned', instanceId: id, actor, clientId });
    return result;
  }
  forget(id) { this.#runtimes.delete(id); this.#apis.delete(id); }
}
