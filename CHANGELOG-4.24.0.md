# COD4X CONTROL 4.24.0

Base: 4.23.4.

## New
- **Official plugins:** the plugin manager installs the eight plugins of the official CoD4x 21.3 release (b3hide, censor, legacybanlist, nehoscreenshotuploader, pchat, simplebanlist, sourcebansplugin, warn) from the release ZIP with a pinned SHA-256. They are installed disabled and need approval as before. Only for 21.3 servers.
- **Promod statistics:** per player accuracy, damage, team damage, bomb, flag and HQ events from the last 8 MB of the server's game log. IDs are masked without the right to change the configuration.
- **Config editor:** `promod_mode` (with suggestions) and `scr_motd`.
- **Schedules:** the page shows the time zone of this PC.

## Fixed
- **Promod statistics:** a linked log folder or hardlinked log is refused, and a tail that starts at a line boundary keeps its first line.
- **`promod_mode`:** parts are accepted in any order; `mr0`, `mr01` and `1v1` with `2v2` are refused, as Promod LIVE 2.20 does.
- **Modded servers:** `qconsole.log` is read from the `fs_game` folder. Before, a start with a mod took about 90 s, RCON counted as inactive and the console and plugin states stayed empty.
- **Windows, stopping a server:** CONTROL first asks the core to `quit` over RCON. Before, the process was killed and the last lines of the game log could be lost. This needs a configured RCON password and an unlocked vault; without them, or with a wrong password, the process is still killed after about 7 s and the last lines are lost. The Windows server writes no `ShutdownGame` line on quit.
- **Starting B3:** a B3 process that exits right away is no longer reported as `B3_IDENTITY_MISMATCH`.

- **Damaged account files:** if `users.json` or `auth-user.json` cannot be read, or holds an invalid account record, CONTROL now stops with a message and leaves the file unchanged. Before, it was silently replaced by a file with only the first administrator, or the first-run setup was offered again. A backup with such a record is not restored (`BACKUP_RESTORE_INVALID_ACCOUNT`).
- **Unknown roles:** a stored role this version does not know becomes `monitor`, not `admin`. A record without a role stays `admin`.
- **Audit trail:** a user limited to some servers can no longer read it (it spans all servers); the Log tab is hidden for them. This changes the rule of 4.23.1.
- **First administrator:** after a failed write, a retry works without a restart.

## Notes
- sourcebansplugin and nehoscreenshotuploader need a web server address and key; without them the plugin table now says why they did not load. CONTROL has no fields for these values yet.
- Promod mods such as fps_promod_276 set `g_log` to `games_mp.log` themselves after the first map. The statistics and the log limit cover that file. B3 and IW4MAdmin still read only the configured path: with such a mod, set `g_log` to `games_mp.log`.
- Tested on Windows (c32ae5d): the eight plugins can be approved, six load, two ask for credentials, and the statistics show a real player's shots. The quit before a stop was tested on Windows (d5eea58). The `qconsole.log` fix and Linux are not tested natively.
- `promod_mode` values follow Promod LIVE 2.20; FPS Promod is unverified.
