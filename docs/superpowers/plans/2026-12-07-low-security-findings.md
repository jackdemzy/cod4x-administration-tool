# Low findings of the native security check (2026-12-07) – plan

Source: native security check of 4.18.32 (main c302734) on Windows 11 and WSL. No high or medium
finding; six low ones. One PR, test first for each, full suite and preflight at the end.

| # | Finding | Fix | Test | Native check needed |
|---|---------|-----|------|---------------------|
| 1 | `--remote-debugging-port` opens a CDP endpoint | packaged app exits before the single instance lock when a DevTools, inspector or `--js-flags` switch is present (`lib/electron-debug-switches.cjs`, `electron-main.cjs`) | `test/low-findings-debug-switches.test.mjs` | yes (Windows EXE) |
| 2 | any local process can create the first admin | `/api/auth/init` needs the desktop secret when the desktop app started the backend; without it (browser, dev server, scripts) loopback only | `test/low-findings-api.test.mjs` | no |
| 3 | wrong vault passphrases are not braked | `LoginThrottle` for unlock and passphrase change, 10 failures / 15 min, 429 `VAULT_UNLOCK_LOCKED` | `test/low-findings-api.test.mjs` | no |
| 4 | a restart lifts the login lock | login and vault brakes stored in `data/security/auth-throttle.json` (0600, temp + `renameWithRetry`); damaged file = empty brakes | `test/low-findings-throttle.test.mjs`, API test with restart | no |
| 5 | no own ACLs on Windows | desktop backend gives its data root a protected ACL via `icacls` (user, SYSTEM, Administrators); every other explicit entry is read back (`icacls /save`, SDDL), removed and the result verified; `COD4X_DATA_ACL=off` switches it off | `test/low-findings-windows-acl.test.mjs` (commands, decision) | yes (icacls on Windows) |
| 6 | `X-Powered-By`, no protective headers | `x-powered-by` off; `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, CSP `default-src 'none'; frame-ancestors 'none'`; JSON 404 | `test/low-findings-api.test.mjs` | no |

Decisions:
- 2: binding to the desktop secret instead of a token file. The secret already exists per launch and the
  window sends it on every request, so the desktop first run needs no change; browser and dev runs keep
  working on loopback.
- 5: restrict instead of warn. A warning asks the user to fix ACLs by hand; icacls with well-known SIDs is
  language independent and ships with Windows. Only the desktop app (or `COD4X_DATA_ACL=restrict`), never
  a drive root, never in dev runs (data root = repository).
- 5 (Codex round 5): only named capability SIDs (`S-1-15-3-1024-...`, Chromium's LPAC grants) stay on
  descendants; package SIDs and well-known capabilities are removed. The root carries an inheritable
  `OWNER RIGHTS` entry with SYNCHRONIZE only, so a foreign owner loses its implicit WRITE_DAC; verified
  on root and tree. Every tree command uses `/L`, so links are never followed out of the data root.
- 5 (native PC check of round 5, Codex round 6): `icacls /remove` failed as a whole on an orphaned SID
  (exit 1332), and `icacls /save /t` walked through a directory junction so the reset changed a file
  outside the data root. Now the root is written as one exact SDDL (`icacls /restore`) when other entries
  remain, the backend walks the tree itself (lstat, links never entered), reads each directory's own
  entries without `/t`, and resets (`/reset /l`) every descendant with a foreign entry, a null DACL, or a
  protected DACL without full control for the user and the owner limit. No step resolves a SID.
- Codex round 7: hard-linked files (`nlink > 1`) are never reset (their DACL is shared with a name that
  may be outside the data root); the pass reports `ACL_HARDLINK_SKIPPED`. No size cap on the walk;
  directories are read and objects reset four at a time, and the window waits up to 120 s for the
  backend. First run without the desktop app: a loopback peer must also name a loopback Host and send no
  forwarding header (`Forwarded`, `X-Forwarded-*`, `X-Real-IP`, `Via`), because a reverse proxy on the
  same machine makes every request a loopback peer; `COD4X_SETUP_TOKEN` (at least 16 characters) makes
  init require it in `X-COD4X-Setup-Token` instead, for proxied or container setups.
