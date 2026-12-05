// Client join diagnosis: why a player cannot join an instance, in one report.
// Every check stands for a cause found natively on 2026-12-02/03 (PR #107, PR #108) or a common
// network cause: server not running or silent, the game client holding the server's port, a core
// whose embedded version contradicts its label, missing core package files, an unconfirmed launch
// file, loopback-only binding, the Windows firewall and the master list.
// The checks only read: no setting, file or rule is changed.
import { execFile } from 'node:child_process';

export const JOIN_CHECK_STATUSES = Object.freeze(['PASS', 'INFO', 'WARN', 'FAIL', 'SKIP']);
const GAME_CLIENT = /^iw3mp$/i;
const WILDCARD = new Set(['0.0.0.0', '::']);
// A master list check older than this no longer confirms reachability (port forwarding may have changed).
export const MASTER_EVIDENCE_MAX_AGE_MS = 10 * 60 * 1000;

const check = (id, status, code, detail = {}) => ({ id, status, code, detail });

// Pure evaluation of the collected facts; the order is the order a person would look.
export function evaluateJoin(facts) {
  const { platform, port, scope, publicAddress = null, runtimeStatus, lastError = null, probe = null, clientPortGuard = 'NONE', portOwners = null, portFree = null, portCheckError = null, serverPid = null, backendPid = null, coreLabel, coreBuild = null, coreSupport = null, provisioning = null, firewall = null, master = null, now = Date.now() } = facts;
  const running = runtimeStatus === 'RUNNING';
  const starting = runtimeStatus === 'STARTING';
  const checks = [];

  checks.push(running ? check('server-running', 'PASS', 'JOIN_SERVER_RUNNING')
    : starting ? check('server-running', 'WARN', 'JOIN_SERVER_STARTING')
      : check('server-running', 'FAIL', 'JOIN_SERVER_NOT_RUNNING', { status: runtimeStatus || 'UNKNOWN', lastError }));

  if (!running && !starting) checks.push(check('server-answers', 'SKIP', 'JOIN_NOT_CHECKED_STOPPED'));
  else if (probe?.reachable) {
    const full = Number.isInteger(probe.clients) && Number.isInteger(probe.maxClients) && probe.maxClients > 0 && probe.clients >= probe.maxClients;
    checks.push(check('server-answers', full ? 'WARN' : 'PASS', full ? 'JOIN_SERVER_FULL' : 'JOIN_SERVER_ANSWERS', { latencyMs: probe.latencyMs ?? null, map: probe.mapname ?? null, clients: probe.clients ?? null, maxClients: probe.maxClients ?? null }));
  } else checks.push(check('server-answers', starting ? 'WARN' : 'FAIL', starting ? 'JOIN_SERVER_LOADING' : 'JOIN_SERVER_SILENT', { code: probe?.code || null }));

  // CONTROL itself may hold the IPv6 guard socket on the port: neither it nor the server is a conflict (PR #112 review).
  // The port: before a start, who holds it; while a loopback server runs on Windows, whether the
  // game client was kept off the wildcard address (LoopbackPortGuard).
  const others = Array.isArray(portOwners) ? portOwners.filter(owner => owner.pid !== serverPid && owner.pid !== backendPid) : null;
  const client = Boolean(others?.some(owner => GAME_CLIENT.test(owner.name || '')));
  if (!running && !starting) {
    if (portFree === false) checks.push(check('port', 'FAIL', client ? 'JOIN_PORT_HELD_BY_CLIENT' : 'JOIN_PORT_BUSY', { port, owners: others || [] }));
    else if (portFree === true) checks.push(check('port', 'PASS', 'JOIN_PORT_FREE', { port }));
    else if (portCheckError) checks.push(check('port', 'WARN', 'JOIN_PORT_CHECK_FAILED', { port, reason: String(portCheckError) }));
    else checks.push(check('port', 'SKIP', 'JOIN_NOT_CHECKED', { port }));
  } else if (platform === 'windows' && scope === 'LOOPBACK') {
    if (clientPortGuard === 'HELD') checks.push(check('port', 'PASS', 'JOIN_CLIENT_PORT_GUARDED', { port }));
    // Only a confirmed other holder is a port conflict; a refused bind without one stays unexplained (PR #112 review).
    // Only a holder of the wildcard address diverts the replies; one on a specific interface also blocks the
    // guard but leaves 127.0.0.1 alone (PR #112 review).
    else if (clientPortGuard === 'UNAVAILABLE') {
      const wildcard = (others || []).filter(owner => Array.isArray(owner.addresses) && owner.addresses.some(address => WILDCARD.has(String(address).toLowerCase())));
      if (wildcard.length) checks.push(check('port', 'FAIL', 'JOIN_CLIENT_PORT_TAKEN', { port, owners: wildcard, gameClient: wildcard.some(owner => GAME_CLIENT.test(owner.name || '')) }));
      else checks.push(check('port', 'WARN', 'JOIN_CLIENT_PORT_GUARD_FAILED', { port, ownersKnown: Array.isArray(portOwners), owners: others || [] }));
    }
    else checks.push(check('port', 'INFO', 'JOIN_CLIENT_PORT_PENDING', { port }));
  // Only an answering server proves it holds the port; while it loads or stays silent the port is unverified (PR #112 review).
  } else if (probe?.reachable) checks.push(check('port', 'PASS', 'JOIN_PORT_OWNED', { port }));
  else checks.push(check('port', 'INFO', 'JOIN_PORT_UNVERIFIED', { port }));

  if (!coreBuild) checks.push(check('core-version', 'INFO', 'JOIN_CORE_VERSION_UNREAD', { label: coreLabel }));
  else if (coreBuild.version !== coreLabel) checks.push(check('core-version', 'FAIL', 'JOIN_CORE_VERSION_MISMATCH', { label: coreLabel, detected: coreBuild.version, commit: coreBuild.commit.slice(0, 7) }));
  else checks.push(check('core-version', 'PASS', 'JOIN_CORE_VERSION_OK', { version: coreBuild.version, commit: coreBuild.commit.slice(0, 7) }));

  if (!coreSupport) checks.push(check('core-files', 'SKIP', 'JOIN_NOT_CHECKED'));
  else if (coreSupport.complete) checks.push(check('core-files', 'PASS', 'JOIN_CORE_FILES_OK'));
  else if (coreSupport.missing?.length) checks.push(check('core-files', 'FAIL', 'JOIN_CORE_FILES_MISSING', { missing: coreSupport.missing.slice(0, 20) }));
  // Files that could not be read (or a failed inspection) are unknown, not missing (PR #112 review).
  else checks.push(check('core-files', 'WARN', 'JOIN_CORE_FILES_UNREADABLE', { files: (coreSupport.unreadable || []).slice(0, 20), reason: coreSupport.error || null }));

  // The launch file carries rcon_password and/or sv_authtoken; UNKNOWN means the core never confirmed it.
  // `provisioning` is the launch file evidence of the current run, whatever it carried (PR #112 review).
  if (!running && !starting) checks.push(check('launch-file', 'SKIP', 'JOIN_NOT_CHECKED_STOPPED'));
  else if (provisioning === 'PROVISIONED') checks.push(check('launch-file', 'PASS', 'JOIN_LAUNCH_FILE_READ'));
  else if (provisioning === 'UNKNOWN') checks.push(check('launch-file', 'WARN', 'JOIN_LAUNCH_FILE_UNCONFIRMED'));
  else checks.push(check('launch-file', 'INFO', 'JOIN_LAUNCH_FILE_NOT_USED', { provisioning: provisioning || null }));

  if (scope === 'PUBLIC') checks.push(check('network', 'PASS', 'JOIN_NETWORK_PUBLIC', { port, publicAddress }));
  else checks.push(check('network', 'INFO', 'JOIN_NETWORK_LOOPBACK', { port }));

  if (scope !== 'PUBLIC') checks.push(check('firewall', 'SKIP', 'JOIN_FIREWALL_NOT_NEEDED'));
  else if (platform !== 'windows') checks.push(check('firewall', 'INFO', 'JOIN_FIREWALL_LINUX', { port }));
  else if (!firewall) checks.push(check('firewall', 'INFO', 'JOIN_FIREWALL_UNKNOWN', { port }));
  else if (firewall.enabledProfiles === 0) checks.push(check('firewall', 'PASS', 'JOIN_FIREWALL_OFF', { profiles: firewall.activeProfiles || [] }));
  else if (firewall.exemptProfiles?.length) checks.push(check('firewall', 'INFO', 'JOIN_FIREWALL_INTERFACE_EXEMPT', { port, profiles: firewall.exemptProfiles }));
  else if (firewall.ignoredProfiles?.length) checks.push(check('firewall', 'FAIL', 'JOIN_FIREWALL_RULES_IGNORED', { port, profiles: firewall.ignoredProfiles }));
  else if (firewall.blockRules > 0) checks.push(check('firewall', 'FAIL', 'JOIN_FIREWALL_BLOCKED', { rules: firewall.blockRules, port, profiles: firewall.activeProfiles || [] }));
  else if (firewall.scopedBlockRules > 0) checks.push(check('firewall', 'WARN', 'JOIN_FIREWALL_SCOPED_BLOCK', { rules: firewall.scopedBlockRules, port, profiles: firewall.activeProfiles || [] }));
  else if (firewall.needProfiles === 0) checks.push(check('firewall', 'PASS', 'JOIN_FIREWALL_DEFAULT_ALLOW', { port, profiles: firewall.openProfiles?.length ? firewall.openProfiles : firewall.activeProfiles || [] }));
  else if (firewall.allowRules > 0 && !firewall.uncoveredProfiles?.length) checks.push(check('firewall', 'PASS', 'JOIN_FIREWALL_ALLOWED', { rules: firewall.allowRules, port, profiles: firewall.activeProfiles || [] }));
  else if (firewall.scopedAllowRules > 0) checks.push(check('firewall', 'WARN', 'JOIN_FIREWALL_SCOPED_ALLOW', { rules: firewall.scopedAllowRules, port, profiles: firewall.activeProfiles || [] }));
  else checks.push(check('firewall', 'WARN', 'JOIN_FIREWALL_NO_RULE', { port, profiles: firewall.uncoveredProfiles?.length ? firewall.uncoveredProfiles : firewall.activeProfiles || [] }));

  // The master list is the only outside view of the server: listed and alive means reachable.
  if (scope !== 'PUBLIC') checks.push(check('master', 'SKIP', 'JOIN_MASTER_NOT_NEEDED'));
  else if (master?.state === 'HEARTBEAT_OK') {
    // Only a fresh explicit list check counts as current evidence (PR #112 review).
    const checkedAt = master.list?.checkedAt || null;
    const age = checkedAt ? now - Date.parse(checkedAt) : NaN;
    if (Number.isFinite(age) && age >= 0 && age <= MASTER_EVIDENCE_MAX_AGE_MS) checks.push(check('master', 'PASS', 'JOIN_MASTER_LISTED', { checkedAt }));
    else checks.push(check('master', 'INFO', 'JOIN_MASTER_STALE', { checkedAt, port }));
  }
  else if (master?.state === 'NOT_CONFIGURED') checks.push(check('master', 'INFO', 'JOIN_MASTER_NO_TOKEN'));
  else checks.push(check('master', 'INFO', 'JOIN_MASTER_NOT_CONFIRMED', { state: master?.state || 'UNKNOWN', reason: master?.reason || null, port }));

  const verdict = checks.some(entry => entry.status === 'FAIL') ? 'PROBLEM' : checks.some(entry => entry.status === 'WARN') ? 'WARNING' : 'OK';
  const connect = scope === 'PUBLIC' ? (publicAddress ? `${publicAddress.includes(':') ? `[${publicAddress}]` : publicAddress}:${port}` : null) : `127.0.0.1:${port}`;
  return { verdict, connect, checks };
}

// Windows: enabled firewall profiles and enabled inbound allow rules whose port filter takes UDP on
// this port (or any port, or a range that holds it) and whose program filter is this core (or any
// program); rules bound to a Windows service are left out. Null on any failure. The core path reaches
// PowerShell through the environment, never through the command text.
export async function windowsFirewallAllows(port, executablePath, { run = execFile, platform = process.platform } = {}) {
  if (platform !== 'win32' || !Number.isInteger(port) || port < 1 || port > 65535) return null;
  // Every query stops on error, so a refused query reads as "unknown", never as "off" (PR #112 review).
  // Only the profiles of the connected networks count, and a rule counts only when it applies to all
  // of them that have the firewall on. Rules are read unfiltered and filtered here: a CIM filter that
  // matches nothing would raise an error. ActiveStore is the effective policy, Group Policy rules
  // included; without it the cmdlets read only the local persistent store (PR #112 review).
  const command = [
    "$ErrorActionPreference='Stop'",
    `$port='${port}'`,
    '$exe=[Environment]::ExpandEnvironmentVariables($env:COD4X_DIAG_CORE)',
    "$active=@(Get-NetConnectionProfile|ForEach-Object{$c=$_.NetworkCategory.ToString();if($c -eq 'DomainAuthenticated'){'Domain'}else{$c}}|Sort-Object -Unique)",
    "if(-not $active.Count){throw 'no connected network'}",
    '$prof=@(Get-NetFirewallProfile -PolicyStore ActiveStore|Where-Object{$_.Enabled.ToString() -eq \'True\' -and $active -contains $_.Name.ToString()})',
    '$on=@($prof|ForEach-Object{$_.Name.ToString()})',
    // Interfaces listed in DisabledInterfaceAliases are exempt from the profile's firewall: the answer then
    // depends on which interface players use, so it is reported as inconclusive (PR #112 review).
    "$exempt=@($prof|Where-Object{@($_.DisabledInterfaceAliases|Where-Object{$_ -and [string]$_ -ne 'NotConfigured'}).Count}|ForEach-Object{$_.Name.ToString()})",
    // Profile-level inbound policy (PR #112 review): NotConfigured means the Windows defaults, rules
    // honoured and inbound blocked. A profile that ignores inbound rules ("block all incoming
    // connections") with a blocking default drops every player whatever the rules say; a profile whose
    // default inbound action is Allow needs no allow rule. Only the remaining profiles need one.
    "$ignored=@($prof|Where-Object{$_.AllowInboundRules.ToString() -eq 'False' -and $_.DefaultInboundAction.ToString() -ne 'Allow'}|ForEach-Object{$_.Name.ToString()})",
    "$open=@($prof|Where-Object{$_.DefaultInboundAction.ToString() -eq 'Allow'}|ForEach-Object{$_.Name.ToString()})",
    "$need=@($prof|Where-Object{$_.DefaultInboundAction.ToString() -ne 'Allow' -and $_.AllowInboundRules.ToString() -ne 'False'}|ForEach-Object{$_.Name.ToString()})",
    // Allow rules may each cover some of the profiles that need one; together they must cover all of them
    // (coverage is summed below, PR #112 review). A block rule that touches any
    // enabled connected profile wins over allow rules (Windows Firewall precedence, PR #112 review).
    // A rule with an Owner belongs to an app package (AppContainer capability rule, Program shows Any)
    // and never applies to the core; found natively on Windows 11 (PR #112 native check).
    // A rule limited to some Windows versions (Platform) may not apply to this host: scoped (PR #112 review).
    "$allow=@{};$block=@{};$plat=@{};Get-NetFirewallRule -All -PolicyStore ActiveStore|Where-Object{$_.Enabled.ToString() -eq 'True' -and $_.Direction.ToString() -eq 'Inbound' -and -not $_.Owner}|ForEach-Object{$p=$_.Profile.ToString();$names=@($p -split ','|ForEach-Object{$_.Trim()});$cov=@($need|Where-Object{$p -eq 'Any' -or $names -contains $_});$any=$false;foreach($n in $on){if($p -eq 'Any' -or $names -contains $n){$any=$true}};$a=$_.Action.ToString();if($a -eq 'Allow' -and $cov.Count){$allow[$_.Name]=$cov};if($a -eq 'Block' -and $any){$block[$_.Name]=$true};if(@($_.Platform|Where-Object{$_}).Count){$plat[$_.Name]=$true}}",
    '$apps=@{};$pkg=@{};Get-NetFirewallApplicationFilter -All -PolicyStore ActiveStore|ForEach-Object{$apps[$_.InstanceID]=$_.Program;if($_.Package){$pkg[$_.InstanceID]=$true}}',
    // A rule limited to some remote or local addresses does not speak for every player: counted apart (PR #112 review).
    "$scoped=@{};Get-NetFirewallAddressFilter -All -PolicyStore ActiveStore|Where-Object{($allow.ContainsKey($_.InstanceID) -or $block.ContainsKey($_.InstanceID)) -and ((@($_.RemoteAddress) -notcontains 'Any') -or (@($_.LocalAddress) -notcontains 'Any'))}|ForEach-Object{$scoped[$_.InstanceID]=$true}",
    // A rule limited to some interfaces (alias or type) does not speak for every network path: scoped (PR #112 review).
    "Get-NetFirewallInterfaceFilter -All -PolicyStore ActiveStore|Where-Object{@($_.InterfaceAlias) -notcontains 'Any'}|ForEach-Object{$scoped[$_.InstanceID]=$true}",
    "Get-NetFirewallInterfaceTypeFilter -All -PolicyStore ActiveStore|Where-Object{[string]$_.InterfaceType -ne 'Any'}|ForEach-Object{$scoped[$_.InstanceID]=$true}",
    // A rule that requires IPsec authentication or names remote users or machines only matches IPsec traffic,
    // never an ordinary game client: scoped (PR #112 review).
    "Get-NetFirewallSecurityFilter -All -PolicyStore ActiveStore|Where-Object{[string]$_.Authentication -ne 'NotRequired' -or [string]$_.Encryption -ne 'NotRequired' -or ($_.RemoteUser -and [string]$_.RemoteUser -ne 'Any') -or ($_.RemoteMachine -and [string]$_.RemoteMachine -ne 'Any') -or ($_.LocalUser -and [string]$_.LocalUser -ne 'Any')}|ForEach-Object{$scoped[$_.InstanceID]=$true}",
    // A rule bound to a Windows service does not apply to the core process (PR #112 review).
    "$svc=@{};Get-NetFirewallServiceFilter -All -PolicyStore ActiveStore|Where-Object{$_.Service -and [string]$_.Service -ne 'Any' -and [string]$_.Service -ne '*'}|ForEach-Object{$svc[$_.InstanceID]=$true}",
    // A rule limited to some remote (client source) ports does not speak for every player either: scoped (PR #112 review).
    // LocalPort holds single ports, ranges such as 28900-29000, Any or keywords (PR #112 review).
    "$pm={param($v)foreach($x in @($v)){$s=[string]$x;if($s -eq 'Any' -or $s -eq $port){return $true};if($s -match '^(\\d+)-(\\d+)$' -and [int]$port -ge [int]$Matches[1] -and [int]$port -le [int]$Matches[2]){return $true}};return $false}",
    "$covered=@{};$hits=0;$blocks=0;$sAllow=0;$sBlock=0;Get-NetFirewallPortFilter -All -PolicyStore ActiveStore|Where-Object{($allow.ContainsKey($_.InstanceID) -or $block.ContainsKey($_.InstanceID)) -and -not $svc.ContainsKey($_.InstanceID) -and -not $pkg.ContainsKey($_.InstanceID) -and ([string]$_.Protocol -in 'UDP','Any','17') -and (& $pm $_.LocalPort)}|ForEach-Object{$p=$apps[$_.InstanceID];if(-not $p -or $p -eq 'Any' -or [Environment]::ExpandEnvironmentVariables($p) -ieq $exe){$sc=$scoped.ContainsKey($_.InstanceID) -or $plat.ContainsKey($_.InstanceID) -or (@($_.RemotePort) -notcontains 'Any');if($block.ContainsKey($_.InstanceID)){if($sc){$sBlock++}else{$blocks++}}elseif($sc){$sAllow++}else{$hits++;foreach($n in $allow[$_.InstanceID]){$covered[$n]=$true}}}}",
    '[Console]::Out.Write((ConvertTo-Json -InputObject @{activeProfiles=@($active);enabledProfiles=[int]$on.Count;ignoredProfiles=@($ignored);exemptProfiles=@($exempt);openProfiles=@($open);needProfiles=[int]$need.Count;uncoveredProfiles=@($need|Where-Object{-not $covered.ContainsKey($_)});allowRules=[int]$hits;blockRules=[int]$blocks;scopedAllowRules=[int]$sAllow;scopedBlockRules=[int]$sBlock} -Compress))',
  ].join(';');
  try {
    const stdout = await new Promise((resolve, reject) => run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], { windowsHide: true, timeout: 30_000, maxBuffer: 256 * 1024, env: { ...process.env, COD4X_DIAG_CORE: String(executablePath || '') } }, (error, out) => error ? reject(error) : resolve(out)));
    const parsed = JSON.parse(String(stdout || '{}'));
    if (!Number.isInteger(parsed?.enabledProfiles) || !Number.isInteger(parsed?.allowRules)) return null;
    const activeProfiles = (Array.isArray(parsed.activeProfiles) ? parsed.activeProfiles : [parsed.activeProfiles]).filter(name => ['Domain', 'Private', 'Public'].includes(name));
    if (!activeProfiles.length) return null;
    const profileList = value => (value == null ? [] : Array.isArray(value) ? value : [value]).filter(name => ['Domain', 'Private', 'Public'].includes(name));
    const needProfiles = Number.isInteger(parsed.needProfiles) ? parsed.needProfiles : parsed.enabledProfiles;
    return { activeProfiles, enabledProfiles: parsed.enabledProfiles, ignoredProfiles: profileList(parsed.ignoredProfiles), exemptProfiles: profileList(parsed.exemptProfiles), openProfiles: profileList(parsed.openProfiles), needProfiles, uncoveredProfiles: profileList(parsed.uncoveredProfiles), allowRules: parsed.allowRules, blockRules: Number.isInteger(parsed.blockRules) ? parsed.blockRules : 0, scopedAllowRules: Number.isInteger(parsed.scopedAllowRules) ? parsed.scopedAllowRules : 0, scopedBlockRules: Number.isInteger(parsed.scopedBlockRules) ? parsed.scopedBlockRules : 0 };
  } catch { return null; }
}
