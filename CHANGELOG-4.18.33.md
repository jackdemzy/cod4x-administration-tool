# COD4X CONTROL 4.18.33 – maintenance release

Base: 4.18.32 (tag `v4.18.32`, commit 35d50a3). 4.18.33 contains everything merged after that tag (#111 to #117). Functions are unchanged apart from the new join diagnosis.

## Desktop app (#111, #117)

- The packaged app sets no menu bar on Windows and Linux (a minimal app and Edit menu on macOS for copy/paste) and creates its window with the developer tools off; the View menu could open DevTools and reload the page. Development runs keep the default menu.
- The packaged app exits when it is started with `--remote-debugging-*`, `--inspect*` or `--js-flags` (`lib/electron-debug-switches.cjs`).

## Client join diagnosis (#112)

- New read-only report per instance, `POST /api/instances/:id/join-diagnosis` (`server.manage`), panel below the master section, English and German. Nine checks: server running, server answering (getinfo), UDP port holder (for example the game client next to a loopback server), core build version against its label, core package files, launch file confirmation, network exposure, Windows firewall rule (effective policy, block rules win) and master list (a check older than 10 minutes no longer confirms reachability, `JOIN_MASTER_STALE`).
- Removed the IW4MAdmin/RaidMax leftovers (unused constants, a dead ConfigBuilder branch, README text). Nothing was ever sent to IW4MAdmin.

## Security hardening from the native security check (#117)

- First administrator (`/api/auth/init`): only with the desktop window's per-launch secret when the desktop app runs; otherwise with `X-COD4X-Setup-Token` when `COD4X_SETUP_TOKEN` is set; otherwise only from a loopback peer with a loopback `Host` and no forwarding header.
- Vault unlock and passphrase change are braked like logins (`429 VAULT_UNLOCK_LOCKED`).
- Login, vault and remote gateway brakes are stored in `data/security/auth-throttle.json` and survive a backend restart; the state is written before the answer. Keys longer than 200 characters are stored as their SHA-256.
- Windows: the desktop backend sets a protected ACL on its data root (current user, SYSTEM, Administrators, OWNER RIGHTS) and walks the tree without following links (`lib/windows-data-acl.mjs`).
- The API no longer sends `X-Powered-By` and sends `X-Content-Type-Options: nosniff`, `X-Frame-Options`, `Referrer-Policy` and a CSP; unknown API paths answer with a JSON 404.

## Native PC findings (#116)

- Windows: atomic renames retry with exponential backoff for up to 10 s when a scanner holds the file (was about 0.7 s); a target that can never be replaced fails at once (`lib/atomic-rename.cjs`, used by the backend and the Electron main process).
- Test: the WSL timing race in `test/linux-runtime-lifecycle.test.mjs` waits with a deadline.
- The Tools page no longer scrolls the whole window and the side menu out of view (the GSC assistant scrolls only its message list). A browser test checks four window sizes.

## Dependencies (#110, #114, #115)

- Build tools only: minimatch override `^11.0.10` (GHSA-3924-r96c-gp9w, Dependabot alert #93). The shipped app does not contain minimatch.
- glob 7.2.3 (dev dependency of electron-builder, GHSA-c6wh-w8c3-cv3g, alert #94) is documented as tolerable risk in `docs/SECURITY-ADVISORIES.md`: the vulnerable code exists only in glob 9 and newer, and no safe override exists.

## Version

- Version 4.18.33 in `package.json`, `package-lock.json`, `BUILD_INFO.json`, `build.ps1` and the UI; new `scripts/preflight-4.18.33.mjs`, `scripts/verify-4.18.33-version.mjs` and `scripts/verify-4.18.33-runtime.mjs`. The Block 24 quality gate (`scripts/verify-4.18.32-quality-gate.mjs`) stays part of the preflight.

## Still open

- A client join with players from other networks.
- NSIS install in a clean VM or sandbox, the AppImage on a real Linux desktop.
- Windows executables are not code-signed.
