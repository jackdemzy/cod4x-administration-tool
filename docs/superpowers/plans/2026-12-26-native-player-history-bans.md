# Native player history and ban list Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Built-in player history and cross-instance ban list with CONTROL-side kick enforcement, no B3/IW4MAdmin needed.

**Architecture:** JSON store (`lib/player-store.mjs`) + poll loop (`lib/player-tracker.mjs`) over the existing `InstanceRconService.online/kick` + thin service with masking/validation (`lib/player-service.mjs`) + routes in `installer-server.mjs` + React page `lib/players-workspace.jsx`.

**Tech Stack:** Node 22 ESM, `node:test`, React 19 (esbuild render tests), no new dependency.

**Spec:** `docs/superpowers/specs/2026-12-26-native-player-history-bans-design.md`

## Global Constraints

- English default, German selectable (`de` prop, `pick`); backend codes/logs English only.
- Permissions: read `diagnostics.read`, change `server.manage`; full steamid/IP only with `config.manage` (else `maskGuid`/`maskIp` from `lib/b3-admin.mjs`).
- Audit entries carry ids and counts only, never name, IP, steamid or reason (as `rcon.kick`).
- Caps: players 50 000, names and IPs per player 20, bans 5 000, reason max 126 chars (`validKickReason` limit).
- Enforcement only while CONTROL runs and the instance is RUNNING: say so in UI and result.
- Local instances only. Bots and playerid "0" are never recorded.
- Tests run as non-root with `umask 022`; full suite and `npm run preflight` once at the end (savings variant).

## Review Focus

- Name with `^7` colour codes / unicode: stored cleaned (`cleanName`), stable key unaffected.
- Same steamid on two instances: one player, both instances listed.
- Ban with `durationMinutes` expiring between polls: not enforced after expiry, shown as expired.
- Player online on two instances at once: kicked on both.
- Corrupt, empty or oversized `players.json`: starts empty, original kept as `players.json.corrupt`, never crashes the server.
- IP ban: matches the address without port.

---

### Task 1: Player store

**Files:** Create `lib/player-store.mjs`, `test/player-store.test.mjs`

**Interfaces:**
- Produces: `class PlayerStore { constructor({ file, now = Date.now }); async load(); recordSighting({ key, name, address, instanceId }); find({ search, offset, limit }) -> { total, players }; get(key); addBan({ key, address, reason, durationMinutes, actor }) -> ban; revokeBan(id, actor); listBans({ offset, limit }); activeBanFor({ key, address }) -> ban|null; async flush() }`; `LIMITS`.
- Ban: `{ id (uuid), key|null, address|null, name, reason, actor, createdAt, expiresAt|null, revokedAt|null }`.

- [ ] **Step 1:** Tests (names): `sighting merges names, ips, instances and counts sessions`; `session counts once per connect, not per poll` (second sighting with same `connectToken`-less rule: counts a new session only when `lastSeen` older than 60 s); `caps names/ips/players`; `ban lookup by key and by ip without port`; `expired and revoked bans are not active`; `corrupt file starts empty and keeps .corrupt copy`; `flush writes atomically and reloads equal`.
- [ ] **Step 2:** Run `node --test test/player-store.test.mjs` → FAIL.
- [ ] **Step 3:** Implement. Read via `readRegular(file,{maxBytes:32*1024*1024})`; write temp file then `renameWithRetry` (`lib/atomic-rename.mjs`), file mode 0600; debounce-free (`flush` called by tracker once per poll when dirty).
- [ ] **Step 4:** Test passes. Commit `feat: player store`.

### Task 2: Tracker (poll + enforcement)

**Files:** Create `lib/player-tracker.mjs`, `test/player-tracker.test.mjs`

**Interfaces:**
- Consumes: `PlayerStore`; `rcon.online(id,{full:true})` → `{players:[{slot,name,playerid,address,bot,ping}]}`; `rcon.kick(id,{slot,playerid,name,reason},actor)`; `listInstances() -> [{id}]`; `isRunning(id) -> Promise<boolean>`; `audit(level,event,details)`.
- Produces: `class PlayerTracker { constructor({ store, rcon, listInstances, isRunning, audit, intervalMs = 5000 }); start(); stop(); async pollOnce(); async enforceNow(banKey) }`.
- Key rule: `playerKey(player)` = `player.steamid` if non-empty/non-"0" else `player.playerid` if not "0", else null. NOTE `rcon.online` drops steamid; extend it in Task 3.

- [ ] **Step 1:** Tests: `records humans, skips bots and playerid 0`; `kicks an actively banned player with the ban reason and audits players.ban_enforced (ids only)`; `skips CNCT/ZMBI rows`; `one failing instance does not stop others`; `stopped instances are not polled`; `no overlapping polls (pollOnce while running returns same promise)`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement; `start()` uses `setInterval(...).unref()`. **Step 4:** pass. **Step 5:** Commit.

### Task 3: Service, rcon steamid, routes

**Files:** Create `lib/player-service.mjs`, `test/player-service.test.mjs`; Modify `lib/instance-rcon-service.mjs` (`online`: add `steamid` only when `full`), `installer-server.mjs`.

**Interfaces:**
- Produces: `class PlayerService { constructor({ store, tracker, maskKey, maskAddress }); list(query, full); get(key, full); bans(query, full); async ban({ key, address, reason, durationMinutes }, actor); async revoke(id, actor) }`; errors `PLAYER_INVALID`, `PLAYER_NOT_FOUND`, `BAN_NOT_FOUND`, `BAN_TARGET_REQUIRED`.
- Routes: `GET /api/players?search&offset`, `GET /api/players/:key`, `GET /api/bans`, `POST /api/bans`, `POST /api/bans/:id/revoke`; permissions per Global Constraints; audit events `players.ban`, `players.unban`.
- Wiring: store file `dataPath("data","players.json")`; tracker started after `rconService`, `listInstances: () => instanceStore.list()`, `isRunning` via `instanceManager.runtime(id)` status RUNNING; response of ban includes `{ enforcement: "while-control-runs" }`.

- [ ] **Step 1:** Service tests: `masks key and address without config.manage`; `ban requires key or address`; `durationMinutes validated 1..525600 or null`; `reason capped 126 and control chars rejected`; `ban of online player triggers enforceNow`; `revoke twice -> BAN_NOT_FOUND`.
- [ ] **Step 2–4:** FAIL → implement → pass; add a source test (`test/player-routes-source.test.mjs`) asserting each route string exists with the right `requirePermission`.
- [ ] **Step 5:** Commit.

### Task 4: UI page

**Files:** Create `lib/players-workspace.jsx`, `test/players-workspace.test.mjs`; Modify `cod4x-control-improved.jsx` (lazy import, `TABS` add `["players","☰"]` after `iw4madmin`, render), `lib/overview-guide.mjs` (`MENU_LABELS.players`, `MENU_GUIDE` line).

**Interfaces:** `export function PlayersWorkspace({ de, request, initialPlayers = null, initialBans = null })`.

- [ ] **Step 1:** Render tests (pattern of `test/b3-workspace.test.mjs`): `shows search, player table, ban list and the CONTROL-must-run notice (EN and DE)`; `ban form needs reason and shows duration options`; `menu guide and labels include players`.
- [ ] **Step 2–4:** FAIL → implement (tabs Players/Bans, search, detail row with names/IPs/instances, ban + revoke buttons using `request`) → pass.
- [ ] **Step 5:** Commit.

### Task 5: Finish

- [ ] Add `CHANGELOG` note under a new `CHANGELOG-4.23.0.md`? **No version bump** (release is a separate step); put a short entry in the PR body only.
- [ ] Full suite as non-root `umask 022`, `npm run preflight`, self-review diff, push, draft PR, Codex once.
