# IW4MAdmin Integration (Block 25) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** CONTROL installs, configures, starts and monitors IW4MAdmin per local instance from a pinned release and shows IW4MAdmin's players, bans and penalties (with "lift ban") inside CONTROL.

**Architecture:**
- Pure modules decide (release table, dependency evaluation, settings merge, API parameter schemas); thin I/O modules act (download, install, runtime, API client).
- `InstanceIw4mService` orchestrates per instance, mirrors `InstanceB3Service` and excludes B3 on the same instance.
- Routes and a lazy-loaded panel sit on top. Two shared modules (`process-identity`, `release-download`) are built so B3 can reuse them later.

**Tech Stack:** Node >= 22.12 ESM with `node:test`, Express 5, React 19. Native gate: IW4MAdmin 2026.11.23.2 on .NET 10, CoD4x 21.2 core with bots, Windows (Rafiki's PC) and WSL `COD4X-Test`.

**Spec:** `docs/superpowers/specs/2026-12-09-iw4madmin-integration-design.md`

## Global Constraints

- **Version and branch:** 4.19.0. All repo text, logs and backend error texts in English; UI strings English and German (`lib/iw4m-messages.mjs`).
- **Release pin:** tag `2026.11.23.2`, URL `https://github.com/RaidMax/IW4M-Admin/releases/download/2026.11.23.2/IW4MAdmin-2026.11.23.2.zip`, SHA-256 `145d1b37ff17ab79303cb2abb61486d943620d3cef0a23988a0600ab7657b2bc`, 36056382 bytes, .NET major `10`.
- **Database bootstrap (Rafiki 2026-12-09):** 2026.11.23.2 cannot create a fresh SQLite database (upstream #421, fix 7f36889 unreleased; `docs/IW4MADMIN-SPIKE.md`). On a fresh install only, CONTROL first runs the pinned bootstrap release `2026.2.4.1-prerelease` (`https://github.com/RaidMax/IW4M-Admin/releases/download/2026.2.4.1-prerelease/IW4MAdmin-2026.2.4.1.zip`, SHA-256 `5c00c45297e3ee80cbc3d042561253a4673319ff3c5e641ab89aae6a1977fe1e`, 34671067 bytes, .NET major `10`) in a scratch folder with a throw-away copy of the full settings document (2026.2.4.1 rewrites it) and stdin empty until it prints `Migrations are complete!` (then stops it; at most 120 s, else `IW4M_DB_BOOTSTRAP_FAILED`), copies the checkpointed `Database/Database.db` into `app/Database/`, deletes the scratch folder, and then installs 2026.11.23.2. A release entry with `needsDbBootstrap: false` (the next fixed release) skips the step; updates of an existing install never run it.
- **Download:** https only; at most 3 redirects, only to `github.com`, `objects.githubusercontent.com`, `release-assets.githubusercontent.com`; max 64 MiB; 120 s timeout; SHA-256 checked before extraction.
- **Launch:** `dotnet Lib/IW4MAdmin.dll --no-confirm` (flag spelling confirmed in Task 0), `cwd = <home>/iw4madmin/app`, `shell: false`, env `PATH`, `HOME`, `LANG=C.UTF-8`, `SYSTEMROOT`, `DOTNET_CLI_TELEMETRY_OPTOUT=1`, stdin ignored (empty: the two first-run prompts `Enable server-side anti-cheat`/`Enable profanity deterring` still appear on Windows and WSL and must not count as errors), started only while the CoD4x instance runs (without a reachable server IW4MAdmin exits: `IW4M_SERVER_UNREACHABLE`). Two layers produce that code: the service refuses the start before spawning when the instance is not running or does not answer an RCON `status` (Task 8), and the runtime classifies an early exit whose output contains `Reached maximum retry attempts to send RCon data to server` as `IW4M_SERVER_UNREACHABLE` instead of the generic `IW4M_START_FAILED` (Task 6). Refused as root on Linux. Stop: SIGTERM on Linux (exit in about 0.1 s); on Windows `taskkill /T /F` after identity check (no Ctrl+C for a hidden process; 142 ms in the spike).
- **Settings file:** `<home>/iw4madmin/app/Configuration/IW4MAdminSettings.json`, created from the full default document (`test/fixtures/iw4m/settings-after-run.json` shape; a minimal file fails validation), merged (never replaced), atomic, mode 0600, written only inside the vault scope of a start, previous content restored on a failed start.
- **CONTROL-owned keys:** `Webfront.Enabled = true`, `Webfront.BindUrl = "http://0.0.0.0:<port>"`, `Webfront.EnableConnectionWhitelist`, `Webfront.ConnectionWhitelist`, `DatabaseProvider = "sqlite"`, `Servers` (exactly one entry for the instance: `IPAddress 127.0.0.1`, `Port`, `Password`, `ManualLogPath = <fs_homepath>/<fs_game or main>/<g_log>` (the spike's server wrote `games_mp.log` under `mods/mp_bots/`), `RConParserVersion` and `EventParserVersion` = `CoD4 X - win_mingw-x86 build 1056 Dec 12 2020`, works with build 1154). `MasterUrl` is never written (heartbeat always on).
- **Port:** default 1624; per instance unique; 1024–65535.
- **.NET override:** host-wide `iw4m-environment.json` `{ version: 1, dotnetPath: <absolute path>|null, updatedAt }`, mode 0600; saved with `server.code`; path must pass the `assertB3PathsPrivate` rule (not writable by others).
- **Restore points:** subject `local:<instanceId>`, action `iw4m.change`, part `iw4mfiles` = `iw4madmin/app/` without `Log/` and `Database/`, file cap 2048; ref part `iw4mdb` names the database backup made before the capture (passed through the new `refs` option of `guardFor`); a backup is deleted only when no point refers to it.
- **Vault kind `iw4m`:** JSON `{ "clientId": <positive int>, "password": "<8-128 chars of \x21-\x7e>" }`.
- **API client:** only `http://127.0.0.1:<port>`; body cap 1 MiB; 10 s timeout per request; one re-login on 401. Login `POST /api/client/{id}/login` → 200 with cookie `.AspNetCore.Cookies`; the account must be Owner (only level tested in the spike). Ban list from `GET /api/penalty` (`/api/admin/bans` returns nothing without a client filter), details from `/api/admin/bans?ClientId=`; unban `POST /api/penalty/unban/{id}` with `{reason}` → `{"message":…}`. Health `GET /api/server` (no login). `networkId` (int64) is kept as a decimal string, never as a rounded Number (Task 7).
- **Permissions:** reads `diagnostics.read` (masked without `config.manage`); config view, settings and account `config.manage`; install/update/rollback `server.code`; start/stop/restart and unban `server.manage`. No gateway route.
- **Codes** (each with an `en` and `de` message): `IW4M_DOTNET_MISSING`, `IW4M_DOTNET_INCOMPATIBLE`, `IW4M_GAME_LOG_NOT_CONFIGURED`, `IW4M_PORT_IN_USE`, `IW4M_DOWNLOAD_FAILED`, `IW4M_INTEGRITY_FAILED`, `IW4M_DOWNLOAD_REDIRECT_REFUSED`, `IW4M_NOT_INSTALLED`, `IW4M_RUNNING`, `IW4M_B3_CONFLICT`, `B3_IW4M_CONFLICT`, `IW4M_START_FAILED`, `IW4M_IDENTITY_MISMATCH`, `IW4M_START_TIMEOUT`, `IW4M_ROOT_BLOCKED`, `IW4M_ACCOUNT_MISSING`, `IW4M_LOGIN_FAILED`, `IW4M_NOT_RUNNING`, `IW4M_API_FAILED`, `IW4M_PERMISSION_DENIED`, `IW4M_INPUT_INVALID`, `IW4M_SETTINGS_INVALID`, `IW4M_BACKUP_SPACE`, `IW4M_DB_BACKUP_MISSING`, `IW4M_DB_BOOTSTRAP_FAILED`, `IW4M_SERVER_UNREACHABLE`, `IW4M_RUNTIME_BUSY`, `IW4M_STOP_FAILED`, `IW4M_MANIFEST_INVALID`, `IW4M_ROLLBACK_REQUIRED`, `IW4M_PROCESS_EXITED`, `IW4M_PROCESS_LOST`, `IW4M_INSPECTION_FAILED`; reused: `RCON_PASSWORD_MISSING`, `VAULT_LOCKED`, `VAULT_OPERATION_BUSY`.
- **Audit:** `iw4m.installed|updated|rolled_back { instanceId, actor, tag }`, `iw4m.started|stopped|crashed { instanceId, actor? }`, `iw4m.settings_changed { instanceId, actor, port, whitelistCount }`, `iw4m.account_set { instanceId, actor, clientId }`, `iw4m.unbanned { instanceId, actor, clientId }`. Never a password, IP, GUID, name or reason.
- **Tests:** written first, `node --test`, as a non-root user with `umask 022`; every new test file is registered in `scripts/preflight-4.19.0.mjs`. Existing B3 tests must pass unchanged.
- **PR split (Sparvariante):** PR A = Tasks 0–2, PR B = Tasks 3–6, PR C = Tasks 7–9, PR D = Tasks 10–11. Each PR: CI green + Codex review without open findings before the merge card.

## Review Focus

1. **IW4MAdmin rewrites its settings file while running** (adds `Id`, defaults, reorders): the next start must keep those keys and only replace the owned ones. Test in Task 4 (`keeps keys IW4MAdmin added`).
2. **Two instances pick the same webfront port or 1624 is taken by a foreign process:** the second start must fail `IW4M_PORT_IN_USE` before spawning. Tests in Tasks 2 and 8.
3. **Vault locks or the start fails after the settings file was written:** no RCON password may stay behind in a new file; the previous file comes back, or the file is removed if there was none. Test in Task 8.
4. **The release URL redirects to a host outside the allowlist, or the body grows past 64 MiB without a Content-Length:** refused, temp file deleted, nothing extracted. Tests in Task 1.
5. **IW4MAdmin answers a player request with unexpected fields, HTML (login page) or a 302:** the client returns `IW4M_API_FAILED`/`IW4M_LOGIN_FAILED`, never passes raw bodies to the UI, and never follows a redirect off loopback. Tests in Task 7.

---

### Task 0: Spike on the native machines (no product code)

**Files:**
- Create: `docs/IW4MADMIN-SPIKE.md`

Runs on Rafiki's PC and in WSL `COD4X-Test` (Remote Control session), with a CoD4x 21.2 instance that has `g_log games_mp.log`, `g_logsync 2` and an RCON password.

- [ ] **Step 1:** Download the pinned zip, check SHA-256 `145d1b37…7b2bc`, extract to a scratch folder.
- [ ] **Step 2:** Write `Configuration/IW4MAdminSettings.json` as the full default document (shape of `test/fixtures/iw4m/settings-after-run.json`) with the owned keys set (Webfront enabled, `BindUrl` `http://0.0.0.0:1624`, sqlite, one server `127.0.0.1:<port>` with password, `ManualLogPath`, parser `CoD4x Parser`) and run `dotnet Lib/IW4MAdmin.dll --no-confirm` with stdin empty. A minimal file (only `Webfront`, `Servers`, `DatabaseProvider`) fails configuration validation before any prompt (spike Part 1, open point 1); try it separately, in its own run, only to record which keys are mandatory. Record: prompts (expected: two first-run prompts, "Enable server-side anti-cheat (IW4 only)?" and "Enable profanity deterring?", appear even with the complete settings file; with empty stdin IW4MAdmin takes their defaults and keeps running, so they are not a failure; confirmed natively in Part 2 of `docs/IW4MADMIN-SPIKE.md`), which keys IW4MAdmin added to the file, and the minimal mandatory key set from the separate minimal-file run (spec open points 1 and 3).
- [ ] **Step 3:** Record the `RConParserVersion`/`EventParserVersion` values that make the server show up (try `CoD4x Parser` and the parser's version string) and the status/GUID output with two bots (open point 2).
- [ ] **Step 4:** In game: `!owner`, `!setpassword <pw>`; then write `{"password":"<pw>"}` into `login.json` with mode 0600 (never on the command line, so it is not in shell history or process arguments) and run `curl -c jar -X POST http://127.0.0.1:1624/api/client/<id>/login -H 'Content-Type: application/json' -d @login.json`; delete `login.json` and `jar` after the probe and the same requests with `-b jar` (sending the session cookie): `GET /api/server`, `/api/client/search?clientName=bot`, `/api/admin/bans`, `/api/penalty`, then ban one test bot in game (`!ban <bot> spike test`), read its client ID from `GET /api/penalty` (an unfiltered `/api/admin/bans` returns no entries; `/api/admin/bans?ClientId=<id>` then shows the ban details), and `POST /api/penalty/unban/<that bot's id>` with body `{"reason":"spike test"}` (the wiki requires a reason). Only this test ban is lifted; never unban an ID that was banned before the spike. Record status codes, JSON shapes (field names), required level (open point 4). Save `GET /openapi/v1.json` (if reachable after login) as `test/fixtures/iw4m/openapi-2026.11.23.2.json`.
- [ ] **Step 5:** Record which unauthenticated endpoint answers 200 for the health probe (`/api/information/stats` or `/api/server`) (open point 5), the RSS after 5 minutes, and the Linux run in WSL (open point 6).
- [ ] **Step 6:** Write `docs/IW4MADMIN-SPIKE.md` with every command and output (secrets replaced by `<redacted>`), and the resulting constants table: `rconParser`, `eventParser`, `healthPath`, `mandatoryKeys`, `noConfirmFlag`, `minimumLevelForApi`. Store the real JSON responses (redacted) as fixtures under `test/fixtures/iw4m/` for Task 7.
- [ ] **Step 7:** Commit: `docs(iw4m): spike report for IW4MAdmin 2026.11.23.2`. If a finding contradicts the spec (e.g. prompts cannot be avoided, API login impossible), stop and bring it to Rafiki before Task 1.

### Task 1: Shared building blocks

**Files:**
- Create: `lib/process-identity.mjs`, `lib/release-download.mjs`
- Modify: `lib/b3-runtime.mjs` (import and re-export the three identity functions)
- Test: `test/process-identity.test.mjs`, `test/release-download.test.mjs`

**Interfaces:**
- Produces: `linuxProcessIdentity(pid, { readFile })`, `windowsProcessIdentity(pid, { execFileAsync })`, `identityMatches(identity, expected, platform, uid)` – moved verbatim from `b3-runtime.mjs`.
- Produces: `downloadPinned({ url, sha256, directory, maxBytes = 64 * 1024 ** 2, timeoutMs = 120_000, allowedRedirectHosts = DEFAULT_RELEASE_HOSTS, fetchImpl = fetch }) -> Promise<string /* file path */>`; `DEFAULT_RELEASE_HOSTS = ['github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com']`. Errors carry `code` `IW4M_DOWNLOAD_FAILED`, `IW4M_DOWNLOAD_REDIRECT_REFUSED`, `IW4M_INTEGRITY_FAILED`. The function is generic; only the default codes are IW4M-named, a `codes` option lets B3 use its own later.

- [ ] **Step 1: Write the failing tests**
  - `process-identity`: the existing identity cases from `test/b3-runtime.test.mjs` run against the new module; `import { identityMatches } from '../lib/b3-runtime.mjs'` is the same function object.
  - `release-download` (fake `fetchImpl` returning `Response` objects with `redirect: 'manual'` semantics): `follows a redirect to objects.githubusercontent.com`; `refuses a redirect to example.com with IW4M_DOWNLOAD_REDIRECT_REFUSED`; `refuses a 4th redirect`; `refuses http: urls`; `stops at maxBytes without Content-Length and deletes the temp file`; `wrong hash gives IW4M_INTEGRITY_FAILED and deletes the file`; `correct hash returns a path inside directory with mode 0600 (POSIX)`.
- [ ] **Step 2:** Run `node --test test/process-identity.test.mjs test/release-download.test.mjs`. Expected: FAIL (modules missing).
- [ ] **Step 3:** Move the identity functions; implement `downloadPinned` with `fetch(url, { redirect: 'manual' })`, a byte-counting `Transform` (pattern of `downloadTo` in `installer-server.mjs`) and SHA-256 over the stream.
- [ ] **Step 4:** Run the two new test files plus `node --test test/b3-runtime.test.mjs test/instance-b3-runtime.test.mjs`. Expected: PASS.
- [ ] **Step 5:** Commit: `refactor(runtime): shared process identity; feat: pinned release download`.

### Task 2: Release table and dependencies

**Files:**
- Create: `lib/iw4m-release.mjs`, `lib/iw4m-dependencies.mjs`, `lib/iw4m-messages.mjs`
- Test: `test/iw4m-dependencies.test.mjs`, `test/iw4m-messages.test.mjs`

**Interfaces:**
- Produces: `IW4M_RELEASES` (frozen array, entry `{ tag, url, sha256, bytes, dotnetMajor: 10, needsDbBootstrap }`), `IW4M_DB_BOOTSTRAP_RELEASE` (`{ tag: '2026.2.4.1-prerelease', url, sha256, bytes, dotnetMajor: 10 }`, never offered for install with the Global Constraints values), `IW4M_DEFAULT_RELEASE`, `IW4M_CONSTANTS` (`rconParser`, `eventParser`, `healthPath`, `noConfirmFlag` from `docs/IW4MADMIN-SPIKE.md`).
- Produces: `parseDotnetRuntimes(stdout) -> [{ name, version, major, prerelease: boolean }]`; `probeDotnet(dotnetPath = 'dotnet', { execFileAsync, timeoutMs = 15000 }) -> runtimes`; `evaluateIw4mDependencies({ runtimes, dotnetError, release, gameLog, gameLogSync, port, portFree, portUsedBy, b3Enabled }) -> { ready: boolean, rows: [{ id, ok, code? }] }` with row ids `dotnet`, `aspnetcore`, `game-log`, `port`, `b3`.
- Produces: `class Iw4mEnvironment { constructor(file, { execFileAsync }); read() -> { dotnetPath, updatedAt }; save({ dotnetPath }) -> same; check() -> { runtimes, dotnetError } }` (pattern of `B3Environment` in `lib/b3-dependencies.mjs`; `check` calls `probeDotnet(dotnetPath || 'dotnet')`).
- Produces: `iw4mMessage(code, lang) -> string`.

- [ ] **Step 1: Write the failing tests**
  - `parseDotnetRuntimes` on a Windows sample (`Microsoft.AspNetCore.App 10.0.2 [C:\Program Files\dotnet\shared\Microsoft.AspNetCore.App]`) and a Linux sample; preview `10.0.0-rc.2.25502.107` has `major` 10 and `prerelease: true`; garbage lines are ignored.
  - `evaluateIw4mDependencies`: no runtimes → `dotnet` row `IW4M_DOTNET_MISSING`; only `Microsoft.NETCore.App 10.0.2` → `aspnetcore` row `IW4M_DOTNET_INCOMPATIBLE`; `9.0.x` only → `IW4M_DOTNET_INCOMPATIBLE`; `Microsoft.AspNetCore.App 10.0.16` with `Microsoft.NETCore.App` only up to `9.0.23` (what the Windows ASP.NET Core installer alone leaves, spike part 2) → `dotnet` row `IW4M_DOTNET_INCOMPATIBLE`, and the `en`/`de` message names both packages (.NET Runtime and ASP.NET Core Runtime 10, or the Hosting Bundle); a preview-only host (`Microsoft.NETCore.App 10.0.0-rc.2…` and `Microsoft.AspNetCore.App 10.0.0-rc.2…`) → `IW4M_DOTNET_INCOMPATIBLE` (prereleases never count); `gameLog` empty or `gameLogSync` `'0'` → `IW4M_GAME_LOG_NOT_CONFIGURED`; `portFree: false` or `portUsedBy: 'other-instance'` → `IW4M_PORT_IN_USE`; `b3Enabled: true` → `IW4M_B3_CONFLICT`; all good → `ready: true`.
  - `IW4M_DEFAULT_RELEASE.sha256` equals the pinned value; the URL is https on `github.com`.
  - `Iw4mEnvironment`: saves and reloads an absolute `dotnetPath` with mode 0600; a relative path, a path with control characters or extra keys → `IW4M_SETTINGS_INVALID`; a group/world-writable directory → `B3_PATH_WRITABLE_BY_OTHERS` (shared rule); `check()` probes the override instead of `dotnet` on `PATH`.
  - Every code of the Global Constraints list has non-empty `en` and `de` messages.
- [ ] **Step 2:** Run both files. Expected: FAIL.
- [ ] **Step 3:** Implement. `probeDotnet` uses `execFile` without shell.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(iw4m): release pin, .NET and dependency checks`.

### Task 3: Instance settings and vault kind `iw4m`

**Files:**
- Modify: `lib/server-instance-store.mjs` (new `setIw4m(id, settings)`, default on load), `lib/instance-credential-service.mjs` (kind `iw4m`, `setIw4mAccount`)
- Create: `lib/iw4m-settings.mjs`
- Test: `test/iw4m-settings.test.mjs`, `test/instance-credential-service.test.mjs` (extend)

**Interfaces:**
- Produces: `normalizeIw4mSettings(input) -> { enabled: boolean, port: number, whitelist: string[] }` (defaults `{ enabled: false, port: 1624, whitelist: [] }`; whitelist entries are IPv4/IPv6 literals or CIDR ranges such as `192.168.1.0/24` (IW4MAdmin wiki "Webfront"; Codex #129), at most 32; invalid → `IW4M_SETTINGS_INVALID`).
- Produces: `store.setIw4m(id, settings) -> instance` (same exclusive/persist pattern as `setB3Integration`, line 226); `instance.iw4m` always present after load; `instance.iw4mInstalledTag` (string|null).
- Produces: `credentialService.setIw4mAccount(id, { clientId, password } | null) -> { set: boolean, clientId: number|null }`; `withRuntimeCredentials` yields `credentials.iw4m` as a Buffer holding the JSON `{ clientId, password }` (like every runtime credential; the service parses it and zeroes the buffer) or null; `instanceStatus(id)` reports `iw4m: { set, clientId }`, never the password. `iw4m` is excluded from the generic `changeCredential` path (`CREDENTIAL_INVALID`), like `b3auth`.

- [ ] **Step 1: Write the failing tests:** round-trip `{ enabled: true, port: 1700, whitelist: ['192.168.1.10'] }` across reload; legacy record → defaults; ports `0`, `80`, `65536`, `'1624'` and whitelist `['not-an-ip']` → `IW4M_SETTINGS_INVALID`; vault: set → status `{ set: true, clientId: 5 }`; clientId `0`, password `'short'`, password with space → `CREDENTIAL_INVALID`; locked vault → `VAULT_LOCKED`; status JSON contains no password.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement; add `'iw4m'` to `KINDS` in `instance-credential-service.mjs` only (not to `server-instance-manager.mjs` or the remote list).
- [ ] **Step 4:** Run, plus the full existing `test/instance-credential-service.test.mjs`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(iw4m): instance settings and vault account`.

### Task 4: Settings file rendering

**Files:**
- Create: `lib/iw4m-config.mjs`
- Test: `test/iw4m-config.test.mjs`, fixture `test/fixtures/iw4m/settings-after-run.json` (from the spike, redacted)

**Interfaces:**
- Consumes: `IW4M_CONSTANTS` (Task 2), `normalizeIw4mSettings` output (Task 3), `gameLogPath(instance, gLog)` from `lib/b3-config.mjs`.
- Produces: `iw4mPaths(instance) -> { root, app, settings, database, logDir, stdout, stderr, state }` (`root = <home>/iw4madmin`, `app = <root>/app`, `settings = <app>/Configuration/IW4MAdminSettings.json`, `state = <home>/logs/iw4m-runtime-state.json`).
- Produces: `renderIw4mSettings({ existing /* object|null */, netPort, rconPassword, gameLogFile, settings }) -> object`; `writeIw4mSettings(file, object, { home }) -> { previous: string|null }` (atomic, 0600; refuses a link between the instance home and the file, Codex #129); `restoreIw4mSettings(file, previous, { home })`; `redactIw4mSettings(object) -> object`.

- [ ] **Step 1: Write the failing tests:** `keeps keys IW4MAdmin added` (fixture: `Id`, `MasterUrl`, unknown keys survive unchanged); owned keys set exactly as in Global Constraints; a second server entry in `existing.Servers` is replaced by the single instance entry; `MasterUrl` absent in input stays absent; `rconPassword` empty → throws `RCON_PASSWORD_MISSING`; redaction hides `Servers[].Password`, `Webfront.SslCertificatePassword`, `ConnectionString`, `Id`; file mode `0o600` on POSIX; `restoreIw4mSettings(file, null)` removes the file.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement (atomic write via `renameWithRetry`, pattern of `restoreConfig` in `instance-b3-service.mjs`).
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(iw4m): settings merge, write and redaction`.

### Task 5: Install, update, rollback

**Files:**
- Create: `lib/iw4m-install.mjs`
- Modify: `lib/instance-restore-points.mjs` (`PARTS_BY_ACTION['iw4m.change'] = ['record', 'iw4mfiles', 'iw4mdb']` (`iw4mfiles` = `app/` without `Log/` and `Database/`), `restore.safety` and `manual` stay without `iw4mfiles` (Codex #129: the generic restore skips the IW4MAdmin parts; only `rollbackIw4m` restores them), `RECORD_FIELDS_BY_ACTION['iw4m.change'] = ['iw4mInstalledTag']`, collector for `iw4mfiles` with cap 2048), `lib/restore-points.mjs` (`PARTS` gains `'iw4mfiles'` and the ref part `'iw4mdb'`), `lib/server-instance-manager.mjs` (`guardFor(id, action, { change, verify, actor, refs = {} })` merges `refs` into the captured parts before `store.capture`; existing callers unchanged); in `lib/instance-restore-points.mjs` `pointBringsCode` treats `iw4mfiles` as code and `CODE_RECORD_FIELDS` gains `'iw4mInstalledTag'`
- Test: `test/iw4m-install.test.mjs`, fixture zip built in the test from a few files (`Lib/IW4MAdmin.dll`, `Configuration/DefaultSettings.json`); existing `test/archive-install*.test.mjs` and restore-point tests unchanged

**Interfaces:**
- Consumes: `downloadPinned` (Task 1), `iw4mPaths` (Task 4), `stageArchive`/`assertSafeChildPath` from `lib/archive-install.mjs`, `guardFor` of `ServerInstanceManager` (collect/restore through `collectInstanceParts`/`restoreInstanceParts`).
- Produces: `installIw4m({ instance, release, guard, store, actor, download = downloadPinned }) -> { tag, pointId }` (first copies `Database/` to `iw4madmin/db-backups/<timestamp>-<old tag>/` (`IW4M_BACKUP_SPACE` when free space < 2 × database size), then runs `guardFor(instance.id, 'iw4m.change', { change, actor, refs: { iw4mdb: { dir, bytes, sha256 } } })` of `ServerInstanceManager`, passed in as `guard`, so the point is captured with the backup reference; if the capture fails the copy is deleted; `change` stages the zip with `stageArchive` and copies the entries into `app/`, skipping `Configuration/IW4MAdminSettings.json`, `Database/` and `Log/` of an existing install, and then deletes only files listed in the previous `iw4madmin/release-manifest.json` that the new archive does not contain (admin-added files, e.g. under `Plugins/`, stay); writes the new manifest after success and then runs `sweepIw4mDbBackups({ instance, store })`, which deletes only backup folders that no remaining point of subject `local:<id>` names in `refs.iw4mdb.dir` (also called at service start); `installArtifacts` is not used or changed); `rollbackIw4m({ instance, pointId, store, pointStore, guard, actor })` (itself through `guard` with a fresh database backup, so a rollback that fails half way is undone like an install (Codex #129); inside, `restoreInstanceParts` with the `iw4m.change` parts, plus the database backup recorded in the point's `refs.iw4mdb`; `IW4M_DB_BACKUP_MISSING` before any change when that folder is gone). Both throw `IW4M_RUNNING` when called with `running: true`. Update keeps `Configuration/IW4MAdminSettings.json`, `Database/` and `Log/` of the existing install.

- [ ] **Step 1: Write the failing tests:** `pointBringsCode` returns true for a manifest with part `iw4mfiles`, and for a `record` whose `iw4mInstalledTag` differs from the current one; restoring an `iw4m.change` point through the generic instance restore route as a role with `config.manage` but without `server.code` is refused (403); the point is listed under subject `local:<id>` with action `iw4m.change`, its manifest parts are `['iw4mdb', 'iw4mfiles', 'record']` for an update (also for a fresh install, without `refs.iw4mdb`; rolling that point back moves the bootstrapped `Database/` files aside, so the next install bootstraps again; Codex review #129) and it is never under `default-runtime`; a change that throws after copying half the files leaves `app/` byte-identical to before (automatic rollback); an update whose archive no longer contains `Lib/Old.dll` (listed in the previous manifest) removes it from `app/`, keeps `Database/Database.db`, `Log/x.log` and an admin-added `Plugins/MyPlugin.dll` (not in any manifest), and a rollback brings `Lib/Old.dll` back; with the store's `maxBytes` set to 1 MiB and a 2 MiB `Database/Database.db`, the update still succeeds (the database is not in the point), the backup copy exists, and a rollback restores the database bytes from it; the point's manifest has `refs.iw4mdb.dir` pointing at the copy made before the change (captured with the ref, not added later); with three updates and all three points still in the store, all three backups exist and rolling back to the oldest point restores the oldest database bytes; after the store prunes a point (`maxAutomatic` 2 in the test), the sweep deletes exactly that point's backup and keeps the others; a backup folder deleted by hand makes the rollback fail with `IW4M_DB_BACKUP_MISSING` and leaves `app/` unchanged; a capture failure (`maxBytes` too small for `iw4mfiles`) deletes the fresh backup copy; free space below 2 × database size → `IW4M_BACKUP_SPACE` before anything changes; generic points (`manual`, `restore.safety`) never contain `iw4mfiles` and a generic restore skips `iw4mfiles`/`iw4mdb` and keeps today's `iw4mInstalledTag` (files and database only move together, through `rollbackIw4m`; Codex review #129); rollback after an update restores `Database/Database.db` to its pre-update bytes and leaves `Log/` alone; fresh install extracts into `app/` and records the tag; a fresh install of a release with `needsDbBootstrap: true` first downloads the bootstrap zip (pinned SHA-256 checked, mismatch → `IW4M_INTEGRITY_FAILED`), runs it with an injected spawner until the output line `Migrations are complete!`, stops it, and `app/Database/Database.db` equals the bootstrap's checkpointed file; bootstrap output without that line within the timeout → `IW4M_DB_BOOTSTRAP_FAILED`, `app/` untouched and the scratch folder removed; an update never downloads the bootstrap; update over an install with `Configuration/IW4MAdminSettings.json` and `Database/Database.db` keeps both byte-identical; rollback restores the previous `Lib/IW4MAdmin.dll`; a zip entry `../evil` is refused (existing archive limits); running → `IW4M_RUNNING`; download error leaves `app/` untouched.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement through `guard` (the point holds parts `record`, `iw4mfiles` and, on an update, the ref `iw4mdb`, so the automatic rollback on a failed change and a later manual rollback both restore binaries, database and tag).
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(iw4m): pinned install, update and rollback`.

### Task 6: Runtime

**Files:**
- Create: `lib/iw4m-runtime.mjs`
- Test: `test/iw4m-runtime.test.mjs` (mirrors `test/b3-runtime.test.mjs` with fake spawn/inspect/health)

**Interfaces:**
- Consumes: `lib/process-identity.mjs` (Task 1), `IW4M_CONSTANTS` (Task 2), `iw4mPaths` (Task 4), `redactRuntimeOutput`.
- Produces: `redactIw4mOutput(text, { secrets = [] }) -> string` in `lib/iw4m-runtime.mjs`: `redactRuntimeOutput` plus `Password`, `SslCertificatePassword`, `ConnectionString` values in JSON (`"Password": "x"`) and `key=value`/`key: value` form (case-insensitive), plus every literal in `secrets` (RCON password, vault login password; values shorter than 4 characters are still replaced). All stored and served IW4MAdmin output goes through it.
- Produces: `class Iw4mRuntime { constructor({ instanceId, platform, stateFile, paths, spawn, inspect, health /* async () => boolean */, onEvent, getuid, startTimeoutMs = 60000, stopTimeoutMs = 15000, pollMs = 500 }); load(); start({ dotnetPath }); stop(); reconcile(); snapshot(); outputTail(); get running }`. States and events as `B3Runtime` with prefix `iw4m.`.

- [ ] **Step 1: Write the failing tests:** start spawns `dotnet` with `['Lib/IW4MAdmin.dll', IW4M_CONSTANTS.noConfirmFlag]`, `cwd` = `paths.app`, `shell: false`, env contains `DOTNET_CLI_TELEMETRY_OPTOUT=1` and nothing from a poisoned `process.env.SECRET`; health true on 3rd poll → `RUNNING`; health never true → `IW4M_START_TIMEOUT` and the child is killed; early exit → `IW4M_START_FAILED`; early exit whose output contains `NetworkException: Reached maximum retry attempts to send RCon data to server` → `IW4M_SERVER_UNREACHABLE` (not `IW4M_START_FAILED`), and the error message carries no output text; identity mismatch → `IW4M_IDENTITY_MISMATCH`; root on Linux → `IW4M_ROOT_BLOCKED`; after a simulated backend restart, `reconcile` keeps a matching process and marks a foreign PID `LOST`; output with `rcon_password abc` is redacted; `"Password": "s3cret"`, `SslCertificatePassword=pfxpw`, `ConnectionString: Data Source=x;Password=y` and a bare occurrence of the instance RCON password are redacted in the persisted log file and in the logs route response.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement, following `B3Runtime` (state persistence, exclusive lock, detached spawn, stdout/stderr files on Linux).
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(iw4m): process runtime with health gate`.

### Task 7: API client (player data)

**Files:**
- Create: `lib/iw4m-api.mjs`
- Test: `test/iw4m-api.test.mjs` (local `http.createServer` fake built from the spike fixtures)

**Interfaces:**
- Consumes: `maskIp`, `maskGuid`, `maskPlayerData` from `lib/b3-admin.mjs`.
- Modify: `lib/b3-admin.mjs` (`maskPlayerData` also replaces IPv6 literals, e.g. `2001:db8::1` and `::ffff:10.0.0.1`, with `x`); test in `test/b3-admin.test.mjs`.
- Produces: `IW4M_API_OPERATIONS` (frozen schema table) and `validateIw4mQuery(name, params) -> params` (`IW4M_INPUT_INVALID` otherwise). Operations: `servers {}`, `players { search: 1-32 chars, offset >= 0, limit 1-100 = 50 }`, `player { clientId > 0 }`, `privileged {}`, `bans { offset, limit }`, `penalties { offset, limit }`, `unban { clientId > 0, reason: 1-255 printable }`.
- Produces: `class Iw4mApiClient { constructor({ port, account /* () => Promise<{clientId,password}|null> */, fetchImpl = fetch, timeoutMs = 10000, maxBytes = 1048576 }); query(name, params) -> normalized result }`; `maskIw4mResult(name, result, full) -> result`.
- Normalized shapes (CONTROL's own, unknown fields dropped): player `{ clientId, name, level, guid, ip, lastSeen, online }`; ban/penalty `{ penaltyId, clientId, clientName, type, reason, issuedAt, expiresAt, active }`; server `{ id, hostname, map, players, maxPlayers }`. Field mapping from the spike fixtures. IW4MAdmin's `networkId` is a signed 64-bit integer and often exceeds `Number.MAX_SAFE_INTEGER`; the client parses bodies with a `JSON.parse` reviver that reads `networkId` from the raw source text (`context.source`, Node >= 22) and keeps it as a decimal string, so the GUID and its masked last 4 digits are never rounded.

- [ ] **Step 1: Write the failing tests:** login posts `{ password }` to `/api/client/<id>/login` and reuses the cookie; a 401 triggers exactly one re-login, a second 401 → `IW4M_LOGIN_FAILED`; no account → `IW4M_ACCOUNT_MISSING`; 403 → `IW4M_PERMISSION_DENIED`; connection refused → `IW4M_NOT_RUNNING`; HTML body, 302 or body > 1 MiB → `IW4M_API_FAILED`; requests go only to `127.0.0.1:<port>` and use `redirect: 'manual'`; `players` maps fixture fields and drops unknown ones; `unban` posts to `/api/penalty/unban/<clientId>`; masking turns `192.168.1.23` into `192.168.1.x` and GUID `1234567890` into `…7890` when `full` is false, and a penalty reason `"evading from 2001:db8::1"` comes back as `"evading from x"`; schema rejects `limit: 101`, `search: ''`, `clientId: -1`, reason with `\n`; `networkId` `1234567890123456789` (fixture `native-server-authenticated.json`) comes back as the string `"1234567890123456789"` (`full`) and masked as `…6789`, and the negative `-1764977027` from `native-admin-bans-by-client.json` stays exact.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement. The password lives only in the login request body; it never enters an error message.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(iw4m): webfront API client for player data`.

### Task 8: Instance service and B3 exclusion

**Files:**
- Create: `lib/instance-iw4m-service.mjs`
- Create: `lib/companion-lock.mjs`
- Modify: `lib/instance-b3-service.mjs` (`start` runs its conflict check `iw4mIsEnabledOrRunning(id)` → `B3_IW4M_CONFLICT` and the spawn inside `companionLock.run(id, …)`; constructor options `iw4m = null`, `companionLock`)
- Test: `test/instance-iw4m-service.test.mjs`, `test/instance-b3-runtime.test.mjs` (one added case)

**Interfaces:**
- Consumes: everything from Tasks 2–7; `credentials.withRuntimeCredentials`, `recoveryCheck`, `exclusive` like `InstanceB3Service`.
- Own review of #129: the service-start `sweepIw4mDbBackups` runs under the same instance lock as install and rollback (a sweep between a fresh backup and its capture would delete it); `runtime.load({ secrets })` passes the vault literals after a backend restart, otherwise IW4MAdmin's own log is not served.
- Produces: `createCompanionLock() -> { run(instanceId, action) -> Promise }` (per-instance promise chain; one instance in `installer-server.mjs` is passed to both services).
- Produces: `class InstanceIw4mService { constructor({ store, credentials, b3, runtimeFactory, apiFactory, install, probeDotnet, portCheck, recoveryCheck, onEvent }); status(id, { full }); dependencies(id, { fresh }); setSettings(id, input, actor); setAccount(id, input, actor); install(id, actor); update(id, actor); rollback(id, pointId, actor); start(id, actor); stop(id, actor); restart(id, actor); logs(id, { full }); config(id); query(id, name, params, { full }); unban(id, clientId, reason, actor); isEnabledOrRunning(id) }`.

- [ ] **Step 1: Write the failing tests:** B3 start and IW4MAdmin start fired at the same time on one instance (both fakes delay their spawn by 50 ms) → exactly one process starts and the other call fails with its conflict code; two different instances start in parallel without waiting on each other; start with B3 enabled → `IW4M_B3_CONFLICT`, and B3 start with IW4MAdmin enabled → `B3_IW4M_CONFLICT`; start writes the settings file inside the vault scope and restores the previous file when the runtime start throws (and removes it when there was none); locked vault → `VAULT_LOCKED` and no file; instance not running, or its RCON `status` probe fails or times out → `IW4M_SERVER_UNREACHABLE` before the settings file is written and before spawn, while a runtime that throws `IW4M_SERVER_UNREACHABLE` passes that code through unchanged; port used by another instance's `iw4m.port` → `IW4M_PORT_IN_USE` before spawn; `setSettings`/`install` while running → `IW4M_RUNNING`; not installed → `IW4M_NOT_INSTALLED`; `unban` emits `iw4m.unbanned { instanceId, actor, clientId }` and no audit entry contains the password, the IP or the reason; `status` includes `exposure: { bindAll: true, port }` with the instance's configured port (1700 in the test, not 1624) and `heartbeat: 'iw4madmin-default'`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run, plus all `test/instance-b3-*.test.mjs`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(iw4m): instance service, B3 exclusion and audit`.

### Task 9: Routes and permission matrix

**Files:**
- Modify: `installer-server.mjs` (service wiring next to `b3Service` near line 2827, routes next to the B3 routes near line 3156, matrix entry in the `server-code` area near line 471)
- Test: `test/iw4m-routes.test.mjs` (pattern of the existing route/permission tests)

**Interfaces:**
- Consumes: `InstanceIw4mService` (Task 8).
- Produces: `GET/PUT /api/iw4m/environment` (`config.manage`/`server.code`) and the routes of the spec's API table, each through `instanceRoute`, error codes mapped to HTTP 400/403/409/423/502 like `b3Route`.

- [ ] **Step 1: Write the failing tests:** each route rejects a role without its permission (403); `diagnostics.read` without `config.manage` gets masked players; `GET …/iw4m/config` never contains the RCON password; `POST …/install` and `PUT /api/iw4m/environment` need `server.code`; the permission matrix lists the three install routes in `server-code`; no `/api/remote/…iw4m` route exists.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run, plus `node --test test/permission*.test.mjs`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(iw4m): API routes`.

### Task 10: Panel

**Files:**
- Create: `lib/instance-iw4m.jsx`
- Modify: `cod4x-control-improved.jsx` (new `TABS` entry `["iw4madmin","◆"]` at line ~1654, label "IW4MAdmin" in both languages, lazy `Iw4mPanel` rendered for `tab==="iw4madmin"` next to line ~2623; one status row with a link to the tab in the instance view near `InstanceB3Runtime`, line ~1411), `lib/instance-b3-runtime.jsx` (conflict note)
- Test: `test/instance-iw4m.test.mjs` (pattern of `test/instance-b3-admin.test.mjs`)

**Interfaces:**
- Consumes: routes (Task 9), `iw4mMessage` (Task 2). UI pattern of the B3 main tab from PR #125 (merge it first): `TABS` entry after `"runtime"`, lazy workspace page with the instance selector on top, sub-item bar as `role="tablist"`, panels remounted with `key={`${section}:${instance.id}`}`, `lib/b3-section.jsx` as section wrapper and the `.b3-page` form/table styles in `src/styles.css` (rename to a shared class name if both pages use it).
- Produces: `Iw4mPanel({ de, request })` (main tab: instance selector + sub-tab row Overview, Settings, Players, Admins, Bans, Penalties, Logs) and `Iw4mStatusRow({ instance, de, request, onOpen })` for the instance view.

- [ ] **Step 1: Write the failing tests:** the main menu lists "IW4MAdmin" and the tab renders the instance selector and the seven sub-items; switching the instance reloads the data of the selected one; renders dependency rows with the .NET link `https://dotnet.microsoft.com/download/dotnet/10.0`; shows the exposure notice with the instance's configured port (an instance on 1700 says "port 1700", never 1624) while the webfront is enabled; the Settings sub-item shows and saves the .NET override path only for `server.code`; shows the heartbeat line "IW4MAdmin reports this server's name, map and player count to master.iw4.zip." without `MasterUrl` in the settings and "… to master.example.org." when the file sets `MasterUrl` `https://master.example.org`; "Lift ban" absent without `server.manage`; account password field is write-only (no value rendered after save); German strings come from `iw4mMessage(code, 'de')`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement with the existing panel components and styles.
- [ ] **Step 4:** Run, plus `npm run build`. Expected: PASS, build without warnings that are new.
- [ ] **Step 5:** Commit: `feat(iw4m): instance panel`.

### Task 11: Gates, release metadata, native run

**Files:**
- Create: `scripts/preflight-4.19.0.mjs`, `scripts/verify-4.19.0-iw4m-gate.mjs`, `scripts/verify-4.19.0-iw4m-native.mjs`, `CHANGELOG-4.19.0.md`
- Modify: `package.json` (version and `preflight` script), `README.md` (IW4MAdmin section, current facts only), `docs/IW4MADMIN-AND-ROADMAP-IDEAS.md` (idea #6 marked done with a link to this plan)

- [ ] **Step 1:** Gate script checks: pinned hash present in `lib/iw4m-release.mjs`; every code has `en`/`de`; no `MasterUrl` write in `lib/iw4m-config.mjs`; every new test file registered in the preflight. Run `node scripts/verify-4.19.0-iw4m-gate.mjs`. Expected: PASS.
- [ ] **Step 2:** `scripts/preflight-4.19.0.mjs` = 4.18.34 preflight + the IW4M gate + the new test files. Run `npm run preflight` as non-root with `umask 022`. Expected: PASS.
- [ ] **Step 3:** Run the full suite (`npm run coverage`, the repo has no `test` script). Expected: 0 failures.
- [ ] **Step 4:** Native run (Remote Control on Rafiki's PC, then WSL `COD4X-Test`): `node scripts/verify-4.19.0-iw4m-native.mjs --instance <id>` performs install, start without prompt, `GET /api/server` lists the instance, a bot shows up as player, in-game `!ban` of a bot, "Lift ban" through CONTROL, B3 conflict, rollback. Record the output in `docs/IW4MADMIN-SPIKE.md` (section "Native gate").
- Own review of #129: `CHANGELOG-4.19.0.md` states that downgrading below 4.19.0 after an IW4MAdmin account was stored is not supported (older versions reject the vault's `iw4m` records as a whole), and that the native run checks the database bootstrap against the dead RCON port 9.
- [ ] **Step 5:** Commit: `chore(release): 4.19.0 IW4MAdmin integration`.
