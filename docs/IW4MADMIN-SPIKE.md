# IW4MAdmin spike report (Task 0)

Release under test: IW4MAdmin `2026.11.23.2` (pinned). This report has two parts:

- **Part 1, cloud run (2026-12-09, done):** Linux x64 container, no CoD4x server, a small UDP stand-in that answers RCON (Appendix A). Answers what does not need a real game.
- **Part 2, native run (pending):** Rafiki's PC and WSL `COD4X-Test` with a real CoD4x 21.2 instance: parser against real `status`, in-game `!owner`/`!setpassword`, API login, ban/unban, Windows start, RSS after 5 minutes.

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

## Constants (Part 1 values; Part 2 confirms or replaces them)

| Constant | Value |
|---|---|
| `noConfirmFlag` | `--no-confirm` |
| `rconParser` | `CoD4 X - win_mingw-x86 build 1056 Dec 12 2020` |
| `eventParser` | `CoD4 X - win_mingw-x86 build 1056 Dec 12 2020` |
| `healthPath` | `/api/server` |
| `mandatoryKeys` | full default document (fixture); owned keys as in the plan |
| `minimumLevelForApi` | Part 2 |

## Part 2 checklist (native, with Rafiki)

1. Windows: pinned zip, SHA-256 check, the 2026.2.4.1 database bootstrap (Rafiki's decision), settings from the fixture with the instance's port, RCON password and `games_mp.log`; `dotnet Lib\IW4MAdmin.dll --no-confirm`.
2. Real `status` with two bots: names, GUIDs, IPs parsed? (`/api/server` → `players`).
3. In game `!owner`, `!setpassword <pw>`; `login.json` (0600) + `curl -c jar -X POST …/api/client/<id>/login -d @login.json`; then with `-b jar`: `/api/server`, `/api/client/search`, `/api/admin/bans`, `/api/penalty`; ban one bot, unban only that bot with `{"reason":"spike test"}`; save `/openapi/v1.json`.
4. RSS after 5 minutes on Windows; the same start in WSL `COD4X-Test`.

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
