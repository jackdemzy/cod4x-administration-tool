# IW4MAdmin integration (Block 25, 4.19.0) – Design

Status: decisions by Rafiki in the project thread on 2026-12-09 (see "Decisions"); this document is the written spec for review. Basis: the research report `docs/IW4MADMIN-AND-ROADMAP-IDEAS.md` (PR #104, idea #6) and the B3 blocks 11–16b.

## Goal

CONTROL manages IW4MAdmin as an optional companion application per local instance, the same way it manages B3: it checks the prerequisites, installs a pinned and hash-checked release, writes the configuration from the instance and the vault, starts and stops the process with ownership checks, shows status and logs, and shows IW4MAdmin's player, ban and penalty data inside CONTROL.

IW4MAdmin stays responsible for in-game administration, statistics and its own webfront. CONTROL is the management layer and never re-implements IW4MAdmin.

Gate: **On a local CoD4x 21.2 instance, CONTROL installs IW4MAdmin 2026.11.23.2, starts it without any interactive prompt, IW4MAdmin sees the server and its players, and CONTROL lists those players and lifts a ban through IW4MAdmin.** Natively on Windows (Rafiki's PC) and in WSL `COD4X-Test`.

## Why

- IW4MAdmin is the strongest free player-management tool for CoD4x (player history, bans, stats, webfront). CONTROL's weakest area is player management without B3 (report section 4).
- B3 depends on Python 2.7 (end of life since 2020); IW4MAdmin is maintained (stable release 2026-11-23) and runs on .NET 10.
- Admins who already know IW4MAdmin get it set up without the interactive first-run prompts, with CONTROL's safety rules (hash pinning, vault, process ownership, audit).

## Decisions (Rafiki, 2026-12-09)

| Topic | Decision |
|---|---|
| Scope | Fully managed like B3 **plus player data**: install, configure, start/stop, status, logs, and IW4MAdmin's players, bans and penalties shown in CONTROL. (Options were "detect and link only" and "managed without player data".) |
| Webfront exposure | **Public like the IW4MAdmin default**: bind `http://0.0.0.0:<port>` (default 1624). CONTROL shows that logins travel without HTTPS unless IW4MAdmin's own SSL settings or a reverse proxy are used, and that the port must be open in the firewall. |
| Master list heartbeat | **Always on, like the IW4MAdmin default.** CONTROL does not touch `MasterUrl`; IW4MAdmin reports hostname, map and player counts to `master.iw4.zip` and keeps its own update notice. CONTROL states this once in the IW4MAdmin section. |
| B3 rework on the same building blocks | *Proposed as a follow-up, answer open.* Not part of this block; the shared modules are built so B3 can use them later. |

## Source facts (checked on 2026-12-09, not assumed)

**Spike part 1 changed one assumption (2026-12-09):** the pinned 2026.11.23.2 cannot create a fresh database (upstream #421). Rafiki chose the upstream workaround: on a fresh install CONTROL creates the database once with the pinned bootstrap release 2026.2.4.1, then installs 2026.11.23.2; the step disappears with the next fixed release. Details and the other spike answers: `docs/IW4MADMIN-SPIKE.md`; constants: the plan's Global Constraints.

| Fact | Evidence |
|---|---|
| Latest stable release `2026.11.23.2` (2026-11-23), asset `IW4MAdmin-2026.11.23.2.zip`, 36 056 382 bytes, SHA-256 `145d1b37ff17ab79303cb2abb61486d943620d3cef0a23988a0600ab7657b2bc` | GitHub release page (asset digest) **and** own download + `sha256sum` |
| Target framework `net10.0`, needs `Microsoft.NETCore.App 10.0.0` and `Microsoft.AspNetCore.App 10.0.0` | `Lib/IW4MAdmin.runtimeconfig.json` in the zip; README (".NET 10.0.x ASP.NET Hosting Bundle") |
| Start: `dotnet Lib/IW4MAdmin.dll` (the start scripts only set `DOTNET_CLI_TELEMETRY_OPTOUT=1`; the `.cmd` ends with `pause`) | `StartIW4MAdmin.sh/.cmd` in the zip |
| `Main(bool noConfirm = false, …)` sets the `NoConfirmPrompt` switch (System.CommandLine: `--no-confirm`) | `Application/Main.cs` at tag 2026.11.23.2 |
| First start prompts for webfront, owners, say name and the server list unless a settings file exists | Wiki "Configuration", `ApplicationConfiguration.Generate()` |
| Per-server keys `IPAddress`, `Port`, `Password`, `ManualLogPath`, `GameLogServerUrl`, `RConParserVersion`, `EventParserVersion`, `ReservedSlotNumber`, `AutoMessages`, `Rules` | `SharedLibraryCore/Configuration/ServerConfiguration.cs`, wiki "Configuration" |
| Webfront settings live under `Webfront` (`Enabled`, `BindUrl`, `ManualUrl`, `EnableConnectionWhitelist`, `ConnectionWhitelist`, `UseSsl`, …); default bind `http://0.0.0.0:1624` | wiki "Configuration"/"Webfront", `ApplicationConfiguration.cs` |
| Database `DatabaseProvider` `sqlite` (default), `mysql`, `postgresql` | wiki "Configuration" |
| CoD4x parser name `CoD4x Parser`; status header `num score ping playerid steamid name lastmsg address qport rate`, integer GUIDs | wiki parser table, `Plugins/ParserCoD4x.cs` (shipped as C# script plugin since #406) |
| Heartbeat: `RunUploadStatus` sends hostname, map and player counts of every server to `MasterUrl` (default `https://master.iw4.zip`) whenever the manager runs; there is no separate switch. The same client fetches the version check and translations | `Application/Misc/MasterCommunication.cs`, `Main.cs` |
| Documented webfront REST API (wiki page "API", updated 2026-01-10 and 2026-04-15): cookie login `POST /api/client/{clientId}/login` `{ password }`; `GET /api/server`, `GET /api/server/{id}`, `GET /api/client/search`, `GET /api/client/{id}`, `GET /api/admin/bans`, `GET /api/penalty`, `POST /api/penalty/unban/{targetId}`, `GET /api/information/stats`; IP, GUID and level are filtered by the caller's IW4MAdmin permissions | wiki "API" |
| OpenAPI document at `/openapi/{documentName}.json` and Scalar UI at `/api-docs`, both behind an authorization policy | `WebfrontCore/Program.cs` at tag 2026.11.23.2 (release note "Add Scalar Support" #401) |
| Official Docker image `ghcr.io/raidmax/iw4madmin` (needs a pre-generated settings file) | wiki "Docker-Setup-Configuration" |
| License MIT | repository |

**Still open, decided by the spike (Task 0 of the plan):**

1. Does `dotnet Lib/IW4MAdmin.dll --no-confirm` start without any prompt when CONTROL writes `Configuration/IW4MAdminSettings.json` beforehand? Which keys are mandatory (e.g. `Id`, `Webfront.Enabled`, `Servers[]`)?
2. Exact `RConParserVersion`/`EventParserVersion` values for a CoD4x 21.2 server (the parser's version string is `CoD4 X - win_mingw-x86 build 1056 Dec 12 2020`; the name `CoD4x Parser` may be what the setting expects).
3. Does IW4MAdmin rewrite `IW4MAdminSettings.json` while running (it adds `Id` and defaults)? CONTROL must merge, not overwrite.
4. How a machine account logs in: is `POST /api/client/{id}/login` with a password set by `!setpassword` (Login plugin) accepted, and which IW4MAdmin level/permission set is needed for bans, penalties and unban?
5. Health endpoint: does `GET /api/information/stats` or `GET /api/server` answer without login?
6. Does the 2026.11.23.2 build run under the same .NET 10 runtime on Ubuntu in WSL, and which RSS does one process need (one IW4MAdmin per instance)?

Every answer goes into `docs/IW4MADMIN-SPIKE.md` with the command and output; the plan's later tasks read their constants from there.

## Goals, non-goals, anti-goals

Goals:
- Local instances on Windows and Linux (including WSL), one IW4MAdmin process per instance with its own folder, port, database and log.
- Install and update only the pinned release; rollback through the existing restore points (Block 21).
- No interactive prompt ever; the instance's RCON password comes from the vault.
- Player data in CONTROL: players (search, paging), privileged clients, bans, penalties, and "lift ban".
- English by default, German selectable, like every CONTROL screen.

Non-goals (this block):
- Remote SSH instances (Block 18) and Docker instances (Block 19). The official image exists, so Docker is a later, separate step.
- MySQL/PostgreSQL for IW4MAdmin (SQLite only).
- Installing .NET. CONTROL checks and links to the Microsoft download, like Python for B3.
- Adding bans, kicks, warnings or level changes from CONTROL. IW4MAdmin does those in game and in its webfront; CONTROL offers only "lift ban" because the API has a documented endpoint for it.
- IW4MAdmin plugins management (plugin store, script plugins beyond what the release ships).
- Synchronising CONTROL users/roles with IW4MAdmin accounts.
- A gateway (phone/remote) route. The remote app gets nothing new in this block.
- Reworking B3 (follow-up, see Decisions).

Anti-goals (failure even if it "works"):
- A password (RCON, IW4MAdmin login) in an audit entry, a log shown in the UI, a URL or a response.
- IW4MAdmin and B3 both administering the same server (double kicks/bans, doubled chat commands).
- CONTROL silently opening the webfront to the internet without telling the admin.
- An unverified binary running: no download without the pinned SHA-256.

## Approaches considered

| Approach | Trade-off | Result |
|---|---|---|
| A. Detect and link an existing installation | 1–2 days, but no install/update, no config ownership, player data would depend on a setup CONTROL does not control | Rejected by Rafiki |
| B. Managed companion like B3, without player data | 5–8 days, proven pattern | Basis of this design |
| C. B + player data through the documented webfront API | +2–4 days; depends on the API (documented since 2026-01, OpenAPI available), needs an IW4MAdmin account for CONTROL | **Chosen by Rafiki** |
| D. Read IW4MAdmin's SQLite database directly for player data (like B3's MySQL) | No login needed, but couples CONTROL to an undocumented EF Core schema that changes with every rolling release, and SQLite locking while IW4MAdmin writes | Rejected (my call): the API is the documented contract and applies IW4MAdmin's own permission filtering |
| E. One shared IW4MAdmin process for all instances | Less RAM, but one failure stops all, ports and lifecycle no longer match CONTROL's per-instance model | Rejected (my call); revisit if the spike shows a high RSS |

## Architecture

New modules follow the B3 split (pure logic, service, routes, panel). Names use the prefix `iw4m`.

### Shared building blocks (new, reusable by B3 later)

- `lib/process-identity.mjs`: moves `linuxProcessIdentity`, `windowsProcessIdentity` and `identityMatches` out of `lib/b3-runtime.mjs` unchanged; `b3-runtime.mjs` re-exports them, so B3 behaviour and tests stay identical.
- `lib/release-download.mjs`: `downloadPinned({ url, sha256, maxBytes, timeoutMs, allowedRedirectHosts })`. https only; follows at most 3 redirects and only to `github.com`, `objects.githubusercontent.com` and `release-assets.githubusercontent.com` (the release URL redirects; the existing `downloadTo` refuses every redirect); refuses a larger body; checks SHA-256 before the file leaves the private temp directory. The existing core download keeps its own code in this block.

### `lib/iw4m-release.mjs` (pure data)

`IW4M_RELEASES = [{ tag: '2026.11.23.2', url, sha256: '145d1b…7b2bc', bytes: 36056382, dotnetMajor: 10 }]`, `IW4M_DEFAULT_RELEASE`. Updates of IW4MAdmin arrive with CONTROL releases that add a new pinned entry; CONTROL never follows IW4MAdmin's own `UpdateIW4MAdmin` script.

### `lib/iw4m-dependencies.mjs`

- `parseDotnetRuntimes(stdout)` reads `dotnet --list-runtimes` lines (`Microsoft.AspNetCore.App 10.0.2 [path]`).
- `evaluateIw4mDependencies({ runtimes, dotnetError, release, gameLog, port })` returns rows like B3's matrix: `.NET runtime` (NETCore.App and AspNetCore.App with the release's major version, release builds only: a preview/rc runtime such as `10.0.0-rc.2` does not count, because the .NET host ignores prereleases for the release request `10.0.0`), `game log` (`g_log` set, `g_logsync 1` or `2`), `webfront port` (free on 0.0.0.0, not used by another instance), `B3` (not enabled on this instance).
- `probeDotnet()` runs `dotnet --list-runtimes` with `execFile`, no shell, 15 s timeout.
- The dotnet executable is found on `PATH` unless an override is set. The override is a host-wide setting like B3's interpreter path: `Iw4mEnvironment` stores `{ dotnetPath }` (absolute path or null) in `iw4m-environment.json` (mode 0600), saved through `PUT /api/iw4m/environment` with `server.code` (it names an executable), checked with the same "not writable by others" rule as `assertB3PathsPrivate`, and shown in the Settings sub-item.

### `lib/iw4m-config.mjs`

- `iw4mPaths(instance)`: `<home>/iw4madmin/` with `app/` (extracted release), and inside it IW4MAdmin's own `Configuration/`, `Database/`, `Log/`.
- `renderIw4mSettings({ existing, instance, settings, rconPassword, gameLogPath, parser })` returns the merged JSON. CONTROL owns only these keys and leaves every other key as IW4MAdmin wrote it:
  - `Webfront.Enabled = true`, `Webfront.BindUrl = http://0.0.0.0:<port>` (Decision), `Webfront.EnableConnectionWhitelist`/`ConnectionWhitelist` from the instance settings (empty by default);
  - `DatabaseProvider = "sqlite"`;
  - `Servers = [{ IPAddress: "127.0.0.1", Port: <net_port>, Password: <rcon>, ManualLogPath: <games_mp.log>, RConParserVersion, EventParserVersion }]`, values from the spike.
- The file is written atomically with mode 0600 (Windows: same ACL handling as `b3.xml`), only inside the vault scope of the start, and restored on a failed start, like `b3.xml`.
- `redactIw4mSettings(json)` replaces every `Password`, `SslCertificatePassword`, `ConnectionString` and `Id` with `[redacted]` for the config view.

### `lib/iw4m-runtime.mjs`

Like `B3Runtime`: state file `<home>/logs/iw4m-runtime-state.json`, states `STOPPED/STARTING/RUNNING/STOPPING/FAILED/CRASHED/LOST`, detached spawn of `dotnet Lib/IW4MAdmin.dll --no-confirm` with `cwd = app/`, no shell, minimal env plus `DOTNET_CLI_TELEMETRY_OPTOUT=1`, identity check through `lib/process-identity.mjs`, refusal as root on Linux, stdout/stderr bounded and passed through `redactIw4mOutput`: `redactRuntimeOutput` (CoD4 CVARs, auth commands) plus IW4MAdmin config keys (`Password`, `SslCertificatePassword`, `ConnectionString` in JSON or `key=value`/`key: value` form, case-insensitive) and the literal values of the instance's RCON password and the vault login password. Stored logs and the logs route only ever see the redacted text. "Running" is confirmed only after the health probe (spike item 5) answers within 60 s; otherwise `IW4M_START_TIMEOUT` and the process is stopped.

### `lib/iw4m-install.mjs`

`installIw4m({ instance, release })`: requires the instance's IW4MAdmin to be stopped; downloads through `downloadPinned`; extracts through `lib/archive-install.mjs` (size limits, safe paths) into `app/`, keeping `Configuration/`, `Database/` and `Log/` of an existing install (IW4MAdmin's own update keeps them too). The installed tag is recorded on the instance.

Restore points (Codex review of #124): IW4MAdmin points belong to the instance, not to the CoD4x runtime. The install runs through the instance restore-point flow (`ServerInstanceManager.guardFor(id, 'iw4m.change', { change })`, which captures with `collectInstanceParts` and rolls back with `restoreInstanceParts`), not through `installArtifacts` (that one captures the runtime's `files` part and stays unchanged for the core). Subject `local:<instanceId>`, new action `iw4m.change`; the change itself stages the zip with `stageArchive`, copies it into `app/`, and removes only files that the previously installed release shipped and the new one does not (CONTROL keeps the file list of each installed release in `iw4madmin/release-manifest.json`), so files an admin added (e.g. under `Plugins/`) stay. The new part `iw4mfiles` covers `iw4madmin/app/` without `Log/` and without `Database/`; its file cap is 2048 (the 2026.11.23.2 zip has 429 entries). The database is backed up separately, because it can outgrow the restore-point byte limit (256 MiB, `RestorePointStore` default): before every update, and before the restore point is captured, CONTROL copies `Database/` to `iw4madmin/db-backups/<timestamp>-<old tag>/` (refuses with `IW4M_BACKUP_SPACE` when the free disk space is below twice the database size) and hands its reference to the capture: `guardFor` gains an option `refs` that is merged into the captured parts, so the point carries the ref part `iw4mdb` (`{ dir, bytes, sha256 }`; `iw4mdb` joins `PARTS`). If the capture fails, the fresh copy is deleted again. A rollback puts that copy back together with the point and refuses with `IW4M_DB_BACKUP_MISSING` before changing anything when the copy is gone. Backups live exactly as long as a point refers to them: a sweep after every IW4MAdmin capture and at service start deletes only backup folders that no remaining point of subject `local:<id>` names in `refs.iw4mdb.dir`; the per-subject pruning of the store (20 automatic points) therefore also bounds the backups, and the IW4MAdmin tab shows their total size. `restore.safety` and `manual` points include `iw4mfiles`, so an interrupted generic restore can put the IW4MAdmin files back. Rollback goes through the instance restore points (`restoreInstanceParts`) and their per-subject pruning, never through the runtime restore route. `iw4mfiles` holds binaries, so `pointBringsCode` counts it as code (like `core`/`plugins`) and `iw4mInstalledTag` joins the code record fields: restoring such a point through the generic instance restore route needs `server.code`.

### `lib/iw4m-api.mjs` (player data client)

- Only to `http://127.0.0.1:<port>`, never to the public bind address, so the loopback call works whatever the exposure.
- Logs in with the CONTROL machine account from the vault (new credential kind `iw4m`, JSON `{ clientId, password }`, password 8–128 printable ASCII). Keeps the session cookie in memory per instance, re-logs once on 401.
- Fixed operations, each with a parameter schema (like `lib/b3-admin.mjs`): `servers`, `players { search, offset, limit ≤ 100 }`, `player { clientId }`, `privileged`, `bans { offset, limit }`, `penalties { offset, limit }`, `unban { clientId, reason }`. Unknown input → `IW4M_INPUT_INVALID`.
- Response bodies are capped (1 MiB) and parsed into CONTROL's own shapes; unknown fields are dropped.
- Masking for callers without `config.manage` reuses `maskIp` and `maskGuid` from `lib/b3-admin.mjs` on the structured fields (IPv4 `a.b.c.x`, GUID/NetworkId last 4 characters) and `maskPlayerData` on free text (reasons, names). `maskPlayerData` learns IPv6 literals (replaced by `x`) in this block, which also hardens the B3 views.

### `lib/instance-iw4m-service.mjs`

Orchestrates per instance: `status`, `dependencies`, `settings` (port, whitelist), `install/update/rollback`, `start/stop/restart`, `logs`, `config` (redacted), and the player-data operations. Mutual exclusion with B3: enabling or starting IW4MAdmin while B3 is enabled or running fails `IW4M_B3_CONFLICT`, and `InstanceB3Service.start` gets the mirror check `B3_IW4M_CONFLICT`. Both checks and the spawn run inside one shared per-instance companion lock (`lib/companion-lock.mjs`), so two simultaneous starts cannot both pass the check. Install, update and settings changes need a stopped IW4MAdmin (`IW4M_RUNNING`). Every start runs `recoveryCheck` like B3.

Audit events never contain passwords, IPs, GUIDs, names or reasons: `iw4m.installed { instanceId, actor, tag }`, `iw4m.updated`, `iw4m.rolled_back`, `iw4m.started`, `iw4m.stopped`, `iw4m.crashed`, `iw4m.settings_changed { instanceId, actor, port, whitelistCount }`, `iw4m.account_set { instanceId, actor, clientId }`, `iw4m.unbanned { instanceId, actor, clientId }`.

### API

| Route | Permission |
|---|---|
| `GET /api/instances/:id/iw4m` (status, dependencies, installed tag, exposure warning) | `diagnostics.read` |
| `GET …/iw4m/logs` | `diagnostics.read` (redacted) |
| `GET …/iw4m/config` | `config.manage` (redacted) |
| `PUT …/iw4m/settings`, `PUT …/iw4m/account` | `config.manage` |
| `GET /api/iw4m/environment` / `PUT /api/iw4m/environment` (dotnet override) | `config.manage` / `server.code` |
| `POST …/iw4m/install`, `…/update`, `…/rollback` | `server.code` (code from the internet) |
| `POST …/iw4m/start`, `…/stop`, `…/restart` | `server.manage` |
| `GET …/iw4m/players`, `…/players/:clientId`, `…/privileged`, `…/bans`, `…/penalties` | `diagnostics.read` (masked without `config.manage`) |
| `POST …/iw4m/players/:clientId/unban` | `server.manage` |

No gateway route. The new routes are added to the permission matrix in `installer-server.mjs` (the `server-code` area for install/update/rollback).

### UI (own main tab "IW4MAdmin")

Rafiki asked on 2026-12-09 for B3 to get its own main tab like Runtime or Security, with sub-items (separate thread). IW4MAdmin follows the same pattern from the start:

- New entry `["iw4madmin", <icon>]` in `TABS` (`cod4x-control-improved.jsx`, line ~1654), label "IW4MAdmin", rendered by a lazy-loaded `Iw4mPanel`.
- At the top an instance selector (local instances only). Below it sub-items as a secondary tab row: **Overview**, **Settings**, **Players**, **Admins**, **Bans**, **Penalties**, **Logs**.
- The instance view in Runtime keeps only a one-line status row with a link "Open IW4MAdmin tab".

Content of the sub-items:

- **Overview:** dependency rows with links (.NET download page), installed tag and pinned tag, Install/Update/Rollback, Start/Stop/Restart, state and last error, "Open webfront" link, log tail.
- **Exposure notice** (always visible while the webfront is enabled), with the instance's configured port: "The webfront listens on all addresses (port <port>). Logins are sent without HTTPS unless you enable IW4MAdmin's SSL settings or put it behind a reverse proxy. Open the port in your firewall only if players should see it."
- **Settings:** port, IP whitelist, CONTROL account (client ID + password, write-only; help text: "Run `!owner` once in game, then `!setpassword <password>`; enter your client ID from the webfront profile").
- **Players / Admins / Bans / Penalties** tabs with search and paging, like the B3 Administration section; "Lift ban" only with `server.manage`.
- B3 and IW4MAdmin sections show each other's conflict message when one is enabled.
- Messages for every code in `lib/iw4m-messages.mjs`, English and German.

### Master heartbeat

Always on (Decision). CONTROL leaves `MasterUrl` to IW4MAdmin and writes no override. The overview shows one line with the effective destination read from the settings file: "IW4MAdmin reports this server's name, map and player count to <host>." where `<host>` is the host of `MasterUrl` if the file sets one, otherwise `master.iw4.zip` (IW4MAdmin's default).

## Failure cases

| Case | Code |
|---|---|
| `dotnet` missing / no 10.x runtimes | `IW4M_DOTNET_MISSING` / `IW4M_DOTNET_INCOMPATIBLE` |
| Game log not configured or `g_logsync 0` | `IW4M_GAME_LOG_NOT_CONFIGURED` |
| Port in use or used by another instance | `IW4M_PORT_IN_USE` |
| Download failed / hash mismatch / redirect to another host | `IW4M_DOWNLOAD_FAILED` / `IW4M_INTEGRITY_FAILED` / `IW4M_DOWNLOAD_REDIRECT_REFUSED` |
| Not installed | `IW4M_NOT_INSTALLED` |
| Change while running | `IW4M_RUNNING` |
| B3 enabled or running on the instance (and the mirror case) | `IW4M_B3_CONFLICT` / `B3_IW4M_CONFLICT` |
| RCON password missing | `RCON_PASSWORD_MISSING` |
| Vault locked or busy | `VAULT_LOCKED` / `VAULT_OPERATION_BUSY` |
| Start: process exits, identity mismatch, no health answer | `IW4M_START_FAILED` / `IW4M_IDENTITY_MISMATCH` / `IW4M_START_TIMEOUT` |
| Running as root on Linux | `IW4M_ROOT_BLOCKED` |
| API: no account set, login refused, not running, bad answer | `IW4M_ACCOUNT_MISSING` / `IW4M_LOGIN_FAILED` / `IW4M_NOT_RUNNING` / `IW4M_API_FAILED` |
| API: missing IW4MAdmin permission | `IW4M_PERMISSION_DENIED` |
| Invalid input | `IW4M_INPUT_INVALID` |
| Not enough disk space for the database backup before an update | `IW4M_BACKUP_SPACE` |
| Rollback point names a database backup that no longer exists | `IW4M_DB_BACKUP_MISSING` |

## Testing

All tests are written first and must fail before the code exists (TDD), `node:test`, run as a non-root user with `umask 022`.

- Pure: `parseDotnetRuntimes` (Windows and Linux output, preview builds, missing AspNetCore), dependency evaluation, `renderIw4mSettings` merge (keeps unknown keys including `MasterUrl`, sets only owned keys, whitelist), `redactIw4mSettings`, `redactIw4mOutput` (config keys in JSON and `key=value` form, literal RCON and vault passwords), API parameter schemas, masking.
- `release-download`: local HTTPS test server with redirects to an allowed and a foreign host, oversize body, wrong hash.
- Runtime with fake spawn/inspect (identity mismatch, early exit, health timeout, reconcile after backend restart) – mirrors `test/b3-runtime.test.mjs`.
- Install with a small fixture zip and its hash: fresh install, update keeps `Configuration/` and `Database/`, rollback, refusal while running.
- API client against a fake IW4MAdmin HTTP server built from the wiki examples: login cookie, 401 re-login once, body cap, unknown fields dropped, unban.
- Service: B3 conflict both ways, vault locked, settings file restored after a failed start, audit entries without secrets.
- Gate script `scripts/verify-4.19.0-iw4m-gate.mjs` and native script `scripts/verify-4.19.0-iw4m-native.mjs` (Windows PC and WSL `COD4X-Test`, CoD4x 21.2, bots): install, start without prompt, server visible in `GET /api/server`, a bot appears as a player, ban via in-game command, lift via CONTROL, B3 conflict, rollback.

## Left to the builder

- Exact UI layout within the new main tab, using the existing panel components.
- Internal module boundaries below the named files, as long as the B3 tests stay unchanged.
- The constants from the spike (parser values, health endpoint, mandatory keys), recorded in `docs/IW4MADMIN-SPIKE.md`.

## Calls made without Rafiki (please check)

1. Player data through the API, not the SQLite database (approach D rejected).
2. One IW4MAdmin process per instance (approach E rejected).
3. Only local instances; remote SSH and Docker later.
4. SQLite only; no MySQL/PostgreSQL for IW4MAdmin.
5. From CONTROL only "lift ban"; adding bans and level changes stay in IW4MAdmin.
6. B3 and IW4MAdmin are mutually exclusive per instance.
7. Install/update need `server.code`, like other downloaded code.
8. Target version 4.19.0 (a new companion is a feature step); no version bump happens in the spec/plan PR.
