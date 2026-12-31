# COD4X CONTROL 4.23.3 – Bans, schedules, small fixes

Tagged but never published, replaced by 4.23.4 (`CHANGELOG-4.23.4.md`).

Base: 4.23.2 (tag `v4.23.2`, commit 4d510c1). Changes: #182 and #183.

## Fixes
- **IPv6 bans:** a ban on `2001:db8::1` was stored as `2001:db8:` and hit every address with that prefix. Only a real port (`1.2.3.4:28960`, `[::1]:28960`) is cut off now.
- **Ban list full:** expired and revoked bans counted against the limit of 5000 forever. They stop counting 30 days after they ended.
- **Schedules:** servers no longer wait for each other. A long backup on one server no longer delays the restart or warning on another, and saving the schedule list does not wait for it.
- **Broken `schedules.json`:** the file is copied to `schedules.json.corrupt` and CONTROL starts with an empty list, instead of logging a failure every 30 seconds.
- **Player history:** `players.json` is written at most once a minute while players are online (bans and unbans still write at once).
- **Screen readers:** the installer log on the Runtime page is a named region and reachable with Tab.
- **Uninstall:** the Windows uninstaller now shows where the kept data lives (`%APPDATA%\cod4x-control-installer`); a silent uninstall stays quiet.

## Bans in the game server (simplebanlist plugin)
- Servers that run the official CoD4x plugin `simplebanlist` (approved under Plugins) now get CONTROL's bans in their `banlist_v2.dat`. The server enforces them itself after its next start, also when CONTROL is not running. CONTROL still kicks banned players while it runs.
- Only bans with a player ID can be passed on: the plugin matches on the player ID alone and ignores IP-only entries. The ban page says so. Evidence: plugin source `plugins/simplebanlist/main.c` (CoD4x_Server, master).
- The plugin keeps its list in memory while the server runs and reads the file only at start and before it adds a ban itself, so a new ban counts on a running server only after a restart.
- The plugin reads lines of at most 255 bytes. A long ban reason is shortened in `banlist_v2.dat` so that the ban is not lost; CONTROL keeps the full reason.
- IDs that the plugin writes as `[U:32:...]` (`sv_usesteam64id 0`) are recognized, so an unban in CONTROL removes them as well.
- A ban set on the server itself (`permban`, `tempban`) stays when it ends later than CONTROL's ban of the same player. An unban in CONTROL lifts both.
- The bans are also written when the plugin is enabled or approved, and one unusable server folder no longer keeps them from the other servers. The ban page says when a file could not be changed, and that a running server lifts a ban only after its next restart.
- The player ID is masked for users without the right to see full IDs.
- Two bans or unbans at the same moment no longer fail while the player history is saved.

## Notes
- Not tested natively: the uninstall message (NSIS) and a real IPv6 ban. A bare IPv6 address with a port but without brackets cannot be told apart from an address and keeps all groups.
- The ban file passed a PC test with real 21.2 and 21.3 servers, including rejected and allowed joins. The last review fixes to it (masked player ID, one write at a time, sync when the plugin is enabled, clearer messages) are covered by automated tests only.
- Not tested natively either: the uninstall itself, Prometheus scrape.
- Unsigned executables.

## Checks
- Preflight `scripts/preflight-4.23.3.mjs` (version check `verify-4.23.3-version.mjs`, runtime check `verify-4.23.3-runtime.mjs`).
