# COD4X CONTROL 4.19.0 – IW4MAdmin integration (Block 25)

Base: 4.18.34. Spec and plan: `docs/superpowers/specs/` and `docs/superpowers/plans/` (2026-12-09), spike and native record: `docs/IW4MADMIN-SPIKE.md`.

## New
- **IW4MAdmin per server instance**, managed like B3: install, update and roll back to a restore point (settings, files and database), start, stop and restart as its own process. Identity of the process is checked before CONTROL signals it; B3 and IW4MAdmin refuse to run on the same instance.
- **Pinned download:** IW4MAdmin 2026.11.23.2 by SHA-256 and size, redirects only to allowed hosts. A fresh install first creates the database with the pinned 2026.2.4.1 release, because 2026.11.23.2 cannot create it itself (upstream RaidMax/IW4M-Admin#421, fix unreleased).
- **Main tab "IW4MAdmin":** overview with dependency rows (.NET Runtime 10, ASP.NET Core Runtime 10, game log, port, B3), settings (enable, port, access list, Owner account, `.NET` path with `server.code`), players, admins, bans (lift ban with `server.manage`), penalties and logs.
- **API access:** REST calls to `127.0.0.1` with a vault account, masked IPs and GUIDs without `config.manage`, input validation for every query.
- **Permissions:** install, update, rollback and the `.NET` path need `server.code`; start and stop need `server.manage`; settings and account need `config.manage`; reading needs `diagnostics.read`.

## Public webfront and heartbeat
- The IW4MAdmin web page binds `http://0.0.0.0:<port>` (default 1624) like IW4MAdmin's own default. Logins travel without HTTPS unless IW4MAdmin's SSL setting or a reverse proxy is used. The tab shows a warning with the instance's port; an access list restricts addresses.
- IW4MAdmin reports server name, map and player count to its master (`master.iw4.zip` by default). CONTROL never writes `MasterUrl`; the tab names the master found in the settings file.

## Behaviour changes and notes
- **Downgrade:** after an IW4MAdmin account was stored in the vault, going back to a version older than 4.19.0 is not supported: older versions reject the vault's `iw4m` records as a whole.
- **Bootstrap RCON:** the database bootstrap run uses the dead RCON port 9 on purpose (it only creates the database); the native check verifies this.
- **Dependencies fail closed:** a start needs `g_logsync` 1 to 3 in the instance's config; CONTROL's generated config does not set it.
- Known limits: the game log path is `<home>/main/<g_log>` (mods with `fs_game` are not considered); `g_logsync` can only be 0 or 1 in CONTROL's editor, so 1 is the value to use.
- A rollback to "not installed" removes the settings file written by a start (it holds the RCON password).
- The Windows and Linux stop of IW4MAdmin is a kill (the application has no clean stop signal on Windows).
- CodeQL: three alerts in `lib/iw4m-dependencies.mjs` (admin-set `.NET` path) were closed as false positives; the path is validated, ownership-checked and set only with `server.code`, like B3's Python path.

## Checks
- Preflight `scripts/preflight-4.19.0.mjs` with the IW4MAdmin gate `scripts/verify-4.19.0-iw4m-gate.mjs` and the behaviour tests; native run `scripts/verify-4.19.0-iw4m-native.mjs` (needs .NET 10, a core and a bot).
