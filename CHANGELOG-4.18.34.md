# COD4X CONTROL 4.18.34 – security and debug fixes

Base: 4.18.33 (tag `v4.18.33`, commit c138b76). 4.18.34 contains the fixes from the full security and debug check of 4.18.33 (2026-12-08) and from the Codex reviews of those fixes (#119 to #122). Functions are unchanged; a few inputs that were accepted before are now refused (see "Behaviour changes").

## High and Medium findings (#119)

- **H-1:** a start that failed after the core was spawned (for example a cold PowerShell timing out on Windows) left the instance in `STARTING` with an orphaned core that could not be stopped. Transient process checks are now retried within a 25 s start deadline; any failure after spawn ends the child through its own handle, clears the process start time, keeps an early exit code and stores `FAILED`.
- **M-1:** an SSH connection that dropped stayed in the session pool forever (ssh2 throws `Not connected` without a code). The session now tracks close and end, reports `REMOTE_CONNECT_FAILED`, and the pool replaces a closed session.
- **M-2 (+ N-12):** after the clock stepped back, a new restore point sorted as the oldest and was pruned by its own capture, so a failed change was marked `RECOVERY_REQUIRED` on a missing point. Point names now continue after the newest one, and the new point and the point being restored are never pruned.

## Low findings (#120)

- Audit: allowed reads are no longer audited; a denied permission check is written once per user, permission and minute with a repeat count. Only an administrator may lower the audit retention.
- B3 plugin path check runs in linear time (80,000 blanks took 6 s).
- `/api/installer`: a refused profile is a 400 with an audit entry (was a 500).
- Login: the desktop window has a login brake of its own, so a local process can no longer keep the administrator locked out; turning off the second factor shares the user's login brake.
- Remote gateway behind the public proxy: a login without a second-factor code is answered `REMOTE_TOTP_REQUIRED` before any password check (no password oracle).
- User changes that are refused or cannot be stored do not stay in effect in memory.
- Legacy `/api/rcon/execute` reaches 127.0.0.0/8 only.
- `auth/status` shows no account name; direct loopback requests to `/api` that name a foreign DNS host are refused (DNS rebinding); `COD4X_ALLOWED_HOSTS` admits further names.
- Trivial passwords are refused (fewer than 5 distinct characters, digits only, common words).
- Windows: UNC and device paths are refused for the runtime path, the core and the BaseGame folder.
- A runtime state write requested while the previous one finishes is stored; a failed rename leaves no temporary file.
- Docker: a `main/` folder replaced by a link is never followed for `server.cfg`, the RCON file, the console log or the RCON sweep.

## Codex reviews of the fixes (#121, #122)

- Held permission denials are flushed to the audit log when their minute ends, and the preflight path refusal uses the same brake.
- Passwords that only repeat a weak word are refused; operators cannot lower the audit event cap.
- The first administrator lives in two files: when the second write fails, both go back to the stored state.
- Every change of an account (create, update, second factor on and off, a used second-factor code, backup restore of the accounts) runs as one transaction, so overlapping requests cannot undo or roll back each other's changes. A second-factor disable that waited behind a password change is refused.
- Remote servers: a connection failure while `main/` is checked stays a connection failure; a file-system error there only empties the console view and keeps stdout and stderr.

## Behaviour changes

- New administrator passwords must not be trivial (see above).
- UNC paths (`\\server\share`) are refused on Windows for the core, the runtime path and the BaseGame folder.
- Requests to the local API with a foreign host name are refused unless it is listed in `COD4X_ALLOWED_HOSTS`.

## Version

- Version 4.18.34 in `package.json`, `package-lock.json`, `BUILD_INFO.json`, `build.ps1` and the UI; new `scripts/preflight-4.18.34.mjs`, `scripts/verify-4.18.34-version.mjs` and `scripts/verify-4.18.34-runtime.mjs`. The Block 24 quality gate stays part of the preflight.

## Still open

- A client join with players from other networks.
- NSIS install in a clean VM or sandbox, the AppImage on a real Linux desktop.
- Windows executables are not code-signed.
