# Schedules per server instance (design)

Date: 2026-12-26 · Requested by Rafiki (optimisation list, item 3)

## Intent
Operators of a CoD4x server want routine work to happen without them: a nightly restart, a backup, rotating chat announcements, a map change at a set time. Today all of this is manual.

## Goals
- Per instance, a list of jobs. Four job types: `restart`, `backup`, `announce`, `map`.
- Two trigger kinds: `daily` (time of day plus weekdays) and `interval` (every N minutes, 5 to 1440).
- `restart` can warn players first (`say` N minutes ahead, 0 to 10).
- `announce` takes a list of lines and says the next one on each run (rotation).
- `map` runs `map <name>` or `map_rotate` over RCON.
- A job list page per instance (enable, edit, run now, last result), English default, German selectable.

## Non-goals / anti-goals
- No catch-up of runs missed while the app was off (shortcut, documented on the page).
- No cron syntax, no per-job timezones (server local time).
- No remote (SSH/Docker) instances in this change; local instances only.
- A schedule never starts a stopped server: jobs on a stopped instance are skipped and logged (`restart` restarts running servers only).

## Constraints
- Reuse `ServerInstanceManager` (`launch`, `stop`, `createRestorePoint`), `InstanceRconService` (`say`, `execute`), the audit log and the permission model. No new dependency.
- Editing jobs needs `server.manage`; a `backup` job additionally needs `config.manage`.
- Every run goes to the audit log with actor `schedule`.

## Approaches
1. **In-process ticker over one JSON file (chosen).** A 30 s timer in the backend reads `config/schedules.json` and runs due jobs through the existing services. Smallest change, same on Windows and Linux.
2. OS schedulers (Task Scheduler, cron/systemd). Survive app exit, but two code paths per OS, hard to test, elevation on Windows.
3. A cron npm library. A dependency for about 60 lines of logic.

## Design
- `lib/schedule-engine.mjs`: pure `validateJob`, `isDue`, `nextAnnounceLine`. Unit-tested.
- `lib/schedule-service.mjs`: storage (max 20 jobs per instance), `tick(now)`, `runNow`, injected actions `{ running, say, execute, restart, backup, audit }`. One job at a time per instance; `lastRunAt` and `lastResult` kept in the file.
- Routes: `GET/PUT /api/instances/:id/schedules`, `POST /api/instances/:id/schedules/:jobId/run`.
- UI: `lib/instance-schedules.jsx`, in the instance page next to the other server tools.

## Left to the builder
Wording (EN/DE), layout details, weekday labels.
