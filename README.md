# COD4X CONTROL – Features

Version 4.24.1 · release candidate (development source; releases are drafted by the Release workflow)

- Desktop app for Windows and Linux
- Install, configure, run and monitor CoD4x dedicated servers
- Backend local only (`127.0.0.1:8787`); optional remote gateway

## Menu

- **Set up**: Overview, Runtime, Server Config, Versions & Mods
- **Operate**: Monitoring, Checks (tabs Diagnostics, Security)
- **Players & admin**: B3, IW4MAdmin, Demo Radar (2D replay of `.dm_1` demos, third-party code by sunspinx, AGPL-3.0, see `demo-radar/NOTICE.md`), RCON Reference
- **System**: Remote Linux, Audit (tabs Log, Users & roles, Backup, Config policy), Tools (tabs DVARs, GSC assistant)

## Servers

- **New server wizard** (Runtime): builds a complete server folder from your CoD4 installation,
  optionally with Bot Warfare
  - missing CoD4x package files (`xbase_00.iwd`, `jcod4x_00.iwd`, `cod4x_patchv2.ff`) are downloaded from the official 21.2 server package, SHA-256 verified
  - Bot Warfare v2.2.0 comes from its official release (SHA-256 verified); bot names get the `[BOT]` prefix the CoD4x master server requires (switchable)
  - CoD4 game files themselves are never downloaded

- **Versions & Mods**
  - CoD4x **server**: official releases 21.2 (May 2022) and 21.3 (November 2026)
  - CoD4x **client**: latest release 21.8 (players only, not needed for the server)
  - Only the official server releases are selectable
  - SHA-256 verified downloads
- **Promod builds and rulesets**
  - FPSChallenge.eu: FPS Promod 2.84 to 2.93 (each one if configured)
  - eBc Promod (live-server ruleset)
  - Promod LIVE 2.20 / V2, or a custom build
  - Bot Warfare
- **Update check**
  - compares with the latest official server and client releases on GitHub
  - shows version, date and link
  - installs nothing automatically
  - FPSChallenge anti-cheat: optional auto-update setting
- **Instances**
  - own home folder, port, settings
  - base game separate, read-only
  - clone an instance
- **Runtime**
  - start / stop / restart
  - process verification, crash detection
- **Network**
  - local only by default
  - public only after explicit confirmation
- **Join diagnosis** (per instance, read-only)
  - explains why players cannot join: server not running or silent, port held by
    another program (for example the CoD4 game), core version label wrong, core
    package files missing, launch file not confirmed, local-only binding,
    Windows firewall rule missing, master list not confirming reachability

## Configuration

- **Config Engine**
  - `server.cfg` from validated input
  - preview → diff → backup → apply → verify
  - every change restorable
  - FastDL: `sv_wwwDownload`, `sv_wwwBaseURL` (plain http(s) URL, no trailing slash), `sv_wwwDlDisconnected`, `sv_allowDownload`; CONTROL does not host the files, point the URL at your own web server
- **Plugins**
  - load only with an approved hash
  - changed plugin blocks the start
  - the eight official CoD4x 21.3 plugins install from the pinned release package (21.3 servers only)
- **Promod statistics**: per player, read from the server's game log
- **Mods**: mod, anti-cheat, Bot Warfare

## Security

- **Vault**: encrypted RCON password, master token, B3 DB password
- **Roles**: admin, operator, viewer, monitor
- **Login**: lockout after repeated failures
- **2FA**: authenticator app (TOTP) plus recovery codes
- **Audit log**: user and result, never secrets

## RCON & Players

- Live console with a safe command set
- Live kick by slot, checked before and after

## Master Server

- Master token in the vault
- Registration status
- Listing check against the official server list

## B3 (Big Brother Bot)

- Start / stop / monitor per server
- Optional Prometheus metrics: set `COD4X_METRICS_TOKEN` (32+ characters) and scrape `GET /api/metrics` on the backend with `Authorization: Bearer <token>` (server up, players, latency, host CPU/memory/disk). Off without the token. The backend listens on loopback; to scrape from another machine put a reverse proxy in front and list its host name in `COD4X_ALLOWED_HOSTS`.
- Health checks, logs, root cause first
- MySQL/MariaDB setup with verified backup
- Players, admins, bans, warnings

## Monitoring & Remote

- **Monitoring**
  - status, map, players, latency, host load
  - outages with cause
  - 30-day history
  - no RCON password needed
- **Remote access**
  - phone and browser
  - off by default
  - Tailscale (recommended), LAN, or public domain via Caddy
- **Alerts**
  - server down / back up, low disk space
  - Discord and phone push
  - repeat brake
- **Remote actions**
  - chat message, kick, restart
  - fresh authenticator code per action

## Quality and supply chain

- **Tests**: unit, integration, end-to-end against the real backend, fuzzing of the parsers (fast-check), upgrade from the saved data of six earlier releases (4.18.3 to 4.18.31), load and leak test, accessibility (axe-core, WCAG 2.1 AA, keyboard)
- **Gates**: one per roadmap block, run together by `npm run preflight`; the 4.18.32 quality gate checks that every check below stays wired
- **CI**: preflight and build on Windows and Linux (Node 22 and 24), coverage with a floor, accessibility in Chrome, CodeQL (GitHub default setup), zizmor workflow audit, OpenSSF Scorecard
- **Releases**: NSIS installer, portable exe and AppImage built only by `scripts/release.mjs`; `release-verify` checks files, SHA-256, `app.asar` contents, CSP of both pages, Electron support window, size budget and writes a CycloneDX SBOM; every file of a draft release gets signed build provenance (`gh attestation verify <file> -R jackdemzy/cod4x-administration-tool`)

## Components

- Electron 45.5, React 19.3, Vite 8.4 (desktop page and phone web app)
- Node.js 22.12 or newer, Express 5.3 (local backend), ssh2 1.17 (Remote Linux)
- electron-builder 26.18 (release builds)

## Development

- About 1,200 tests plus one gate per roadmap block (`npm run preflight`)
- CI on Windows and Linux
- Release notes: `CHANGELOG-<version>.md` (latest: `CHANGELOG-4.24.1.md`)
- License: AGPL-3.0-or-later

<img width="2800" height="1800" alt="admin-start" src="https://github.com/user-attachments/assets/6e96a099-ad43-4db0-8950-f600e1f0a4cf" />

<img width="2800" height="2742" alt="admin-monitoring" src="https://github.com/user-attachments/assets/9abcd216-7c2e-4969-b333-ee2812899904" />

Development Status: 

## 4.18.21 B3 plugin management note

4.18.21 implements roadmap Block 16b: the B3 manager gets a plugin table per server. The shipped plugins of the pinned eBc-B3 (9096624) can be switched on and configured; CONTROL knows their hashes and asks for an approval of the shown SHA-256 when a module differs. `admin` and `publist` are fixed, `auth` belongs to the B3 integration (4.18.20), and `callvote` does not run with the CoD4x parser. Admins can add their own plugins from a template or as Python code (permission `b3.plugins.code`); that code runs with the rights of the B3 process, and CONTROL never runs it itself. Before every B3 start CONTROL checks each enabled plugin again (file present and unchanged, approved, Python dependencies, required plugins, config file) and refuses the start with a precise reason. Plugin configs can hold tokens: they are stored with mode 0600 and never logged. Changes take effect after a B3 restart, which CONTROL points out. Development source, not a release.

## 4.18.20 B3 integration note

4.18.20 implements roadmap Block 16: B3 and the CoD4x core are connected through the `b3hide` CoD4x plugin and the eBc-B3 `auth` plugin. One switch in the B3 manager ("hide B3 commands") enables both with B3's command prefix `!` and one level threshold; B3 receives the RCON password from the vault at its start, and optional `!auth` passwords per B3 level are kept in the vault. Missing pieces (b3hide file or approval, RCON password, locked vault, auth plugin) block the start with a precise reason. With b3hide loaded, `status` has a reduced format (names cut to 15 bytes, no connection state); CONTROL parses it and says so in the online list. Use the official CoD4x 21.2 release `b3hide.so`/`b3hide.dll` and approve its hash in the plugin manager; CONTROL names the release hashes but never trusts a file on its own.

## 4.18.19 Remote Actions note

4.18.19 implements roadmap Block 24d: from the phone app an admin or operator can send a chat message to all players, kick a listed player and restart a server. Off by default (gateway switch and a per-user switch); every action needs a fresh code from the authenticator app (a 5-minute window for message and kick, its own code for each restart, never a recovery code), with limits and a full audit. Works over Tailscale, LAN and the public Caddy domain. Setup: `docs/REMOTE-ACCESS.md`. Development source, not a release.

## 4.18.18 Alerts note

4.18.18 implements roadmap Block 24c: alerts when a server goes down or comes back, on low disk space and optionally when B3 stops or a player threshold is reached. Channels are a Discord webhook and Web Push to the phone app (RFC 8291/8292, no extra package); a repeat brake keeps it quiet. Optional mode for a public domain behind Caddy with a second factor for every role. Setup: `docs/REMOTE-ACCESS.md`. Development source, not a release.

## 4.18.17 Runtime Update note

4.18.17 moves to supported runtimes: Electron 45 (Electron 42 left support on 2026-10-20; the backend and the remote gateway run on Electron's own Node, now 24.22) and Node.js 22.12+ for building (Node 20 left support on 2026-04-30; recommended: 24 LTS). The remembered login uses Electron's asynchronous safeStorage API. Development source, not a release.

## 4.18.16 Remote Access note

4.18.16 implements roadmap Block 24b: the monitoring can be opened from a browser or a phone. A separate gateway (off by default) serves a mobile web app and only read-only monitoring routes; the admin API stays on loopback. The recommended mode is Tailscale: the gateway listens on 127.0.0.1 and `tailscale serve` adds HTTPS inside your own tailnet, without opening a port. Remote access is granted per user. Logins use a cookie session, a login brake (also for the local login) and, for admin and operator, a second factor (TOTP, RFC 6238) with recovery codes. Every page links the source code (AGPL-3.0). Setup: `docs/REMOTE-ACCESS.md`. Development source, not a release.

## 4.18.15 Monitoring note

4.18.15 implements roadmap Block 24a: read-only monitoring of all instances. Every 15 s CONTROL asks each running server with the unauthenticated CoD4x `getstatus` query (no RCON password) and records state, map, players and latency for 30 days. A server that stops answering is declared down after 45 s, so a map change is not an outage; a crash is reported at once, with the probable cause from the end of `qconsole.log`. The Monitoring tab shows server cards, host load, history (24h/7d/30d), availability and outages. The new role `monitor` can read monitoring and nothing else. The getstatus parser and crash diagnosis are adapted from cod4-monitor (AGPL-3.0, Florian Martinez). Remote access from browser and phone follows in Block 24b. Development source, not a release.

## 4.18.14 Live Kick note

4.18.14 implements roadmap Block 15b: a connected player can be kicked immediately. CONTROL lists the players from RCON `status` (addresses and ids masked unless `config.manage`) and offers Kick there, on B3 player rows that are online (B3 guid = CoD4x playerid) and as "ban and kick". Because CoD4x resolves kick handles as slots or partial names and also knows `kick all`, CONTROL only sends `clientkick <slot> [reason]` with a 0-63 slot through a separate, verified path: right before the kick the slot must still hold the expected player, and afterwards it must be free. The RCON console allowlist is unchanged. Native check against the real CoD4x 21.2 core with bots passed. Development source, not a release.

## 4.18.13 B3 In-Game Administration note

4.18.13 implements roadmap Block 15: per instance, CONTROL shows B3's players (search, paging, aliases and IP history), admins, penalties (Ban, TempBan, Permanent, Kick, Warning with active / expired / lifted status computed like B3) and the admin command list with minimum levels from `plugin_admin.ini`. Actions work on B3's own data model, so B3 stays the authority: add a Ban or TempBan and lift bans (applied by B3 on the next connect), lift warnings, and set a player's group (only with B3 stopped, because B3 writes the group of connected players back). All queries are named and parameter-bound inside the Python helper; viewers see masked IPs and GUIDs, full values need `config.manage`, actions need `server.manage`. Requires a MySQL database in state B3 Ready (Block 14). Live kick follows as Block 15b. Development source, not a release.

## 4.18.12 B3 Database note

4.18.12 implements roadmap Block 14: a per-instance B3 database wizard for MySQL/MariaDB with the flow test connection → schema check → backup → migration → B3 Ready. The schema is classified against the audited eBc-B3 `b3/sql/mysql/b3.sql` as EMPTY, PARTIAL, COMPLETE or OUTDATED. Before any change to a non-empty database CONTROL writes an SQL backup (structure + data, mode 0600) and verifies it (hash, header, per-table row counts); an unverifiable backup aborts the migration before any SQL runs. The core schema migration only creates missing tables; outdated schemas are blocked (no automatic `ALTER`). The eBc promod statistics schema (`b3-update-ebc.sql`, drops `player_core` and `prestige_log`) runs only as an explicit opt-in with the confirmation phrase `DROP player_core AND prestige_log`. Once the instance is B3 Ready, `b3.xml` uses the MySQL DSN.

Database access runs through a fixed helper started with the configured B3 interpreter and PyMySQL (`shell: false`, `-E`); the password is stored in the credential vault (kind `b3db`), reaches the helper only on stdin and never appears in logs, audit events or API responses. Failure cases are reported distinctly (`DB_UNREACHABLE`, `DB_AUTH_FAILED`, `DB_ACCESS_DENIED`, `DB_NOT_FOUND`, `SCHEMA_PARTIAL`, `SCHEMA_OUTDATED`, `BACKUP_FAILED`, `MIGRATION_FAILED`). Development source, not a release.

## 4.18.11 B3 Manager note

4.18.11 implements roadmap Block 13: a B3 manager dashboard per instance with status, version (eBc/B3 1.10.10 @ 9096624), parser, database and RCON, health checks for Python, B3, MySQL, parser, RCON and CoD4X, Start/Stop/Restart and redacted Logs and Config views. The diagnosis separates Python missing/incompatible, B3 missing/incompatible, dependency missing, CoD4X offline, database offline, parser offline and RCON offline and names the root cause first (a stopped server explains a failing RCON). Evidence comes from the dependency check, the B3 process, the instance server state and B3's own log (classified on the raw text, only codes are returned).

Native check in WSL with a real CoD4x 21.2 Linux core and real eBc-B3 passed. It also showed that B3's must-have `publist` plugin reports servers to bigbrotherbot.net unless `public_ip` is `127.0.0.1`, so CONTROL always writes `127.0.0.1` there. MySQL (Block 14) and the RCON password for B3 (Block 16) are still open. Development source, not a release.

## 4.18.10 B3 Runtime note

4.18.10 implements roadmap Block 12. Each instance can run eBc-B3 as its own process (`python2.7 -B -E b3_run.py --config <home>/b3/b3.xml`, detached, `shell:false`, without B3's own `-r` restart mode). CONTROL starts, stops and restarts it, verifies the PID (on Linux via `/proc` argv, owner and start time), detects crashes and lost processes, re-identifies a running B3 after a backend restart and reports health from B3's own log (ready marker, errors, RCON reachability). B3 and the CoD4x server never depend on each other: a B3 crash leaves the server running, a server stop or restart leaves B3 running. B3 only starts when the Block 11 dependency check is satisfied.

The first real start showed that the newest eBc-B3 commit `d44c05e` cannot start (NameError in `b3/config.py`); CONTROL therefore pins `9096624` and blocks `d44c05e` by hash. The native check `scripts/verify-4.18.10-b3-native.mjs` passed in WSL with Python 2.7.18 (SQLite, no CoD4x server). MySQL and the RCON password follow in Blocks 14/16. Development source, not a release.

## 4.18.9 eBc-B3 Audit note

4.18.9 implements roadmap Block 11. `docs/EBC-B3-AUDIT.md` documents a static audit of https://github.com/kristiandz/ebc-b3 at commit `d44c05e` (B3 1.10.10) including the dependency matrix. Key results: eBc-B3 runs only on Python 2.7; it needs python-dateutil and a MySQL driver (PyMySQL first); the shipped `b3.xml` uses the `cod4` parser and empty server settings; b3hide is driven by the `auth` ext plugin; `b3-update-ebc.sql` (eBc promod statistics) contains `DROP TABLE` and is never run automatically; the CoD4x 21.x `status` format against the `cod4x` parser can only be confirmed natively. CONTROL now stores the Python and B3 paths, probes the interpreter with a fixed isolated import check and inspects the B3 files statically. B3 itself is not started yet (Block 12).

Development source, not a release.

## 4.18.8 Plugin Manager note

4.18.8 implements roadmap Block 10. CONTROL discovers CoD4x plugins in each instance's `plugins/` folder (`.dll` on Windows, `.so` on Linux, as loaded by `loadPlugin` in `src/plugin_handler.c`), shows their SHA-256 and only trusts a file after the operator approves its hash or installs it from a local file. Enabled plugins are passed as `+loadPlugin <name>` (plus validated plugin dvars) before `server.cfg`; a changed or missing enabled plugin blocks the start before anything is spawned. Enable/disable, configuration, install and removal (archived, never deleted) require a stopped server and are audited. The runtime load state comes from the core's console messages, the version from the allowlisted RCON command `pluginInfo`. `b3hide` is catalogued with its dvars; B3 itself follows in Blocks 11-16.

No real plugin binary was loaded by a native core. Development source, not a release.

## 4.18.7 Master List Verification note

4.18.7 implements roadmap Block 9. Each instance stays bound to loopback by default; public binding (`net_ip 0.0.0.0`, `net_ip6 ::`) must be enabled explicitly per instance with a confirmation, only while stopped, and is never cloned. On request, CONTROL fetches the official list behind https://cod4master.cod4x.ovh/ (`serverstatus.json`) and checks whether the running instance is actually listed, by configured public address or by server identity on the instance port. It reports Registration / Heartbeat / Listed / Last seen (`HEARTBEAT_OK`, `HEARTBEAT_LOST`) and diagnoses not listed, wrong port, ambiguous, unreachable master and offline server. The local server never depends on the result.

Public binding also exposes RCON on the same UDP port. Real listing of a native core has not been tested. Development source, not a release.

## 4.18.6 Master Server note

4.18.6 adds the optional CoD4x master token (roadmap Block 8). A token stored in the credential vault is passed briefly to the Dedicated Core as `+set sv_authtoken` on the next start; without a token, or with a locked vault, the server starts and runs locally as before. The master state per run (`NOT_CONFIGURED`, `TOKEN_CONFIGURED`, `REGISTERING`, `REGISTERED`, `REGISTRATION_FAILED`, `UNKNOWN`) is derived from the exact console messages in CoD4x_Server `src/sv_main.c` and reported with fixed diagnosis codes, never log text or the token.

Important limit, verified in `SV_SendHeartbeatThread`: CoD4x sends no master heartbeat from 127.x addresses. Managed instances bind to loopback, so they report `LOOPBACK_BINDING` and cannot be listed. A public binding and the actual listing check (`HEARTBEAT_OK`/`HEARTBEAT_LOST`) belong to Block 9. Development source, not a release.

## 4.18.5 RCON note

4.18.5 implements per-instance RCON (roadmap Block 7) against `127.0.0.1:<instance.port>`, following the wire format of the official CoD4x_Server source (`src/sv_main.c`): `0xFFFFFFFF rcon <password> <command>`, multi-packet `print` responses, `Bad rcon` with a 100 ms deny rate limit, and `getinfo`/`infoResponse` as unauthenticated health probe. Only controlled commands are accepted: `status`, `serverinfo`, `systeminfo`, `map_rotate` and `map <mapname>`; everything else is rejected before the vault or the network is touched.

The RCON password is read only inside `InstanceCredentialService.withRuntimeCredentials` and handed to the Dedicated Core on start as `+set rcon_password` (the official startup mechanism, `Com_StartupVariable`). Values containing `+` are refused because CoD4x splits its command line at `+`. Secret CVARs are redacted from runtime history, persisted runtime state, process info and captured output. A locked vault starts the server without RCON instead of blocking it. Audit events `rcon.login`, `rcon.command` and `rcon.failure` carry instance, actor, normalized command and fixed codes, never the password. The instance view gains an integrated server console (live qconsole.log/runtime output, command history, Enter to send, filter, copy, clear, auto-scroll, warn/error highlighting, reconnect status, log export).

Gate "Live Output + RCON Command + Response + Reconnect + Audit" passes against a UDP test double of the core (`scripts/verify-4.18.5-rcon-gate.mjs`). RCON against a real `cod4x18_dedrun` passed in 4.18.32 (Windows and WSL). Known limitation: as a process argument the password is visible to local process inspection (Windows `Win32_Process.CommandLine`, Linux `/proc/<pid>/cmdline`). Development source, not a release.

## 4.18.4 Config Engine note

4.18.4 completes the schema-based Server Configuration Engine (roadmap Block 6). All ten configuration areas are declared: Identity, Network, Gameplay, Maps, Security and B3 logging are schema-managed; RCON and Master secrets stay in the credential vault; Mods and Plugins are explicitly not yet managed and remain rejected. Every change runs Preview -> Diff -> Backup -> Apply -> Verify, can be restored byte-identically and is audited as `config.change.applied` / `config.change.restored` with fingerprints and setting names only, never values. Each start records which configuration fingerprint the run uses, so CONTROL reports `ACTIVE`, `RESTART_REQUIRED`, `UNKNOWN` or `STOPPED`.

A vault self-lock (for example a conflict detected by a concurrent reader) now immediately aborts and wipes any active runtime credential scope. Credentials are still not passed to the Dedicated Core; that remains part of Blocks 7/8. Development source, not a release.

## 4.18.3 Linux Runtime note

4.18.3 adds an unprivileged Linux adapter to the shared lifecycle API. Linux starts only `cod4x18_dedrun`, checks executable permissions and process ownership/birth identity, uses per-instance output files that survive backend restarts, and attempts SIGTERM before guarded SIGKILL. Each instance keeps its own `fs_homepath`; BaseGame remains separate and read-only. Managed local servers bind IPv4 and IPv6 to loopback.

Development source, not installer/release certification. Source preflight and real isolated Windows/Linux lifecycle gates are separate evidence. Run `npm run preflight`; Linux native tests require a non-root user and a C compiler. Full release packaging remains a later roadmap block.

## 4.18.2 Windows Runtime note

4.18.2 adds bounded stdout/stderr capture, post-spawn PID and executable-path verification, and a controlled Windows stop path that requires the process to disappear before `STOPPED` is recorded. Windows exclusively starts `cod4x18_dedrun.exe`; `iw3mp.exe` remains a client/BaseGame executable, never a Dedicated Server. The configured server directory remains the per-instance `fs_homepath`.

## 4.18.1 Runtime note

4.18.1 fixes the Dedicated-Core verification path contract, persists the selected CoD4x runtime version, binds discovered cores to their platform, and adds runtime regression checks.

## 4.18.0 Runtime note

CoD4X CONTROL 4.18.0 introduces an explicit Dedicated Server Core model. The Windows server core is `cod4x18_dedrun.exe`; the Linux server core is `cod4x18_dedrun`. The client executable `iw3mp.exe` is not accepted as a Dedicated Server Core. CoD4X `fs_basepath`/`fs_homepath` remain separated for server data and game assets.

# COD4X CONTROL 3.0.2 RC1 — Windows Desktop Build

A native Electron desktop shell around the COD4X CONTROL React UI and the local installer API.

## Included

- CoD4x server profiles 21.2 and 21.3
- FPS Promod profiles
- FPSChallenge.eu FPSAC profile
- CoD4x anti-cheat settings profile
- RusCOD anti-cheat profile
- Bot Warfare
- release availability endpoint
- SHA-256 verification where a digest is published/configured
- path-traversal protection
- dry-run installation
- local-only backend binding (`127.0.0.1`)
- Windows NSIS installer configuration
- desktop + Start Menu shortcuts
- optional installation directory
- uninstall keeps the application data (servers, settings, vault); delete the data folder by hand for a full wipe

## Build on Windows

Requirements: Node.js 22.12+ (recommended: 24 LTS) and network access to npm/GitHub/FPSChallenge.eu where required.

Double-click `build.cmd` or run:

```powershell
npm install
npm run dist:win
```

Output:

```text
dist-installer/COD4X-CONTROL-Setup-3.0.2-x64.exe
```

## Important

The build does not embed or invent game binaries. Release artifacts are resolved from configured/trusted sources and verified where SHA-256 is available. The FPSChallenge and RusCOD anti-cheat profiles refuse unverified third-party binaries by default.


## 2.3.0 — Admin integration (historical note)

Earlier releases described an IW4MAdmin (RaidMax) profile and a generic
"RAID Server Admin Tool" adapter. Neither was ever wired up: no configuration
was written and nothing was sent to IW4MAdmin. The leftovers were removed after
4.18.32. COD4X CONTROL currently supports native CoD4x RCON and B3.
IW4MAdmin remains a separate third-party application
(https://github.com/RaidMax/IW4M-Admin).


## 2.4.0 — Control Center modules

Added a modular server dashboard, live-console UI, player-manager shell,
provider registry, safe RCON command validation, and backup/recovery API.

The RCON validation endpoint deliberately uses an allowlist and does not execute
arbitrary commands. Backup operations copy only selected server directories/files.


## 2.5.0 — eBc Promod Server Provider

Added a first-class eBc Promod provider.

Verified GitHub sources:
- eBc Promod: https://github.com/kristiandz/ebc-pm
- CoD4x Server: https://github.com/callofduty4x/CoD4x_Server
- Promod source: https://github.com/cod4mw/promod

The eBc repository states that its code is ready for live CoD4/CoD4X servers
and lists the required server/mod assets. COD4X CONTROL therefore treats eBc
Promod as a server-profile/provider with compatibility metadata and an install
manifest. It does not silently download or redistribute third-party binaries.


## 2.6.0 — Server lifecycle

Added server preflight validation and backup/recovery controls. Validation is
deliberately conservative: filesystem checks are real, while RCON connectivity
is marked MANUAL until a configured server endpoint is available. No fake
online state or fake RCON result is generated.


## 2.7.0 — FPSChallenge provider

FPSChallenge is now a first-class server/profile selection.

Important: the current GitHub search did not produce a verified official
FPSChallenge repository. The provider therefore points to the public
FPSChallenge website and is explicitly marked `external-source`; no fabricated
GitHub URL is used.

Verified GitHub sources for adjacent components:
- CoD4x Server: https://github.com/callofduty4x/CoD4x_Server
- Promod: https://github.com/cod4mw/promod
- eBc Promod: https://github.com/kristiandz/ebc-pm


## 2.8.0 — FPSChallenge Download Manager

FPSChallenge is now backed by the official download-server directory:
https://dl.fpschallenge.eu/cod4/mods/

The application can query the directory listing at runtime and populate the
available FPS Promod versions/variants instead of hard-coding the version list.
Current indexed examples include fps_promod_284, 285, 285_bots, 286, 300 and
302. The catalog records the exact directory URL for each discovered version.

No assumption is made that every listed version is compatible with every CoD4x
release; compatibility remains a separate validation step.


## 2.9.0 — Compatibility Matrix

Added a compatibility-check layer for CoD4x 21.2–21.5, Promod providers and
FPSChallenge selections.

Important: the official CoD4x GitHub release page currently verifies a 21.2
release, while the requested 21.3–21.5 entries were not independently verified
there in this build pass. They therefore remain selectable but are reported as
runtime-test/unknown rather than falsely marked compatible.

eBc Promod's repository explicitly states CoD4/CoD4X live-server readiness.
FPSChallenge versions are sourced dynamically from its official download server.


## 3.0.0 — UI + FPSChallenge AC + RCON

The UI is now split into focused tabs instead of presenting every module at
once. The palette is intentionally light and restrained.

Added:
- FPSChallenge Anti-Cheat selector
- dynamic FPSAC version catalog from dl.fpschallenge.eu/anticheat/
- FPSAC download routing
- server-side UDP RCON execution
- RCON command allowlist
- RCON password is not written to logs


## 3.0.1 — RC1 technical fixes

- Fixed undefined Anti-Cheat state references in the React UI.
- Fixed missing I18N separators that prevented parsing.
- Added the missing Vite/React entry point and Windows packaging scripts.
- Added FPS Promod 2.86/3.00/3.02 configuration slots.
- Installer artifacts now retain an extension so ZIP/TAR extraction works.
- Installer manifest records the selected anti-cheat profile safely.
- Added release/anti-cheat catalog endpoints without inventing download URLs.
- FPSAC download routing requires an operator-configured verified URL.


## 3.0.2 — RC1 audit fixes

- Added the missing `/api/fpschallenge/catalog` endpoint used by the Version Manager.
- Normalized release availability objects so the UI and backend use the same `available` field.
- Installer logs no longer echo configured artifact URLs.
- Windows build script uses `npm install` because this source package does not ship a package-lock.json.
- No third-party game or anti-cheat binaries are embedded in the source archive.


## One-command Windows build

On Windows, install Node.js 22.12 or newer (recommended: 24 LTS), then double-click `build.cmd`. The script installs npm dependencies first (`npm ci`), then checks the source (`npm run preflight`, whose tests need those packages), runs the Vite production build, creates the Electron NSIS installer, and verifies that the expected EXE exists.

Equivalent PowerShell command:

```powershell
.\build.ps1
```

The generated installer is expected at `dist-installer\COD4X-CONTROL-Setup-3.0.2-x64.exe`.


## FIX8
CFG-Eingaben, `fs_game` und RCON-Port werden zentral validiert; Steuerzeichen und unsichere relative/absolute Mod-Pfade werden abgefangen.

## Lizenz

COD4X CONTROL ist freie Software unter der [GNU Affero General Public License, Version 3 oder später](LICENSE) (SPDX `AGPL-3.0-or-later`). Copyright © 2026 jackdemzy.

Kurz gefasst: Nutzen, Ändern und Weitergeben ist erlaubt, solange geänderte Versionen unter derselben Lizenz mit Quellcode weitergegeben werden. Wer eine geänderte Version über ein Netzwerk für andere bereitstellt (zum Beispiel einen Fernzugriff per Browser), muss diesen Nutzern den Quellcode anbieten (§ 13). Verbindlich ist allein der Lizenztext in `LICENSE`.

Die npm-Abhängigkeiten stehen unter eigenen, mit der AGPL vereinbaren Lizenzen (MIT, ISC, BSD-3-Clause, BlueOak-1.0.0). CoD4X, eBc-B3, Mods und Spieldaten werden nicht mitgeliefert und behalten ihre eigenen Lizenzen.

## 4.18.22 multi-server isolation note

4.18.22 implements roadmap Block 17. Several instances already had their own port, home, config, credentials, plugins, B3 and logs; this release closes the gaps between them. Two instances cannot use the same B3 MySQL database (refused on save and on B3 start). A master token or RCON password that another instance also holds is shown as a warning with the instance names, never with a value. A hand-edited `server.cfg` cannot move the game log out of its own directory. Instances with stored credentials can be launched in parallel (runtime credential scopes in the vault take turns). The native check with three real CoD4x cores (`scripts/verify-4.18.22-multi-server-native.mjs`) passed in 4.18.32 (WSL, 19/19).

## 4.18.23 remote Linux note

4.18.23 implements roadmap Block 18. A Windows CONTROL PC can install, update, start, stop, restart, read the logs of, check the health of, configure, back up and restore CoD4x servers on a Linux machine over SSH, with nothing installed on that machine (SFTP plus a fixed list of commands, library `ssh2`). Login is by key only (no password, no agent); the key lives in the encrypted vault. The first contact with a host never logs in: the SHA-256 fingerprint is shown and must be confirmed as exactly that value, and a changed key afterwards is a hard stop. The game core never runs as root. The base game must already exist on the server (it is only read); only the core and the instance directory are uploaded. RCON, the console, B3, master status, monitoring and the phone gateway are not available for remote servers yet (`REMOTE_RCON_UNSUPPORTED`, `REMOTE_B3_UNSUPPORTED`). Gate: `scripts/verify-4.18.23-remote-linux-gate.mjs` (in-process SSH server and a loopback server); the check against a real sshd and a real core is `scripts/verify-4.18.23-remote-linux-native.mjs` and passed in 4.18.32 (25/25).

## 4.18.24 remote RCON and B3 note

4.18.24 implements Block 18b and closes the gaps Block 18 left for remote Linux servers. RCON (console, online players, kick) runs over SSH: a fixed python3 command on the server sends the packet to 127.0.0.1 there; the packet with the password travels over stdin and never appears in a command line. The RCON password reaches the remote core through a private file (0600) loaded with `+exec` and deleted once the core has read it. B3 is not started by CONTROL on remote servers; as in cod4-monitor (FloMtz2312, AGPL-3.0), CONTROL manages B3's own MySQL/MariaDB database over the network (players, admins, groups, penalties, ban, unban). The database helper has no TLS: use a VPN or Tailscale. Remote servers appear in monitoring (ids `rmt_<id>`) and the phone gateway offers the same actions as for local servers. Gate: `scripts/verify-4.18.24-remote-rcon-gate.mjs`; the native RCON steps are part of `scripts/verify-4.18.23-remote-linux-native.mjs` and passed in 4.18.32.

## 4.18.25 Docker deployment note

4.18.25 implements roadmap Block 19. A server on an SSH host (Block 18) can run as a Docker container instead of a process: the instance gets the field `deployment` (`native` or `docker`). CONTROL builds one small runtime image on the host from a fixed Dockerfile (32-bit Debian, base pinned by digest, sent over stdin without a build context) and starts one container per instance. Nothing of the game is in the image: the base game and the uploaded, hash-checked core are mounted read-only, and the instance directory is the only writable mount, so `main`, `zone`, `mods`, `plugins` and `usermaps` stay ordinary directories on the host (bind mounts, no named volumes). The container has a read-only root file system, no capabilities, no new privileges, a process and memory limit, and Docker never restarts it. A restart, a stop followed by a start, and a switch between `native` and `docker` (only while the instance is stopped) keep every file. Reaching Docker through the `docker` group is equivalent to root on that host; CONTROL asks for a typed confirmation per host and prefers rootless Docker, where the server may not see the real source address of players. Ports published by Docker bypass `ufw`. Docker instances listen on IPv4 only. RCON, monitoring and phone actions work as for native remote servers. Since this release the core for a remote server is read only from the import folder `<data root>/remote-core-import` (shown in the panel); put `cod4x18_dedrun` there and name it relative to that folder. Not included: Docker on this PC, Docker Desktop, Compose. Checked in the cloud container with a scripted docker, a real Docker daemon and a real sshd, always with a stand-in core; the run with a real CoD4x core and base game (`scripts/verify-4.18.25-docker-native.mjs`) is still open. Details: `CHANGELOG-4.18.25.md`.

## 4.24.1 release note

4.24.1 fixes two points found in the PC test of 4.24.0: if a damaged account file stops the start, the message names the log instead of asking about port 8787, and an account file saved with a byte order mark (Windows Notepad) is read. Generated configs now set the join password as `g_password` (a server with `sv_password` was open) and the configured `sv_maxclients` takes effect. See `CHANGELOG-4.24.1.md`.

## 4.24.0 release note

4.24.0 installs the eight plugins of the official CoD4x 21.3 release, shows Promod statistics per player, adds `promod_mode` and `scr_motd` to the config editor and the time zone to schedules. Modded servers start fast with an active RCON console again, and a stop on Windows keeps the last log lines if CONTROL can reach the server over RCON. See `CHANGELOG-4.24.0.md`.

## 4.23.4 release note

4.23.4 replaces 4.23.3, which was never published, and contains all its changes. The ban page now shows whether a server needs a restart and warns when a ban file could not be written, a crafted package ZIP no longer blocks CONTROL during import, every plugin of a server can be enabled instead of only the first one, and the uninstall note is German in a German window. See `CHANGELOG-4.23.4.md`.

## 4.23.3 release note

4.23.3 makes bans work without a running CONTROL: servers with the official CoD4x plugin `simplebanlist` get the bans in their `banlist_v2.dat` and enforce them after their next start (only bans with a player ID). It also fixes bans on IPv6 addresses, which hit a whole prefix, lets schedules of several servers run independently and shows after an uninstall where your data is kept. See `CHANGELOG-4.23.3.md`.

## 4.23.2 release note

4.23.2 keeps your data when you uninstall: the Windows uninstaller up to 4.23.1 also deleted the data folder with servers, vault and settings. Delete the folder by hand for a full wipe. It also keeps Logout visible in narrow or zoomed windows, makes scrollable output reachable by keyboard and enlarges small click targets. 4.23.2 replaces 4.23.1. See `CHANGELOG-4.23.2.md`.

## 4.23.1 release note

4.23.1 fixes "Vault busy" errors while a server runs: the player history added in 4.23.0 opens the vault every 5 seconds, and unlocking the vault or saving a credential at that moment was refused. These changes now wait for their turn. A user limited to some servers no longer sees disk paths or Linux hosts of other servers, nor menu pages the backend refuses, and Ctrl with +, - and 0 zooms the packaged app again. 4.23.1 replaces 4.23.0. See `CHANGELOG-4.23.1.md`.

## 4.23.0 release note

4.23.0 adds schedules per server (restart with warning, backup, announcements, map change), rights per server for each user, a native player history and ban list that works without B3, FastDL settings, a log cap for mod folders (fs_game) and optional Prometheus metrics (`/api/metrics`, off unless `COD4X_METRICS_TOKEN` is set). It also contains the rebuilt Demo Radar page and the dependency bundle that were prepared as 4.22.0, which was tagged but never published. Not tested natively yet: bans with a real player, rights in the UI, a Prometheus scrape, a real `.dm_1` demo with map images. See `CHANGELOG-4.23.0.md`.

## 4.21.0 release note

4.21.0 adds the Demo Radar menu item (Players & admin): a 2D replay of CoD `.dm_1` demo files in the browser, based on the AGPL-3.0 project sunspinx/cod-demo-radar (see `demo-radar/NOTICE.md`). It runs in an iframe with its own Content-Security-Policy and no network access. Map images from the game files are not included; a density background is used instead. Not tested natively yet: the packaged app with a real demo file. See `CHANGELOG-4.21.0.md`.

## 4.20.0 release note

4.20.0 is the UI release. The sidebar is grouped into four sections (Set up, Operate, Players & admin, System); the duplicate Mods page is gone, Audit and Tools are tabs, Diagnostics and Security are one Checks page, Server Config has a Basic and an Advanced view and shows the map rotation, and one server choice at the top applies to every page. Fields that took a typed path now have Browse buttons and a folder browser. The new-server wizard creates a complete server folder: it takes the core from a folder or the official CoD4x 21.2 package files from cod4x.ovh (pinned by SHA-256), can add Bot Warfare 2.2.0 with a bot switch and `fs_game`, and copies the CoD4 game files from an installation it finds (game files are never downloaded). B3 and IW4MAdmin read the game log from the `fs_game` folder. The Bot Warfare dvars are accepted in the server config and the RCON console. Dependabot updates (npm, CodeQL action) are included. Not tested natively yet: the wizard with a real core download and CoD4 copy, the folder browser in the packaged app, starting a server with `fs_game` from the app. See `CHANGELOG-4.20.0.md`.

## 4.19.0 release note

4.19.0 adds IW4MAdmin (Block 25) as a managed companion per server instance, beside B3 (the two do not run on the same instance). CONTROL downloads the pinned release 2026.11.23.2 (SHA-256 checked), creates its database, writes its settings, starts and stops it as a separate process and reads players, admins, bans and penalties through its API with an Owner account stored in the vault. "Lift ban" is the only write. The new main tab "IW4MAdmin" has overview, settings, players, admins, bans, penalties and logs. Needs the .NET Runtime 10 and the ASP.NET Core Runtime 10 (the tab links the download). The IW4MAdmin web page binds 0.0.0.0 (port 1624 by default) like IW4MAdmin itself; the tab warns about this and offers an access list. IW4MAdmin keeps reporting server name, map and player count to its master (`master.iw4.zip` unless its own settings name another); CONTROL never changes that. See `CHANGELOG-4.19.0.md`.

## 4.18.34 release note

4.18.34 bundles the fixes from the full security and debug check of 4.18.33 and from the Codex reviews of those fixes (#119 to #122); functions are unchanged. A start that failed after the core was spawned no longer leaves an orphaned core in `STARTING`; a dropped SSH connection leaves the session pool; restore points survive a clock stepping back. Low findings: less audit noise and an admin-only retention change, a linear B3 path check, a login brake of its own for the desktop window, no password oracle behind the remote proxy, legacy RCON to loopback only, a DNS-rebinding guard for the local API, trivial passwords refused, UNC paths refused on Windows, and Docker `main/` links never followed. Every change of a user account now runs as one transaction, so overlapping requests cannot undo each other. Still open: a client join with players from other networks. Details: `CHANGELOG-4.18.34.md`.

## 4.18.33 release note

4.18.33 bundles the fixes made after the 4.18.32 tag (#111 to #117); functions are unchanged apart from the new join diagnosis. The packaged app has no menu bar, developer tools or reload any more and exits when started with DevTools, inspector or `--js-flags` switches. A read-only join diagnosis per instance explains why players cannot join (nine checks: server running and answering, port holder, core version label, core package files, launch file, network exposure, Windows firewall, master list). Security hardening from the native security check: the first administrator can only be created from the desktop window (or from loopback), vault unlock is braked like the login, login, vault and gateway brakes survive a restart, the data folder gets a protected ACL on Windows, and the API sends security headers and a JSON 404. Native PC findings fixed: atomic renames on Windows retry for up to 10 s under a scanner lock, a WSL timing race in a test, and the Tools page no longer scrolls the whole window. Build tools: minimatch 11.0.10 (Dependabot #93); the glob alert (#94) is documented as tolerable risk in `docs/SECURITY-ADVISORIES.md`. Still open: a client join with players from other networks. Details: `CHANGELOG-4.18.33.md`.

## 4.18.32 testing and hardening note

4.18.32 implements roadmap Block 24 (testing, hardening and optimisation; functions unchanged). New checks: zizmor workflow audit and OpenSSF Scorecard, CycloneDX SBOM and signed build provenance for releases, measured test coverage with a CI floor, fuzzing of the parsers and validators, an upgrade test from the saved data of six earlier releases (4.18.3 to 4.18.31), a load and leak test (two leaks fixed), IPC argument schemas in Electron, CSP and Electron support checks in `release-verify`, lazy-loaded panels (start bundle 578 → 403 KB) with a size budget, and accessibility checks (axe WCAG 2.1 AA, keyboard, labels, contrast, focus) with the fixes they found. Phase J ran the native checks on real hardware (Windows 11 and WSL with the real core): end-to-end flow, three cores, remote Linux over SSH with RCON, the load gate, an upgrade on a copy of real data and the Windows desktop app all passed; what they found is fixed (Windows vault rename under a scanner lock, the Windows core confirming its launch file only in `qconsole.log`, the Linux core writing to stderr, monotonic deadlines, empty SFTP reads, a warning before starting with a locked vault, the current map in the RCON line). Still open: a client join with a real game client, a desktop run without administrator rights, Docker with a real core. Details: `CHANGELOG-4.18.32.md`, summary in German: `docs/BLOCK-24-REPORT.md`.

## 4.18.31 UI language note

4.18.31 makes English the default language of the admin app. German stays selectable at the bottom of the main menu (and on the login screen); the choice is kept per computer (`localStorage`, key `cod4x.ui.lang`). The overview page now has a step-by-step quick start and a short description of every menu item (`lib/overview-guide.mjs`). The Remote Linux page uses the same cards, fields and buttons as the other pages; its functions are unchanged. The phone web app (`/remote/`) is still German only. Details: `CHANGELOG-4.18.31.md`.

## 4.18.30 Release / Installer note

4.18.30 implements roadmap Block 23 and is the release candidate. A release is built only through `scripts/release.mjs` (`npm run release:win` / `npm run release:linux`): preflight, full test suite, Vite, electron-builder, then SHA-256 and artifact verification (`scripts/release-verify.mjs`: expected files, `app.asar` must contain the app and must not contain secrets, tests or build tools). Artifacts: `COD4X-CONTROL-Setup-<v>-x64.exe` (NSIS), `COD4X-CONTROL-Portable-<v>-x64.exe` and `COD4X-CONTROL-<v>-x86_64.AppImage`, each platform with `SHA256SUMS` and `release-manifest.json`. The installer gate (`scripts/verify-4.18.30-installer-gate.mjs`) installs the build and starts its packaged backend: on Linux first run, core discovery and server start with the E2E test core; on Windows silent install, first run and silent uninstall. The GitHub workflow `Release` runs all of it on Windows and Linux and, for a tag `v<version>`, creates a draft release. Not code-signed. How to build, verify and publish: `docs/RELEASE.md`.

## 4.18.29 Security Low findings note

4.18.29 fixes the Low findings of the 4.18.26 security audit (issues #40 to #45, except A1-5; A1-5 followed in 4.18.31 with a pidfd-based Linux stop) and rate-limits changing requests to the admin API (issue #49, `COD4X_WRITE_RATE_LIMIT`, default 300 per minute). The optional vault idle lock is switched on with `COD4X_VAULT_IDLE_LOCK_MINUTES`. Details: `CHANGELOG-4.18.29.md`.

## 4.18.28 End-to-end test note

4.18.28 implements roadmap Block 22. The roadmap flow (Install, Detect Core, BaseGame, Create Server, Config, Start, Map, RCON, Master List, B3, Client Join, Stop, Restart) runs against the real backend process over HTTP, followed by a backend restart; three servers run on consecutive ports; the ten intentional failures (wrong core, missing main/zone files, wrong port, wrong RCON, missing master token, wrong database, B3 down, server crash, missing plugin) are each refused or reported with a named code while CONTROL and a reference server keep running. In CI the core is a native test stand-in (`test/support/e2e-core.mjs`), so the gate `scripts/verify-4.18.28-e2e-gate.mjs` needs Linux and gcc and says SKIP on Windows. The same flow with the real `cod4x18_dedrun` is `scripts/verify-4.18.28-e2e-native.mjs` (`COD4X_CORE`, `COD4X_BASEGAME`); a real client join and the Windows run are manual steps in `docs/WSL-NATIVE-CHECKLIST.md`. No product code changed.

## 4.18.27 Recovery and backup note

4.18.27 implements roadmap Block 21. Before a config change, a CoD4x plugin change, a B3 plugin change, a B3 migration, a server update or a core change CONTROL keeps a restore point of what that change touches (in `<data root>/data/restore-points`, private, checked by SHA-256 before use, at most 256 MiB, 20 automatic and 10 manual points per instance). After the change a check runs; when it fails the point is put back at once. When that fails too, the instance is marked `RECOVERY_REQUIRED` and neither the server nor B3 starts until a point is restored. Each instance panel lists its points; an administrator or operator can create, check and restore them, but a point that brings code back (plugins, the core, own B3 plugins) needs `server.code`, and the B3 database is only reset when the box is ticked and `B3-DATENBANK ZURÜCKSETZEN` is typed. Never part of a point: the vault, `b3/b3.xml`, `b3/plugin_auth.ini`, logs, player data, maps, mods, the base game. New: an administrator can change the core of a local instance (rolled back when the check fails), and a remote server's previous core can be put back (`Core zurücksetzen`). The installer now needs the standard server stopped and refuses archives with links. Details: `CHANGELOG-4.18.27.md`.

## 4.18.26 Security audit note

4.18.26 implements roadmap Block 20. Six areas were each read by an independent reviewer; every finding was reproduced by a failing test, Critical/High/Medium were fixed and Low findings are tracked in issues #40 to #45. The report with every finding, its grade and its test is `docs/SECURITY-AUDIT-4.18.26.md`; `scripts/verify-4.18.26-security-gate.mjs` is part of the preflight. Visible changes: the new admin-only permission `server.code` (choosing or adopting a core, creating instances, installing CoD4x plugins, free start arguments, the B3 interpreter and folder), cores verified only by a manifest next to them must be adopted again, folders other users can write to are refused for Linux cores and for B3, and B3 plugin settings may not point outside B3's folders. Details: `CHANGELOG-4.18.26.md`.
