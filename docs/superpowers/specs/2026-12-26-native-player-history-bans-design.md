# Native player history and ban list (no B3) — design

Date: 2026-12-26 · Requested by Rafiki (optimisation list, item 4) · Savings variant · Status: proposed

## Why

CONTROL can show who is online and kick them (RCON `status`), but a player is forgotten the moment the slot frees.
History and bans today need B3 (Python 2.7, legacy) or IW4MAdmin (.NET, separate database, one server each).
Goal: a built-in player history and ban list that works with no companion tool, across all local instances.

## Goals

- Remember every player seen on a local instance: steamid/playerid, names, IPs, first/last seen, session count, instances.
- Ban list: player (or IP), reason, who, when, optional expiry, scope = all instances; revoke.
- A banned player who is online or reconnects is kicked by CONTROL (verified kick, existing path) within one poll interval.
- Search and paging in a new UI sub-page. Permissions: read = `diagnostics.read`, change = `server.manage`; full IDs/IPs only for `config.manage` (as `rcon/online`).
- B3 and IW4MAdmin keep working unchanged; this is a separate, optional store.

## Non-goals

- No import from B3/IW4MAdmin databases, no chat log, no stats, no core-side ban list sync (`banUser`): keeps CONTROL independent of core command syntax.
- Remote Linux instances: not in this step (local instances only).
- Not a join-time block: enforcement is a kick after connect (poll, default 5 s). Stated in the UI.

## Design

- `lib/player-store.mjs`: JSON file `<userData>/players.json`, atomic write (temp + `renameWithRetry`), size caps
  (players 50 000, names/IPs per player 20, bans 5 000), plain-file read via `safe-file.mjs`. Pure functions: `recordSighting`, `findPlayers`, `addBan`, `revokeBan`, `activeBanFor`.
  shortcut: JSON file is O(n) per write; move to SQLite only if players exceed the cap in practice.
- Identity = steamid when present, else playerid/guid when not "0"; bots and unauthenticated ("0") are not recorded.
- `lib/player-tracker.mjs`: every poll (5 s, running instances only) takes `rconService.online(id, {full:true})`, records sightings,
  and for each player with an active ban calls `rconService.kick` with the ban reason. Failures never throw out of the timer; audit `players.ban_enforced`.
- Routes (`installer-server.mjs`): `GET /api/players` (search, paging), `GET /api/players/:key`, `GET /api/bans`,
  `POST /api/bans` (key or IP, reason, durationMinutes|null; kicks now if online), `POST /api/bans/:id/revoke`. All audited.
- UI: sub-page "Players & bans" under the existing "Players & admin" menu group: search, player detail, ban list, ban/revoke buttons (English default, German selectable).

## Approaches considered

1. **Native JSON store + CONTROL-side kick enforcement (chosen).** No new dependency, works on any core version, small. Trade-off: kick after connect.
2. Native store + core `banUser`/`tempBanUser` sync. Blocks at join, but depends on core command syntax/persistence per core version and needs expiry sync; rejected for now.
3. Read-through to IW4MAdmin/B3 databases. No new store, but requires those tools running; defeats "without B3".

## Test plan

Unit: store (sighting merge, caps, expiry, revoke, corrupt/oversized file), tracker (enforce, skip bots, error isolation, interval),
routes (permissions, masking, validation), source test for the UI wiring. Suite as non-root, `umask 022`, preflight at the end.
