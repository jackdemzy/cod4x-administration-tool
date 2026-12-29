# COD4X CONTROL 4.23.3 (unreleased) – Bans, schedules, small fixes

Base: 4.23.2 (main 4d510c1).

## Fixes
- **IPv6 bans:** a ban on `2001:db8::1` was stored as `2001:db8:` and hit every address with that prefix. Only a real port (`1.2.3.4:28960`, `[::1]:28960`) is cut off now.
- **Ban list full:** expired and revoked bans counted against the limit of 5000 forever. They stop counting 30 days after they ended.
- **Schedules:** servers no longer wait for each other. A long backup on one server no longer delays the restart or warning on another, and saving the schedule list does not wait for it.
- **Broken `schedules.json`:** the file is copied to `schedules.json.corrupt` and CONTROL starts with an empty list, instead of logging a failure every 30 seconds.
- **Player history:** `players.json` is written at most once a minute while players are online (bans and unbans still write at once).
- **Screen readers:** the installer log on the Runtime page is a named region and reachable with Tab.
- **Uninstall:** the Windows uninstaller now shows where the kept data lives (`%APPDATA%\cod4x-control-installer`); a silent uninstall stays quiet.

## Notes
- Not tested natively: the uninstall message (NSIS) and a real IPv6 ban. A bare IPv6 address with a port but without brackets cannot be told apart from an address and keeps all groups.
