import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const server = fs.readFileSync(path.join(root, "installer-server.mjs"), "utf8") + fs.readFileSync(path.join(root, "lib/runtime-manager.mjs"), "utf8");
const ui = fs.readFileSync(path.join(root, "cod4x-control-improved.jsx"), "utf8");
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const info = JSON.parse(fs.readFileSync(path.join(root, "BUILD_INFO.json"), "utf8"));
const configEngine = fs.readFileSync(path.join(root, "lib/config-engine.mjs"), "utf8") + fs.readFileSync(path.join(root, "lib/server-instance-manager.mjs"), "utf8");
const editor = fs.readFileSync(path.join(root, "lib/instance-config-editor.jsx"), "utf8");
const vault = fs.readFileSync(path.join(root, "lib/credential-vault-storage.mjs"), "utf8") + fs.readFileSync(path.join(root, "lib/instance-credential-service.mjs"), "utf8");
const instanceManager = fs.readFileSync(path.join(root, "lib/server-instance-manager.mjs"), "utf8");
const runtimeManager = fs.readFileSync(path.join(root, "lib/runtime-manager.mjs"), "utf8");
const rcon = fs.readFileSync(path.join(root, "lib/rcon-protocol.mjs"), "utf8") + fs.readFileSync(path.join(root, "lib/rcon-client.mjs"), "utf8") + fs.readFileSync(path.join(root, "lib/instance-rcon-service.mjs"), "utf8");
const consoleUi = fs.readFileSync(path.join(root, "lib/instance-rcon-console.jsx"), "utf8");

const checks = [
  ["package version is 4.18.32", pkg.version === "4.18.32"],
  ["Windows core is cod4x18_dedrun.exe", server.includes('executable: "cod4x18_dedrun.exe"')],
  ["iw3mp.exe is not a Dedicated Core", !server.includes('assertSafeChildPath(candidate.target, "iw3mp.exe")')],
  ["fs_basepath is managed", server.includes('"+set","fs_basepath",filesystemBasePath')],
  ["fs_homepath is managed", server.includes('"+set","fs_homepath",filesystemHomePath')],
  ["filesystem overrides are blocked", server.includes('RUNTIME_FILESYSTEM_OVERRIDE_BLOCKED')],
  ["Windows spawn keeps shell disabled", server.includes('shell: false')],
  ["runtime has piped Windows output and early monitoring", server.includes('["ignore", "pipe", "pipe"]') && server.includes('monitorRuntimeChild(child, exe')],
  ["runtime output is bounded", server.includes('RUNTIME_OUTPUT_MAX_BYTES') && server.includes('appendRuntimeOutput')],
  ["spawn PID is verified", server.includes('waitForRuntimeProcess(child.pid') && server.includes('RUNTIME_PID_VERIFICATION_FAILED')],
  ["PID verification checks executable path", server.includes('Get-CimInstance Win32_Process') && server.includes('sameWindowsPath(info.executablePath, expectedPath)')],
  ["stop verifies the process is gone", server.includes('RUNTIME_STOP_VERIFICATION_FAILED') && server.includes('requireGone:true')],
  ["stop attempts non-forced termination before forced fallback", server.includes('["/PID",String(pid),"/T"]') && server.includes('["/PID",String(pid),"/T","/F"]')],
  ["Linux adapter preserves shared lifecycle", server.includes('linuxRuntimeAdapter') && server.includes('RUNTIME_PLATFORM_NOT_SUPPORTED') && !server.includes('Linux Runtime wird erst in Block 5 aktiviert.')],
  ["UI identifies 4.18.32", ui.includes('topbar-version">4.18.32') && ui.includes('COD4X CONTROL 4.18.32')],
  ["build metadata identifies the testing and hardening block", info.version === "4.18.32" && info.validation === "preflight-4.18.32" && info.block === "Testing and hardening"],
  ["B3 start re-verifies the plugins (plugin service wired into the B3 service)", /new InstanceB3Service\(\{[^}]*plugins: b3PluginService/.test(server) && fs.readFileSync(path.join(root, "lib/instance-b3-service.mjs"), "utf8").includes("await this.plugins.plan(id, dependencies)")],
  ["B3 config always keeps public_ip 127.0.0.1 (publist suppressed)", fs.readFileSync(path.join(root, "lib/b3-config.mjs"), "utf8").includes("set('public_ip', '127.0.0.1')")],
  ["dashboard classifies the raw log, logs view stays redacted", fs.readFileSync(path.join(root, "lib/instance-b3-service.mjs"), "utf8").includes("runtime.inspectLog(parseB3Log)")],
  ["dashboard distinguishes the roadmap failure causes", ["PYTHON_MISSING", "B3_MISSING", "DEPENDENCY_MISSING", "DB_OFFLINE", "RCON_OFFLINE", "PARSER_OFFLINE", "COD4X_OFFLINE"].every(code => fs.readFileSync(path.join(root, "lib/b3-manager.mjs"), "utf8").includes(`'${code}'`))],
  ["dashboard, logs and config routes are wired", server.includes('"/api/instances/:id/b3/dashboard"') && server.includes('"/api/instances/:id/b3/logs"') && server.includes('app.get("/api/instances/:id/b3/config", requirePermission("config.manage")')],
  ["B3 runtime is a separate module without CoD4x runtime coupling", !/runtime-manager\.mjs|ServerInstanceManager/.test(fs.readFileSync(path.join(root, "lib/b3-runtime.mjs"), "utf8"))],
  ["B3 launch uses -B -E, detached, shell:false and no -r", (source => source.includes("['-B', '-E', path.join(b3Path, 'b3_run.py'), '--config', configPath]") && source.includes("detached: true") && source.includes("shell: false"))(fs.readFileSync(path.join(root, "lib/b3-runtime.mjs"), "utf8"))],
  ["eBc-B3 pinned to 9096624, d44c05e known broken", (source => source.includes("commit: '90966246ab1953ceeca5e8b62c714851a120b28a'") && source.includes("'d44c05eaa809c7047073e0d3776bcdb5d1827fee'"))(fs.readFileSync(path.join(root, "lib/b3-dependencies.mjs"), "utf8"))],
  ["B3 routes are wired", server.includes('app.post("/api/instances/:id/b3/start", requirePermission("server.manage")') && server.includes('app.post("/api/instances/:id/b3/restart"')],
  ["audit report exists and pins the audited commit", fs.readFileSync(path.join(root, "docs/EBC-B3-AUDIT.md"), "utf8").includes("90966246ab1953ceeca5e8b62c714851a120b28a")],
  ["interpreter probe is isolated (shell:false, -E)", fs.readFileSync(path.join(root, "lib/b3-dependencies.mjs"), "utf8").includes("['-E', '-c', PROBE]") && fs.readFileSync(path.join(root, "lib/b3-dependencies.mjs"), "utf8").includes("shell: false")],
  ["B3 is not started by the dependency layer", (source => !/\bspawn\(/.test(source) && (source.match(/await execFileAsync\(/g) || []).length === 1 && source.includes("await execFileAsync(executable, ['-E', '-c', PROBE]"))(fs.readFileSync(path.join(root, "lib/b3-dependencies.mjs"), "utf8"))],
  ["B3 routes are wired", server.includes('app.post("/api/b3/dependencies/check", requirePermission("config.manage")') && server.includes('"b3.dependencies.checked"')],
  ["launch gates plugins before a restart can stop the process", (source => source.includes("const plugins = await pluginLaunchArguments(launchInstance);") && source.indexOf("pluginLaunchArguments(launchInstance)") < source.indexOf("if (restart) await runtime.stopRuntime('instance-restart');"))(fs.readFileSync(path.join(root, "lib/server-instance-manager.mjs"), "utf8")) && fs.readFileSync(path.join(root, "lib/server-instance-manager.mjs"), "utf8").includes("const tail = [...plugins.args, '+exec', 'server.cfg',")],
  ["plugin integrity fails closed", fs.readFileSync(path.join(root, "lib/plugin-manager.mjs"), "utf8").includes("'PLUGIN_INTEGRITY_FAILED' : 'PLUGIN_MISSING'")],
  ["plugin loading stays outside RCON", !fs.readFileSync(path.join(root, "lib/rcon-protocol.mjs"), "utf8").includes("'loadplugin'")],
  ["plugin install and approval require server.code (admin), other plugin changes server.manage", server.includes('app.post("/api/instances/:id/plugins/install", requirePermission("server.code")') && server.includes('app.post("/api/instances/:id/plugins/:name/enable", requirePermission("server.manage")') && server.includes('"plugin.approved"')],
  ["launch binds via the instance network model", fs.readFileSync(path.join(root, "lib/server-instance-manager.mjs"), "utf8").includes("const bind = bindAddresses(instance.network);") && fs.readFileSync(path.join(root, "lib/instance-network.mjs"), "utf8").includes("ipv4: '127.0.0.1', ipv6: '::1'")],
  ["public exposure needs the confirmation phrase and is not cloned", fs.readFileSync(path.join(root, "lib/instance-network.mjs"), "utf8").includes("INSTANCE_NETWORK_CONFIRMATION_REQUIRED") && fs.readFileSync(path.join(root, "lib/server-instance-store.mjs"), "utf8").includes("network: undefined, plugins: undefined, b3Plugins: undefined, b3PluginsRevision: undefined, homePath: undefined")],
  ["master list source is the fixed official URL", fs.readFileSync(path.join(root, "lib/master-list.mjs"), "utf8").includes("export const MASTER_LIST_URL = 'https://cod4master.cod4x.ovh/serverstatus.json';")],
  ["verify and network routes are POST-only with server.manage", server.includes('app.post("/api/instances/:id/master/verify", requirePermission("server.manage")') && server.includes('app.post("/api/instances/:id/network", requirePermission("server.manage")')],
  ["master token reaches the core as sv_authtoken through the private launch file", instanceManager.includes("lines.push(`set sv_authtoken \"${masterLaunchValue(credentials.master)}\"`)")],
  ["master status uses the CoD4x messages and reports loopback", fs.readFileSync(path.join(root, "lib/instance-master-service.mjs"), "utf8").includes("sv_authtoken is invalid") && fs.readFileSync(path.join(root, "lib/instance-master-service.mjs"), "utf8").includes("LOOPBACK_BINDING")],
  ["master route and token audit are wired", server.includes('"/api/instances/:id/master"') && server.includes('"master.token.configured"') && server.includes('"master.token.removed"')],
  ["config sections cover Block 6 areas", configEngine.includes("export const CONFIG_SECTIONS") && configEngine.includes("'credential-vault'")],
  ["launch records config activation", configEngine.includes("recordConfigActivation(instance, { sha256: configuration.sha256")],
  ["config changes have value-free audit events", server.includes('auditConfigChange("config.change.applied"') && server.includes('auditConfigChange("config.change.restored"')],
  ["config editor shows a readable diff", editor.includes("ConfigDiffTable") && !editor.includes("JSON.stringify(preview.diff")],
  ["vault self-lock revokes runtime credential scope", vault.includes("this.#onLock?.()") && vault.includes("onLock: () => { this.#revokeRuntimeLease(); onLock?.(); }")],
  ["RCON password is read only inside the runtime credential scope", instanceManager.includes("this.credentialService.withRuntimeCredentials(id") && rcon.includes("this.#credentials.withRuntimeCredentials(id") && !/.resolve(id, 'rcon')/.test(instanceManager + rcon)],
  ["RCON password reaches the core through the private launch file before server.cfg", instanceManager.includes("lines.push(`set rcon_password \"${rconLaunchValue(credentials.rcon)}\"`)") && instanceManager.includes("start([...network, '+exec', launchFile, ...tail])")],
  ["runtime history and output redact secret CVARs", runtimeManager.includes("args:redactRuntimeArguments(launchArgs)") && runtimeManager.includes("process:redactProcessInfo(processCheck.info)") && runtimeManager.includes("redactRuntimeOutput(")],
  ["RCON targets loopback instance port only", rcon.includes("if (host !== '127.0.0.1') fail('RCON_TARGET_INVALID')") && rcon.includes("host: '127.0.0.1', port: instance.port")],
  ["RCON command allowlist", rcon.includes("export function normalizeRconCommand") && rcon.includes("fail('RCON_COMMAND_BLOCKED')")],
  ["RCON audit events wired", server.includes("new InstanceRconService(") && server.includes("credentialService, audit })") && ["'rcon.command'", "'rcon.login'", "'rcon.failure'"].every(name => rcon.includes(name))],
  ["RCON routes require server.manage", server.includes('app.post("/api/instances/:id/rcon/command", requirePermission("server.manage")') && server.includes('app.post("/api/instances/:id/rcon/connect", requirePermission("server.manage")')],
  ["Block 21: launch refuses RECOVERY_REQUIRED and changes run through the guarded flow", instanceManager.includes("await this.assertNoRecovery(id);") && instanceManager.includes("this.guardFor(id, 'config.change'") && instanceManager.includes("this.guardFor(id, 'plugin.change'") && server.includes("refuseDefaultRuntimeRecovery")],
  ["integrated console has history, reconnect, export and no password field", ui.includes("<InstanceRconConsole") && consoleUi.includes("commandHistory") && consoleUi.includes("Reconnect") && consoleUi.includes("buildConsoleExport") && !consoleUi.includes('type="password"')],
];

for (const [name, ok] of checks) console.log(`${ok ? "PASS" : "FAIL"} ${name}`);
if (checks.some(([, ok]) => !ok)) process.exit(1);
console.log("4.18.32 runtime, config engine and RCON regression checks PASS");
