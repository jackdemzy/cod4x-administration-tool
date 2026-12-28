# COD4X CONTROL 4.23.2 – Uninstall keeps data

Base: 4.23.1 (tag `v4.23.1`, commit 32e45bc). 4.23.2 replaces 4.23.1, which should not be published. Features: see `CHANGELOG-4.23.0.md`; earlier fixes: `CHANGELOG-4.23.1.md`.

## Fix
- **Uninstall keeps your data (#180):** the Windows uninstaller up to 4.23.1 also deleted the data folder with servers, vault and settings, without asking. It now removes only the program, also for a silent uninstall. For a full wipe, delete the data folder by hand. The uninstaller of an older version that is still installed keeps its old behaviour: install 4.23.2 over it before you uninstall.
- **Narrow or zoomed window (#180):** Logout stays visible below 900 px; only the version and the user name are hidden.
- **Keyboard (#180):** scrollable output (RCON console, console log, instance output, config and rotation preview) can be reached with Tab and has a name for screen readers.
- **Click targets (#180):** checkboxes and rotation buttons are at least 24x24 px.
- **Quick start:** the last step, which points to Remote Linux and Audit, is no longer shown to users who may not open Audit.

## Notes
- Not tested natively: the uninstall and the fixes above in the packaged app, Prometheus scrape. The packaged 4.23.1 passed its PC test, including a ban with a real player and the zoom keys.
- Unsigned executables.

## Checks
- Preflight `scripts/preflight-4.23.2.mjs` (version check `verify-4.23.2-version.mjs`, runtime check `verify-4.23.2-runtime.mjs`).
