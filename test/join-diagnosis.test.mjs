import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { evaluateJoin, windowsFirewallAllows, JOIN_CHECK_STATUSES } from '../lib/join-diagnosis.mjs';
import { ServerInstanceStore } from '../lib/server-instance-store.mjs';
import { ServerInstanceManager } from '../lib/server-instance-manager.mjs';

const healthy = {
  platform: 'windows', port: 28960, scope: 'LOOPBACK', runtimeStatus: 'RUNNING', serverPid: 4501,
  probe: { reachable: true, latencyMs: 2, mapname: 'mp_backlot', clients: 1, maxClients: 18 },
  clientPortGuard: 'HELD', coreLabel: '21.2', coreBuild: { version: '21.2', commit: '0beb470e'.padEnd(40, '0') },
  coreSupport: { complete: true, missing: [] }, provisioning: 'PROVISIONED',
};
const byId = (report, id) => report.checks.find(entry => entry.id === id);

test('a healthy loopback server passes and names the local connect address', () => {
  const report = evaluateJoin(healthy);
  assert.equal(report.verdict, 'OK');
  assert.equal(report.connect, '127.0.0.1:28960');
  assert.deepEqual(report.checks.map(entry => entry.id), ['server-running', 'server-answers', 'port', 'core-version', 'core-files', 'launch-file', 'network', 'firewall', 'master']);
  assert.ok(report.checks.every(entry => JOIN_CHECK_STATUSES.includes(entry.status)));
  assert.equal(byId(report, 'network').code, 'JOIN_NETWORK_LOOPBACK');
  assert.equal(byId(report, 'firewall').status, 'SKIP');
});

test('PR #107: the game client on 0.0.0.0 next to a loopback server is named as the cause', () => {
  const report = evaluateJoin({ ...healthy, clientPortGuard: 'UNAVAILABLE', portOwners: [{ pid: 4501, name: 'cod4x18_dedrun', addresses: ['127.0.0.1'] }, { pid: 777, name: 'iw3mp', addresses: ['0.0.0.0'] }] });
  assert.equal(report.verdict, 'PROBLEM');
  const port = byId(report, 'port');
  assert.equal(port.code, 'JOIN_CLIENT_PORT_TAKEN');
  assert.deepEqual(port.detail.owners, [{ pid: 777, name: 'iw3mp', addresses: ['0.0.0.0'] }]);
  assert.equal(port.detail.gameClient, true);
  // PR #112 review: a refused guard without a confirmed other holder is no port conflict.
  assert.equal(byId(evaluateJoin({ ...healthy, clientPortGuard: 'UNAVAILABLE', portOwners: [{ pid: 4501, name: 'cod4x18_dedrun' }] }), 'port').code, 'JOIN_CLIENT_PORT_GUARD_FAILED');
  assert.deepEqual(byId(evaluateJoin({ ...healthy, clientPortGuard: 'UNAVAILABLE', portOwners: null }), 'port').detail, { port: 28960, ownersKnown: false, owners: [] });
  // A holder on a specific interface blocks the guard but diverts nothing: no confirmed conflict.
  const specific = byId(evaluateJoin({ ...healthy, clientPortGuard: 'UNAVAILABLE', portOwners: [{ pid: 55, name: 'other', addresses: ['192.168.1.5'] }] }), 'port');
  assert.equal(specific.code, 'JOIN_CLIENT_PORT_GUARD_FAILED');
  assert.deepEqual(specific.detail.owners.map(owner => owner.pid), [55]);
  assert.equal(byId(evaluateJoin({ ...healthy, clientPortGuard: 'UNAVAILABLE', portOwners: [{ pid: 56, name: 'x', addresses: ['::'] }] }), 'port').code, 'JOIN_CLIENT_PORT_TAKEN');
  assert.equal(byId(evaluateJoin({ ...healthy, backendPid: 900, clientPortGuard: 'UNAVAILABLE', portOwners: [{ pid: 4501, name: 'cod4x18_dedrun' }, { pid: 900, name: 'COD4X CONTROL', addresses: ['::'] }] }), 'port').code, 'JOIN_CLIENT_PORT_GUARD_FAILED', 'the backend\'s own guard socket is no conflict');
});

test('a stopped server reports a busy port and its holder before the start fails', () => {
  const report = evaluateJoin({ ...healthy, runtimeStatus: 'STOPPED', probe: null, portFree: false, portOwners: [{ pid: 777, name: 'iw3mp' }] });
  assert.equal(byId(report, 'server-running').code, 'JOIN_SERVER_NOT_RUNNING');
  assert.equal(byId(report, 'port').code, 'JOIN_PORT_HELD_BY_CLIENT');
  assert.equal(byId(report, 'server-answers').status, 'SKIP');
  assert.equal(byId(report, 'launch-file').status, 'SKIP');
  assert.equal(evaluateJoin({ ...healthy, runtimeStatus: 'STOPPED', portFree: false, portOwners: [{ pid: 9, name: 'other' }] }).checks[2].code, 'JOIN_PORT_BUSY');
  assert.equal(evaluateJoin({ ...healthy, runtimeStatus: 'STOPPED', portFree: true }).checks[2].code, 'JOIN_PORT_FREE');
});

test('PR #108: a core whose embedded version contradicts its label fails', () => {
  const report = evaluateJoin({ ...healthy, coreLabel: '21.3' });
  assert.equal(byId(report, 'core-version').code, 'JOIN_CORE_VERSION_MISMATCH');
  assert.deepEqual([byId(report, 'core-version').detail.detected, byId(report, 'core-version').detail.label], ['21.2', '21.3']);
  assert.equal(byId(evaluateJoin({ ...healthy, coreBuild: null }), 'core-version').status, 'INFO');
});

test('PR #107: missing core package files and an unconfirmed launch file are reported', () => {
  const report = evaluateJoin({ ...healthy, coreSupport: { complete: false, missing: ['main/xbase_00.iwd', 'zone/cod4x_patchv2.ff'] }, provisioning: 'UNKNOWN' });
  assert.equal(report.verdict, 'PROBLEM');
  assert.deepEqual(byId(report, 'core-files').detail.missing, ['main/xbase_00.iwd', 'zone/cod4x_patchv2.ff']);
  assert.equal(byId(report, 'launch-file').code, 'JOIN_LAUNCH_FILE_UNCONFIRMED');
  assert.equal(byId(evaluateJoin({ ...healthy, provisioning: 'UNKNOWN' }), 'launch-file').status, 'WARN');
});

test('a silent, loading or full server is told apart', () => {
  assert.equal(byId(evaluateJoin({ ...healthy, probe: { reachable: false, code: 'RCON_TIMEOUT' } }), 'server-answers').code, 'JOIN_SERVER_SILENT');
  assert.equal(byId(evaluateJoin({ ...healthy, runtimeStatus: 'STARTING', probe: { reachable: false } }), 'server-answers').code, 'JOIN_SERVER_LOADING');
  const full = evaluateJoin({ ...healthy, probe: { ...healthy.probe, clients: 18 } });
  assert.equal(byId(full, 'server-answers').code, 'JOIN_SERVER_FULL');
  assert.equal(full.verdict, 'WARNING');
});

test('public exposure: firewall and master list decide, the connect address uses the public address', () => {
  const pub = { ...healthy, scope: 'PUBLIC', publicAddress: '203.0.113.5', clientPortGuard: 'NONE' };
  assert.equal(byId(evaluateJoin({ ...pub, firewall: { enabledProfiles: 3, allowRules: 0 } }), 'firewall').code, 'JOIN_FIREWALL_NO_RULE');
  assert.equal(byId(evaluateJoin({ ...pub, firewall: { enabledProfiles: 3, allowRules: 2 } }), 'firewall').code, 'JOIN_FIREWALL_ALLOWED');
  assert.equal(byId(evaluateJoin({ ...pub, firewall: { enabledProfiles: 3, allowRules: 2, blockRules: 1 } }), 'firewall').code, 'JOIN_FIREWALL_BLOCKED', 'a block rule wins');
  // PR #112 review: rules limited to some addresses do not speak for every player.
  assert.equal(byId(evaluateJoin({ ...pub, firewall: { enabledProfiles: 1, allowRules: 1, blockRules: 0, scopedBlockRules: 1 } }), 'firewall').code, 'JOIN_FIREWALL_SCOPED_BLOCK');
  assert.equal(byId(evaluateJoin({ ...pub, firewall: { enabledProfiles: 1, allowRules: 0, blockRules: 0, scopedAllowRules: 2 } }), 'firewall').code, 'JOIN_FIREWALL_SCOPED_ALLOW');
  assert.equal(byId(evaluateJoin({ ...pub, firewall: { enabledProfiles: 1, allowRules: 1, blockRules: 0, scopedAllowRules: 2 } }), 'firewall').code, 'JOIN_FIREWALL_ALLOWED');
  // PR #112 review: profile-level inbound policy. "Block all incoming connections" ignores allow rules;
  // a default inbound action of Allow needs no rule, but a block rule still wins.
  const ignored = byId(evaluateJoin({ ...pub, firewall: { enabledProfiles: 1, allowRules: 3, blockRules: 0, ignoredProfiles: ['Public'], needProfiles: 0 } }), 'firewall');
  assert.equal(ignored.code, 'JOIN_FIREWALL_RULES_IGNORED');
  assert.equal(ignored.status, 'FAIL');
  assert.deepEqual(ignored.detail.profiles, ['Public']);
  const open = byId(evaluateJoin({ ...pub, firewall: { activeProfiles: ['Private'], enabledProfiles: 1, allowRules: 0, blockRules: 0, ignoredProfiles: [], openProfiles: ['Private'], needProfiles: 0 } }), 'firewall');
  assert.equal(open.code, 'JOIN_FIREWALL_DEFAULT_ALLOW');
  assert.equal(open.status, 'PASS');
  assert.equal(byId(evaluateJoin({ ...pub, firewall: { enabledProfiles: 1, allowRules: 0, blockRules: 1, openProfiles: ['Private'], needProfiles: 0 } }), 'firewall').code, 'JOIN_FIREWALL_BLOCKED');
  assert.equal(byId(evaluateJoin({ ...pub, firewall: { enabledProfiles: 2, allowRules: 0, blockRules: 0, openProfiles: ['Private'], needProfiles: 1 } }), 'firewall').code, 'JOIN_FIREWALL_NO_RULE', 'one open profile does not open the other');
  // PR #112 review: allow rules that together do not cover every profile that needs one leave a gap.
  const gap = byId(evaluateJoin({ ...pub, firewall: { activeProfiles: ['Domain', 'Public'], enabledProfiles: 2, needProfiles: 2, uncoveredProfiles: ['Public'], allowRules: 1, blockRules: 0 } }), 'firewall');
  assert.equal(gap.code, 'JOIN_FIREWALL_NO_RULE');
  assert.deepEqual(gap.detail.profiles, ['Public']);
  assert.equal(byId(evaluateJoin({ ...pub, firewall: { activeProfiles: ['Domain', 'Public'], enabledProfiles: 2, needProfiles: 2, uncoveredProfiles: [], allowRules: 2, blockRules: 0 } }), 'firewall').code, 'JOIN_FIREWALL_ALLOWED');
  const exempt = byId(evaluateJoin({ ...pub, firewall: { enabledProfiles: 1, exemptProfiles: ['Public'], needProfiles: 1, allowRules: 0, blockRules: 0 } }), 'firewall');
  assert.equal(exempt.code, 'JOIN_FIREWALL_INTERFACE_EXEMPT');
  assert.equal(exempt.status, 'INFO');
  assert.equal(byId(evaluateJoin({ ...pub, firewall: { enabledProfiles: 0, allowRules: 0 } }), 'firewall').code, 'JOIN_FIREWALL_OFF');
  assert.equal(byId(evaluateJoin({ ...pub, firewall: null }), 'firewall').code, 'JOIN_FIREWALL_UNKNOWN');
  assert.equal(byId(evaluateJoin({ ...pub, platform: 'linux' }), 'firewall').code, 'JOIN_FIREWALL_LINUX');
  const now = Date.parse('2026-12-04T20:30:00Z');
  assert.equal(byId(evaluateJoin({ ...pub, now, master: { state: 'HEARTBEAT_OK', list: { checkedAt: '2026-12-04T20:25:00Z' } } }), 'master').code, 'JOIN_MASTER_LISTED');
  // PR #112 review: an old list check no longer confirms reachability.
  assert.equal(byId(evaluateJoin({ ...pub, now, master: { state: 'HEARTBEAT_OK', list: { checkedAt: '2026-12-04T18:00:00Z' } } }), 'master').code, 'JOIN_MASTER_STALE');
  assert.equal(byId(evaluateJoin({ ...pub, now, master: { state: 'HEARTBEAT_OK', list: null } }), 'master').code, 'JOIN_MASTER_STALE');
  assert.equal(byId(evaluateJoin({ ...pub, now, master: { state: 'HEARTBEAT_OK', list: { checkedAt: '2026-12-04T21:00:00Z' } } }), 'master').code, 'JOIN_MASTER_STALE');
  assert.equal(byId(evaluateJoin({ ...pub, master: { state: 'NOT_CONFIGURED' } }), 'master').code, 'JOIN_MASTER_NO_TOKEN');
  assert.equal(byId(evaluateJoin({ ...pub, master: { state: 'REGISTERING', reason: 'MASTER_LIST_NOT_LISTED' } }), 'master').code, 'JOIN_MASTER_NOT_CONFIRMED');
  assert.equal(byId(evaluateJoin(pub), 'port').code, 'JOIN_PORT_OWNED');
  // PR #112 review: a server that does not answer yet has not proven it holds the port.
  assert.equal(byId(evaluateJoin({ ...pub, runtimeStatus: 'STARTING', probe: { reachable: false, code: 'RCON_TIMEOUT' } }), 'port').code, 'JOIN_PORT_UNVERIFIED');
  assert.equal(byId(evaluateJoin({ ...pub, probe: null }), 'port').code, 'JOIN_PORT_UNVERIFIED');
  assert.equal(evaluateJoin(pub).connect, '203.0.113.5:28960');
  assert.equal(evaluateJoin({ ...pub, publicAddress: '2001:db8::5' }).connect, '[2001:db8::5]:28960');
  assert.equal(evaluateJoin({ ...pub, publicAddress: null }).connect, null);
});

test('windowsFirewallAllows passes the core path through the environment and parses the counts', async () => {
  const calls = [];
  const run = (file, args, options, done) => { calls.push({ file, args, options }); done(null, '{"activeProfiles":"Public","enabledProfiles":1,"allowRules":1}'); };
  const core = "C:\\Games\\it's here\\cod4x18_dedrun.exe";
  assert.deepEqual(await windowsFirewallAllows(28960, core, { run, platform: 'win32' }), { activeProfiles: ['Public'], enabledProfiles: 1, ignoredProfiles: [], exemptProfiles: [], openProfiles: [], needProfiles: 1, uncoveredProfiles: [], allowRules: 1, blockRules: 0, scopedAllowRules: 0, scopedBlockRules: 0 });
  // PR #112 review: every query stops on error and rules are matched to the connected network's profile.
  const script = calls[0].args.at(-1);
  assert.doesNotMatch(script, /SilentlyContinue/);
  assert.match(script, /Get-NetConnectionProfile/);
  assert.match(script, /blockRules=/);
  // PR #112 review: a combined profile ("Private, Public") is split without a JavaScript-eaten regex escape.
  assert.match(script, /-split ','\|ForEach-Object\{\$_\.Trim\(\)\}/);
  assert.doesNotMatch(script, /',s\*'/);
  assert.match(script, /Get-NetFirewallAddressFilter -All -PolicyStore ActiveStore/);
  assert.equal(script.match(/-PolicyStore ActiveStore/g).length, 9, 'rules, filters and profiles come from the effective policy');
  assert.match(script, /\$_\.Profile\.ToString\(\)/);
  // PR #112 review: port ranges match, service-bound rules are left out.
  assert.ok(script.includes("$s -match '^(\\d+)-(\\d+)$'"), 'range pattern keeps its backslashes');
  assert.match(script, /Get-NetFirewallServiceFilter -All -PolicyStore ActiveStore/);
  assert.match(script, /-not \$svc\.ContainsKey\(\$_\.InstanceID\)/);
  // PR #112 native check (Windows 11): app-package capability rules (Owner set, Program Any) never count.
  assert.match(script, /\$_\.Direction\.ToString\(\) -eq 'Inbound' -and -not \$_\.Owner\}/);
  assert.match(script, /if\(\$_\.Package\)\{\$pkg\[\$_\.InstanceID\]=\$true\}/);
  assert.match(script, /-not \$pkg\.ContainsKey\(\$_\.InstanceID\)/);
  // PR #112 review: a rule limited to some client source ports counts as scoped.
  assert.match(script, /\(@\(\$_\.RemotePort\) -notcontains 'Any'\)/);
  // PR #112 review: interface-limited rules are scoped; allow coverage is summed over profiles.
  assert.match(script, /Get-NetFirewallInterfaceFilter -All -PolicyStore ActiveStore/);
  assert.match(script, /Get-NetFirewallInterfaceTypeFilter -All -PolicyStore ActiveStore/);
  // PR #112 review: numeric protocol 17 is UDP; interface exemptions of a profile are reported.
  assert.match(script, /\[string\]\$_\.Protocol -in 'UDP','Any','17'/);
  assert.match(script, /DisabledInterfaceAliases/);
  // PR #112 review: a rule limited to some Windows versions counts as scoped.
  assert.match(script, /if\(@\(\$_\.Platform\|Where-Object\{\$_\}\)\.Count\)\{\$plat\[\$_\.Name\]=\$true\}/);
  assert.match(script, /\$plat\.ContainsKey\(\$_\.InstanceID\)/);
  assert.match(script, /exemptProfiles=@\(\$exempt\)/);
  assert.match(script, /Get-NetFirewallSecurityFilter -All -PolicyStore ActiveStore\|Where-Object\{\[string\]\$_\.Authentication -ne 'NotRequired'/);
  assert.match(script, /\$covered\[\$n\]=\$true/);
  assert.match(script, /uncoveredProfiles=@\(\$need\|Where-Object\{-not \$covered\.ContainsKey\(\$_\)\}\)/);
  // PR #112 review: profile-level inbound policy is read and reported.
  assert.match(script, /AllowInboundRules\.ToString\(\) -eq 'False'/);
  assert.match(script, /DefaultInboundAction\.ToString\(\) -eq 'Allow'/);
  assert.match(script, /\$cov=@\(\$need\|Where-Object/);
  assert.match(script, /ignoredProfiles=@\(\$ignored\);exemptProfiles=@\(\$exempt\);openProfiles=@\(\$open\);needProfiles=\[int\]\$need\.Count/);
  assert.equal(calls[0].file, 'powershell.exe');
  assert.equal(calls[0].options.env.COD4X_DIAG_CORE, core);
  assert.ok(!calls[0].args.join(' ').includes(core), 'the path never enters the command text');
  assert.equal(await windowsFirewallAllows(28960, core, { run, platform: 'linux' }), null);
  assert.equal(await windowsFirewallAllows(0, core, { run, platform: 'win32' }), null);
  assert.equal(await windowsFirewallAllows(28960, core, { run: (f, a, o, done) => done(new Error('denied')), platform: 'win32' }), null);
  assert.equal(await windowsFirewallAllows(28960, core, { run: (f, a, o, done) => done(null, 'not json'), platform: 'win32' }), null);
  assert.equal(await windowsFirewallAllows(28960, core, { run: (f, a, o, done) => done(null, '{"enabledProfiles":"x"}'), platform: 'win32' }), null);
  assert.equal(await windowsFirewallAllows(28960, core, { run: (f, a, o, done) => done(null, '{"activeProfiles":[],"enabledProfiles":0,"allowRules":0}'), platform: 'win32' }), null, 'no connected profile is not "off"');
});

async function managerFixture(t, { status = 'RUNNING', checkPort = async () => {}, joinProbes = {}, portGuard = null, rconService = null, masterService = null } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cod4x-join-diagnosis-'));
  t.after(() => fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const executablePath = path.join(root, 'core', 'cod4x18_dedrun.exe');
  await fs.mkdir(path.dirname(executablePath), { recursive: true });
  await fs.writeFile(executablePath, 'fixture');
  for (const dir of ['main', 'zone']) await fs.mkdir(path.join(root, 'game', dir), { recursive: true });
  await fs.writeFile(path.join(root, 'game', 'main', 'pak0.iwd'), 'fixture');
  await fs.writeFile(path.join(root, 'game', 'zone', 'common.ff'), 'fixture');
  const store = new ServerInstanceStore({ root: path.join(root, 'servers'), registryFile: path.join(root, 'instances.json'), checkPort: async () => {} });
  await store.load();
  await store.create({ id: 'public-01', name: 'Public 01', platform: 'windows', serverCore: { executablePath, version: '21.2' }, basePath: path.join(root, 'game'), port: 28960 });
  store.checkPort = checkPort; // the port check of the diagnosis, not of the create
  const runtime = { state: { status, runId: 'run-1', pid: 4501 }, loadRuntimeState: async () => {}, reconcileRuntimeState: async () => {}, persistRuntimeState: async () => {} };
  const calls = { probe: 0, firewall: 0 };
  const manager = new ServerInstanceManager({ store, portGuard, rconService, masterService, runtimeFactory: () => runtime, joinProbes: {
    probe: async () => { calls.probe++; return { reachable: true, latencyMs: 1, mapname: 'mp_backlot', clients: 0, maxClients: 18 }; },
    portOwners: async () => [{ pid: 777, name: 'iw3mp', addresses: ['0.0.0.0'] }],
    firewall: async () => { calls.firewall++; return { enabledProfiles: 3, allowRules: 0 }; },
    coreBuild: async () => ({ version: '21.2', commit: 'a'.repeat(40) }),
    ...joinProbes,
  } });
  return { manager, store, runtime, calls };
}

test('the manager collects the facts of a running instance; missing core files are found on disk', async t => {
  const portGuard = { sync: async () => {}, release: async () => {}, state: () => 'UNAVAILABLE' };
  const { manager, calls } = await managerFixture(t, { portGuard });
  // PR #112 review: the launch file evidence of the run, also when it carried only the master token.
  manager.launches.set('public-01', { runId: 'run-1', launchFile: 'UNKNOWN' });
  const report = await manager.joinDiagnosis('public-01');
  assert.equal(report.instanceId, 'public-01');
  assert.ok(Date.parse(report.checkedAt));
  assert.equal(byId(report, 'server-answers').code, 'JOIN_SERVER_ANSWERS');
  assert.equal(byId(report, 'port').code, 'JOIN_CLIENT_PORT_TAKEN');
  assert.equal(byId(report, 'launch-file').code, 'JOIN_LAUNCH_FILE_UNCONFIRMED');
  assert.equal(byId(report, 'core-files').code, 'JOIN_CORE_FILES_MISSING');
  assert.equal(byId(report, 'core-version').code, 'JOIN_CORE_VERSION_OK');
  assert.equal(calls.firewall, 0, 'no firewall query for a loopback instance');
});

test('the manager ignores launch evidence of an earlier run and checks the port of a stopped instance', async t => {
  const busy = async () => { throw Object.assign(new Error('busy'), { code: 'INSTANCE_PORT_UNAVAILABLE', owners: [{ pid: 777, name: 'iw3mp' }] }); };
  const { manager, calls } = await managerFixture(t, { status: 'STOPPED', checkPort: busy });
  manager.launches.set('public-01', { runId: 'run-0', launchFile: 'PROVISIONED' });
  const report = await manager.joinDiagnosis('public-01');
  assert.equal(calls.probe, 0);
  assert.equal(byId(report, 'port').code, 'JOIN_PORT_HELD_BY_CLIENT');
  assert.equal(byId(report, 'launch-file').status, 'SKIP');
});

test('unreadable core files are reported as unknown, not missing (PR #112 review)', () => {
  const base = { platform: 'windows', port: 28960, scope: 'LOOPBACK', runtimeStatus: 'STOPPED', coreLabel: '21.2' };
  const unreadable = byId(evaluateJoin({ ...base, coreSupport: { complete: false, missing: [], unreadable: ['main/xbase_00.iwd'] } }), 'core-files');
  assert.equal(unreadable.code, 'JOIN_CORE_FILES_UNREADABLE');
  assert.equal(unreadable.status, 'WARN');
  assert.equal(byId(evaluateJoin({ ...base, coreSupport: { complete: false, missing: [], error: 'EACCES' } }), 'core-files').code, 'JOIN_CORE_FILES_UNREADABLE');
  assert.equal(byId(evaluateJoin({ ...base, coreSupport: { complete: false, missing: ['zone/common.ff'], unreadable: [] } }), 'core-files').code, 'JOIN_CORE_FILES_MISSING');
});

test('a stopped instance whose port bind fails for another reason is not reported as taken (PR #112 review)', async t => {
  const denied = async () => { throw Object.assign(new Error('denied'), { code: 'INSTANCE_PORT_UNAVAILABLE', bindCode: 'EACCES' }); };
  const { manager } = await managerFixture(t, { status: 'STOPPED', checkPort: denied });
  const port = byId(await manager.joinDiagnosis('public-01'), 'port');
  assert.equal(port.code, 'JOIN_PORT_CHECK_FAILED');
  assert.equal(port.status, 'WARN');
  assert.equal(port.detail.reason, 'EACCES');
  const { manager: inUse } = await managerFixture(t, { status: 'STOPPED', checkPort: async () => { throw Object.assign(new Error('in use'), { code: 'INSTANCE_PORT_UNAVAILABLE', bindCode: 'EADDRINUSE' }); } });
  assert.equal(byId(await inUse.joinDiagnosis('public-01'), 'port').code, 'JOIN_PORT_BUSY');
});

test('a public instance gets the firewall and master checks; concurrent runs share one diagnosis', async t => {
  const masterService = { status: async () => ({ state: 'REGISTERING', reason: 'MASTER_LIST_NOT_LISTED' }) };
  const { manager, store, calls } = await managerFixture(t, { masterService, joinProbes: { probe: async () => { throw Object.assign(new Error('t'), { code: 'RCON_TIMEOUT' }); } } });
  await store.setNetwork('public-01', { scope: 'PUBLIC', publicAddress: '203.0.113.5' });
  const [first, second] = await Promise.all([manager.joinDiagnosis('public-01'), manager.joinDiagnosis('public-01')]);
  assert.equal(first, second);
  assert.equal(calls.firewall, 1);
  assert.equal(byId(first, 'server-answers').detail.code, 'RCON_TIMEOUT');
  assert.equal(byId(first, 'firewall').code, 'JOIN_FIREWALL_NO_RULE');
  assert.equal(byId(first, 'master').code, 'JOIN_MASTER_NOT_CONFIRMED');
  assert.equal(first.connect, '203.0.113.5:28960');
  await assert.rejects(manager.joinDiagnosis('missing-01'), { code: 'INSTANCE_NOT_FOUND' });
});
