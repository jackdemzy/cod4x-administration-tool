# COD4X CONTROL 4.23.0 – Operations features

Base: 4.21.1 (tag `v4.21.1`, commit 651b0ec). 4.22.0 (PR #172) was tagged but never published; 4.23.0 contains everything merged after 4.21.1 (#170 to #177).

## New
- **Schedules per server (#176):** restart (optional warning N minutes ahead), backup (restore point), rotating chat announcements, map change or map_rotate. Daily at a time on chosen weekdays, or every N minutes. Missed runs are not caught up; jobs on a stopped server are skipped and logged; local instances only.
- **Rights per server (#175):** a user can be limited to some servers (`instances` list; missing = all, empty = none). Admins ignore it. Audit log, alert settings and push alerts are not filtered per server yet.
- **Player history and ban list (#177):** native, without B3 or IW4MAdmin. Polls running local instances every 5 s, records players, kicks actively banned players. Bans only work while CONTROL and the instance run. New menu item "Players & bans".
- **FastDL (#174):** `sv_wwwDownload`, `sv_wwwBaseURL`, `sv_wwwDlDisconnected`, `sv_allowDownload` in the config editor (Network). CONTROL does not host files.
- **Game log cap (#173):** logs in the mod folder (`fs_game`) are capped while the server runs.
- **Prometheus (#173):** `GET /api/metrics`, off unless `COD4X_METRICS_TOKEN` (32+ characters) is set, Bearer token.
- **Demo Radar (#171, from the unpublished 4.22.0):** React page of the app, CoD4 minimaps read from your own installations, own map image picker.
- **Dependencies (#170):** SignPath action 3.3, ssh2 2, fast-check 5, minor group.

## Notes
- Known fault: unlocking the vault or saving a credential can fail with "Vault busy" while a server runs. Fixed in 4.23.1, which replaces 4.23.0.
- Not tested natively: player history and bans with a real player, rights per server in the UI, Prometheus scrape, Demo Radar with a real `.dm_1` and map images. Schedules were confirmed on the PC.
- Some of these PRs had no Codex review (limit exhausted).
- Unsigned executables.

## Checks
- Preflight `scripts/preflight-4.23.0.mjs` (version check `verify-4.23.0-version.mjs`, runtime check `verify-4.23.0-runtime.mjs`).
