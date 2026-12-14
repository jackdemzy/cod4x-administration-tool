# IW4MAdmin spike report (Task 0)

Release under test: IW4MAdmin `2026.11.23.2` (pinned). This report has two parts:

- **Part 1, cloud run (2026-12-09, done):** Linux x64 container, no CoD4x server, a small UDP stand-in that answers RCON (Appendix A). Answers what does not need a real game.
- **Part 2, native run (2026-12-09, done):** Rafiki's PC (Windows 11 Pro) and WSL `COD4X-Test` (Ubuntu 24.04.5) against a real CoD4x server with two Bot Warfare bots: parser, in-game `!owner`/`!setpassword`, API login, ban/unban, RSS, stop, WSL start. All steps passed with 2026.11.23.2.

## Blocking finding: a fresh install of 2026.11.23.2 cannot create its database

```
$ dotnet Lib/IW4MAdmin.dll --no-confirm        # empty Database/, any settings
Performing important database migrations that may take some time... Do not close IW4MAdmin!
[FTL] Failed to initialize IW4MAdmin
Microsoft.Data.Sqlite.SqliteException (0x80004005): SQLite Error 1: 'no such column: "_ServerId" - should this be a string literal in single-quotes?'.
Fatal error during initialization
```

- Same error as upstream issue [RaidMax/IW4M-Admin#421](https://github.com/RaidMax/IW4M-Admin/issues/421) (Windows, 2026-11-30), so it is not platform specific. Cause: the historical SQLite migration `20210628154945_AddWeaponReferenceAndServerIdToEFACSnapshot` indexes `"_ServerId"`; the bundled newer SQLite rejects it.
- Fixed upstream in commit [`7f36889`](https://github.com/RaidMax/IW4M-Admin/commit/7f36889b67cfd40d452f0b82abb460631d399e56) ("Fix latent index naming issue"), **not in any release yet** (latest release is still 2026.11.23.2, checked 2026-12-09). Follow-up PR [#424](https://github.com/RaidMax/IW4M-Admin/pull/424) (repair the index on existing databases) is open.
- Upstream workaround (maintainer in #421): initialise with `2026.2.4.1-prerelease`, then update. Reproduced here:
  - `IW4MAdmin-2026.2.4.1.zip` (34671067 bytes, SHA-256 `5c00c45297e3ee80cbc3d042561253a4673319ff3c5e641ab89aae6a1977fe1e`, also `net10.0`): `Migrations are complete!`, 70 migrations, newest `20260203030722_AddTwoFactorBackupCodes`.
  - That database copied into a 2026.11.23.2 install: `Migrations are complete!`, then `Now monitoring Spike`.
- Consequence: the plan's "fresh install extracts into `app/` and runs" does not hold for the pinned release. **Decision (Rafiki, 2026-12-09): use the 2026.2.4.1 bootstrap on fresh installs** (plan, Global Constraints "Database bootstrap"; Task 5).

## Answers from Part 1

| Open point | Answer (cloud) | Evidence |
|---|---|---|
| 1. Prompts with `--no-confirm` | `--no-confirm` exists (`Main(bool noConfirm)` in `Application/Main.cs`, sets the `NoConfirmPrompt` switch) but does **not** suppress the first-run setup. Without a settings file it asks `Enable webfront? / Enable multiple owners? / Enable server-side anti-cheat? / Enable profanity deterring?`; with `Servers: null` it loops forever on `Enter server IP Address/Hostname:` when stdin is closed (64 MB of output in 60 s). With a complete settings file and one server entry: no prompt at all. | runs 1, 2, 4-7 |
| 1. Mandatory keys | A minimal file (`Webfront`, `Servers`, `DatabaseProvider`) fails: `ConfigurationException: Could not validate configuration … 'Auto Message Period' must be greater than or equal to '60'.` CONTROL must write the full default document (fixture `test/fixtures/iw4m/settings-after-run.json`, 45 top-level keys) and change only its owned keys. | run 8 |
| 2. Parser values | `RConParserVersion` and `EventParserVersion` = `CoD4 X - win_mingw-x86 build 1056 Dec 12 2020` (the `Version` set in `Plugins/ParserCoD4x.cs`) selects the CoD4x parser; IW4MAdmin then queried `version`, `sv_running`, `getinfo`, `status`, `g_log`, `g_logsync`, `fs_*`, `net_ip`, … (Appendix B) and reported `Now monitoring Spike`. The real-server check is Part 2. | run 7 |
| 3. Rewrites the file? | Yes, on first run: fills `Id` (a GUID). No new keys were added to a complete file; owned values were kept. | diff before/after run 7 |
| 5. Health endpoint | `GET /api/server` → 200 without login (JSON array, fixture), `GET /api/information/stats` → 200 without login. `/api/admin/bans`, `/api/penalty` → 401; `/openapi/v1.json`, `/api-docs` → 302 to the login page. **Choice: `healthPath = /api/server`** (also tells whether the instance is `online`). | run 7 |
| 6. .NET / RSS (Linux) | Runs on `Microsoft.AspNetCore.App 10.0.16` + `Microsoft.NETCore.App 10.0.16` (`dotnet --list-runtimes` format confirmed for `parseDotnetRuntimes`). RSS about 450 MB after 70 s with no players. SIGTERM: clean exit in 1.5 s. WSL and Windows: Part 2. | runs 7 |

More facts from Part 1:

- **Start needs a reachable game server.** With nothing on the RCON port: `NetworkException: Reached maximum retry attempts to send RCon data to server`, process exits, the webfront never comes up. CONTROL must start IW4MAdmin only while the CoD4x instance runs and map this exit to a clear code (proposal `IW4M_SERVER_UNREACHABLE`).
- **`GET /api/client/search` answers 200 without login** (`{"totalResultCount":0,…}`). With the webfront public (Rafiki's choice) player names are searchable by anyone who reaches port 1624; the CONTROL notice should say so.
- **Outbound calls:** IW4MAdmin printed `IW4MAdmin is up to date` (update check) and `/api/server` showed the host's public IP as `externalIPAddress` (redacted in the fixture). Both happen with the default `MasterUrl`, which CONTROL leaves alone (Rafiki's choice).
- **In-game announcement:** after connecting it sends `say ^5IW4MADMIN ^7is now ^2ONLINE`.

## Part 2: native run (Windows and WSL)

Setup: scratch folders `C:\IW4M-Spike` and `/root/iw4m-spike`. Test server `cod4x18_dedrun.exe +set dedicated 1 +set net_port 28960 +set fs_basepath "<game folder>" +set fs_homepath "C:\COD4X-Test\core" +set fs_game "mods/mp_bots" +exec iw4m-spike.cfg +map_rotate`, cfg with `g_log games_mp.log`, `g_logsync 2`, a random RCON password, `bots_main_firstIsHost 0`, `bots_manage_fill 2`, `bots_manage_fill_mode 1`. Bots: [Bot Warfare](https://github.com/ineedbots/iw3_bot_warfare) v2.2.0 (`iw3bw220.zip`, SHA-256 `7b4a65add11b63dd53cad57a51f32efeb48141e314506543909e813f290796ba`). Server version reported by `version`: `CoD4 X - win_mingw-x86-custom build 1154 May  1 2022`.

Results:

| Topic | Result |
|---|---|
| .NET on Windows | Before: only up to 9.0.23. The official `aspnetcore-runtime-10.0.16-win-x64.exe` installs `Microsoft.AspNetCore.App 10.0.16` **without** `Microsoft.NETCore.App 10`; `dotnet-runtime-10.0.16-win-x64.exe` was needed as well. `evaluateIw4mDependencies` must check both rows and the message must name both packages (or the Hosting Bundle). On Linux `dotnet-install.sh --runtime aspnetcore` brings both. |
| Downloads | Both pinned zips matched size and SHA-256 on Windows. |
| Bootstrap | 2026.2.4.1 → `Migrations are complete!` after about 10 s (70 migrations); `PRAGMA wal_checkpoint(TRUNCATE)`; `Database.db` (512000 bytes) copied into the 2026.11.23.2 install → `Migrations are complete!`, `Now monitoring IW4M Spike`. Same on WSL with a fresh copy. 2026.2.4.1 rewrites its own settings (sets `Id`, drops `LatencyEmaAlpha`/`LatencyProbeIntervalMs`), so the bootstrap must use a throw-away copy of the settings. The bootstrap run also connects to the game server and records the clients it sees. |
| Prompts | Unlike the cloud run, Windows and WSL printed `Enable server-side anti-cheat (IW4 only)? [y/n]: Enable profanity deterring? [y/n]:` even with the complete settings file; with stdin redirected empty both were answered by default and the start went on. CONTROL must spawn with stdin ignored/empty and must not treat these lines as errors. |
| Game log path | `games_mp.log` lives in `<fs_homepath>/<fs_game>/` (here `C:\COD4X-Test\core\mods\mp_bots\games_mp.log`), not in `main/`, when `fs_game` is set. IW4MAdmin logged `Generated game log path is …` with the same path. |
| Parser | `CoD4 X - win_mingw-x86 build 1056 Dec 12 2020` worked with the real build 1154: status, join, say, kill and InitGame events were read. Bots show as `playerid 0`, `address bot`; IW4MAdmin gives each bot name its own GUID (`IgnoreBots: false`). Bot Warfare renames bots on every map change, so each change adds new clients. |
| API without login | `/api/server`, `/api/information/stats`, `/api/client/search` → 200. Players' `networkId` is `0` and `ipAddress` `null` without login (with login: real values). Names are visible. `clientCount` does not count bots. |
| `!owner` silence | The first five `!owner` got no answer: IW4MAdmin's command back-off (`Application/IW4MServer.cs`, `Utilities.GetExponentialBackoffDelay`) blocks players below `Trusted` for `5 s + 2^(n−1) s` (max 2.1 min) after each command attempt; blocked attempts count too; the player is told only on attempt 1 and every 5th. After 3 minutes without a command one `!owner` worked (`Updating 4 from "User" to "Owner"`), then `!setpassword`. CONTROL's help text: "after joining, type `!owner` once; if nothing happens, wait 3 minutes without any `!` command and try once more". |
| Login | `POST /api/client/4/login` with `{"password":…}` from a file → 200, empty body, cookie `.AspNetCore.Cookies` (HttpOnly, path `/`). With the cookie `/api/server`, `/api/client/search`, `/api/admin/bans`, `/api/penalty`, `/openapi/v1.json` → 200. Tested with level Owner (6); lower levels not tested; `!setpassword` itself needs at least Moderator. Permission values: Banned −1, User 0, Flagged 1, Trusted 2, Moderator 3, Administrator 4, SeniorAdmin 5, Owner 6, Creator 7, Console 8. |
| Bans | `!ban both spike test` banned the bot (client 10). **`GET /api/admin/bans` without a filter returned `totalResultCount: 0` while the ban was active** (also with `Count=25`); with `ClientId=10` or `ClientName=both` it appeared. `GET /api/penalty` listed it at once (`penaltyType 5`, `Ban`). CONTROL lists bans from `/api/penalty` and uses `/api/admin/bans?ClientId=` for details. |
| Unban | `POST /api/penalty/unban/10` with `{"reason":"spike test"}` → 200 `{"message":"Client unbanned successfully"}`; `/api/penalty` then shows an `Unban` entry (`penaltyType 6`) and the ban as expired. Only this test ban was lifted. |
| OpenAPI | `/openapi/v1.json` after login: 200, 148380 bytes, OpenAPI 3.1.1, `IW4MAdmin \| v1` 1.0.0. Paths are written with capitals (`/api/Server`), lower-case calls work. Path list: fixture `native-openapi-paths-2026.11.23.2.json`. |
| RSS / stop (Windows) | Working set 439.5 MB after 5 min (2 bots + 1 player), 506.8 MB after 37 min. A hidden process has no Ctrl+C on Windows; `Stop-Process` (hard kill) ended it in 142 ms, port 1624 free. |
| WSL | No .NET before; installed only to `/root/iw4m-spike/dotnet10`. In NAT mode the Windows server is reachable from WSL at the host address (`172.25.160.1:28960`), not at `127.0.0.1`. Start, API 200, RSS 463 MB after 29 s, SIGTERM exit in 105 ms. CONTROL runs IW4MAdmin in the same environment as its instance, so `127.0.0.1` stays right there. |

Fixtures (redacted: public IP `203.0.113.10`, the admin player's name and GUID replaced, `native-server-authenticated.json` shortened to one chat line and three history points): `native-server-anonymous.json`, `native-server-authenticated.json`, `native-client-search-anonymous.json`, `native-admin-bans-unfiltered.json`, `native-admin-bans-by-client.json`, `native-penalty-ban-active.json`, `native-penalty-after-unban.json`, `native-unban-response.json`, `native-openapi-paths-2026.11.23.2.json`.

Changes left on Rafiki's PC: ASP.NET Core Runtime and .NET Runtime 10.0.16 (system-wide, his choice), Bot Warfare in `C:\COD4X-Test\core` (366 new files, none overwritten), the scratch folders. The spike cfg was deleted; files the spike server created were moved to `C:\IW4M-Spike\removed-from-COD4X-Test`.

## Constants (confirmed by Part 2)

| Constant | Value |
|---|---|
| `noConfirmFlag` | `--no-confirm`, spawn with stdin empty |
| `rconParser` | `CoD4 X - win_mingw-x86 build 1056 Dec 12 2020` |
| `eventParser` | `CoD4 X - win_mingw-x86 build 1056 Dec 12 2020` |
| `healthPath` | `/api/server` (200 without login, `online: true`) |
| `mandatoryKeys` | full default document (fixture `settings-after-run.json`); owned keys as in the plan |
| `minimumLevelForApi` | Owner (6) tested; lower levels untested, so CONTROL requires Owner |
| `gameLogPath` | `<fs_homepath>/<fs_game or main>/<g_log>` |
| `banListPath` | `/api/penalty` (`/api/admin/bans` only with a client filter) |

## Appendix A: RCON stand-in used in Part 1

Not product code. Answers `getinfo`/`getstatus`, an empty `status` table and every dvar query in CoD4x format (`"name" is: "value^7" default: "value^7" info: "…"`).

```python
import socket, sys, re
log = open(sys.argv[1], 'a')
s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM); s.bind(('127.0.0.1', 28960))
H = b'\xff\xff\xff\xff'
DV = {'sv_hostname':'Spike^7','version':'CoD4 X - win_mingw-x86 build 1056 Dec 12 2020','shortversion':'1.8','fs_game':'','g_log':'games_mp.log','g_logsync':'2','mapname':'mp_crash','g_gametype':'war','sv_maxclients':'18','sv_privateClients':'0','sv_running':'1','net_ip':'127.0.0.1','net_port':'28960','fs_basegame':'','fs_homepath':'.','g_password':'','sv_customcallbacks':'0','sv_iw4madmin_url':''}
while True:
    data, addr = s.recvfrom(65535)
    msg = data[4:].decode('latin1', 'replace').strip()
    log.write(repr(msg) + '\n'); log.flush()
    if msg.startswith('getstatus') or msg.startswith('getinfo'):
        body = ('infoResponse' if msg.startswith('getinfo') else 'statusResponse') + '\n\\sv_hostname\\Spike\\mapname\\mp_crash\\g_gametype\\war\\sv_maxclients\\18\\shortversion\\1.8\\fs_game\\\n'
    else:
        m = re.match(r'rcon\s+(\S+)\s+(.*)', msg)
        cmd = m.group(2).strip() if m else msg
        if cmd == 'status':
            body = 'print\nmap: mp_crash\nnum score ping playerid steamid name lastmsg address qport rate\n--- ----- ---- -------- ------- --------------- ------- --------------------- ----- -----\n'
        else:
            name = cmd.split()[0] if cmd else ''
            if name in DV:
                body = f'print\n"{name}" is: "{DV[name]}^7" default: "{DV[name]}^7" info: "spike"'
            else:
                body = f'print\n"{name}" is: "^7" default: "^7" info: "spike"' if name else 'print\n'
    s.sendto(H + body.encode('latin1'), addr)
```

## Appendix B: RCON traffic seen during start (runs 7 and 8 together)

```
     14 'rcon <redacted> status\x00'
      1 'rcon <redacted> version\x00'
      1 'rcon <redacted> sv_running\x00'
      1 'rcon <redacted> sv_privateClients\x00'
      1 'rcon <redacted> sv_iw4madmin_integration_enabled\x00'
      1 'rcon <redacted> sv_customcallbacks\x00'
      1 'rcon <redacted> say ^5IW4MADMIN ^7is now ^2ONLINE\x00'
      1 'rcon <redacted> net_ip\x00'
      1 'rcon <redacted> g_password\x00'
      1 'rcon <redacted> g_logsync\x00'
      1 'rcon <redacted> g_log\x00'
      1 'rcon <redacted> fs_homepath\x00'
      1 'rcon <redacted> fs_basepath\x00'
      1 'rcon <redacted> fs_basegame\x00'
      1 'rcon <redacted> _website\x00'
      1 'getinfo\x00'
```

## Native gate (4.19.0, 2026-12-14, Windows 11 PC, branch commit cd6d4e6)

Real CoD4x core build 1154, two bots, fresh data directory. Run by hand against the running backend (the script `scripts/verify-4.19.0-iw4m-native.mjs` first sent a cookie; CONTROL only accepts `Authorization: Bearer`, fixed afterwards).

Passed:
- dependency rows (dotnet, aspnetcore, game-log, port, b3) all ok;
- install on a fresh instance (200, tag 2026.11.23.2, about 20 s, with the database bootstrap);
- start: RUNNING and HEALTHY after about 21 s, "Now monitoring"; the two y/n prompt lines appeared without blocking;
- players and privileged read (the bot `bota` is Owner);
- B3 start next to it: 409 `B3_IW4M_CONFLICT`;
- `!ban botb`: ban visible in CONTROL (active); "Lift ban": `unbanned: true`, then inactive with an unban entry;
- exposure: bindAll true, port 1624;
- stop: STOPPED, port free; update 200; rollback restored iw4mfiles, iw4mdb and record, start works again; rollback while running: 409 `IW4M_RUNNING`; rollback to the first-install point: `installed=false`.

Limits of this run: no real player (`!owner` and `!ban` were written as say lines of a bot into the game log and executed by IW4MAdmin); the Owner password hash of a throw-away password was written into the test database instead of `!setpassword`; WSL skipped (test user has no .NET 10); the reverse direction (B3 enabled, then IW4MAdmin start) and the exposure warning text in the UI were not run by hand (covered by tests).

Findings and decisions:
1. The native script used a cookie: fixed (Bearer token).
2. The IW4M dependency check demands `g_logsync` 1 to 3, the config editor only allows 0 or 1: 1 works; 2 and 3 cannot be set in CONTROL (harmless, kept).
3. The game log path is always `<home>/main/<g_log>`; `fs_game` mods are not considered. Known limit for 4.19.0.
4. After a rollback to "not installed" the settings file with the RCON password stayed: fixed, the rollback now removes it (test added).
5. One update failed once with `IW4M_DOWNLOAD_FAILED` (timeout), the retry passed.
