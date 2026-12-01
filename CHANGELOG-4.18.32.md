# COD4X CONTROL 4.18.32 – testing and hardening (Block 24)

Base: 4.18.31. Block 24 (testing, hardening and optimisation), phases A to I; the native runs (phase J) are open. Functions unchanged.

## Workflow audit, Scorecard, SBOM and provenance (phase A, #86)

See `docs/SECURITY-ADVISORIES.md` (update 2026-11-30) and `docs/RELEASE.md`.

## Test coverage (phase B, #87)

`npm run coverage`, report `docs/COVERAGE.md`, CI job "Coverage" with a floor one point below `coverage/baseline.json`.

## Fuzzing (phase C, #88)

- Property-based fuzzing with fast-check 4.10.2 (dev dependency only): `test/support/fuzz.js`, targets in `test/fuzz-parsers.test.mjs`. Inputs start from each target's valid seeds and add line breaks, NUL, quotes, `;`, comment markers, `..`, lone surrogates, `__proto__`, random binary text and inputs above 64 KB. Every input has a time limit (1 s by default, 30 s for the full vault open with scrypt) to catch super-linear inputs, and a run fails if a built-in prototype (`Object`, `Array`, `String`, `Function`) gains or changes a property.
- Targets: `parseStatus` (core and b3hide), the RCON command allowlist, kick and say packets, server answers (`parsePacket`, getinfo, getstatus), the config engine round trip (parse → write → parse), managed config text, B3 plugin ini, xml, code and text gate, archive child paths, the B3 log run section and the credential vault (changed envelopes from a fixed fixture, seal/open round trip, changed salt with the real key derivation).
- The prototype guard restores what a check changed (added, deleted, changed value or flags) using only intrinsics captured at load, so a check that deletes `hasOwnProperty`, `push` or the array iterator cannot break the restore. `FUZZ_SEED`, `FUZZ_RUNS` and `FUZZ_TIME_LIMIT_MS` accept any integer (seed 0 included) and fall back only for unset or invalid values.
- Normal test run: 500 inputs per target (about 2.5 s). Long run once with `FUZZ_RUNS=20000` as a non-root user: 21 of 21 tests passed in 14 s.

### Fuzzing findings

None that needed a code change. One limit behaviour, checked by the test: the config writer quotes every value, so a file the parser accepts just under the 256 KiB limit, or a single unquoted command just under the 4096-byte command limit, can grow past the limit when written back; the writer then refuses with `CONFIG_PARSE_INVALID` (fail closed) instead of writing a cut or different file. No target threw an unexpected error, accepted a changed vault envelope, let a second command into an RCON packet, returned a path outside the root, took longer than the time limit or changed `Object.prototype`.

## Upgrade from old data (phase D, #89)

- `test/upgrade.test.mjs` starts today's backend on data roots written by six earlier releases: 4.18.3 (the oldest in the repository), 4.18.3 with instances only, 4.18.22, 4.18.25, 4.18.27 and 4.18.31 (the last release before the component-version migration in #84). Each root was filled through that release's own HTTP API by `scripts/make-upgrade-fixtures.mjs`: administrator, vault with an RCON password, two instances, a config profile, an adopted core and, from 4.18.27 on, a restore point. The roots are in `test/fixtures/upgrade/` (see its README).
- Each stand checks: login, instances with ports and home paths, core version labels, vault unlock, the RCON entry still bound to its instance and decrypting to the old password, profiles, restore points with a valid integrity check, runtime preflight and status, the core file unchanged, every seeded file still present, and that neither the first nor a second start removes or rewrites a saved file (only audit log, sessions and monitor samples change, and `alerts.json`, which the fixtures leave out, is created). No stand needed a data backup: the first start only appends to the audit log; old labels are migrated in memory.

### Upgrade findings

- Fixed: with data saved by 4.18.31, the runtime status still showed the old core label `21.4`/`21.5`, and the preflight's verified-core manifest also the old FPS Promod `3.00`/`3.02`. `loadRuntimeState` (core label) and the verified-core status (core and FPS Promod) now use the same normalization as instance labels (`21.3`, `custom`); the files are not rewritten.

## Load and leak test (phase E, #90)

- `scripts/load-4.18.32.mjs` (`node --expose-gc scripts/load-4.18.32.mjs --servers 25 --minutes 10`): the real monitoring (collector, history store, alert rules) polls N fake CoD4x servers over UDP, each with 64 players whose names change every poll. One poll stands for 15 minutes of monitoring time, so 10 minutes cover about nine days: the 24 h live window fills after 30 h (about 1.5 min), day files roll over, pruning runs, one server in turn stops answering for two polls (outage and recovery events, alerts) and every 50th poll an instance is replaced by a new one. A real backend answers `/api/auth/status`, `/api/monitor/overview` and `/api/instances` during the run. Measured every 30 s after a forced GC: heap, open handles, live-window size and ids, alert state; plus p50/p95 of a full poll and of the HTTP requests.
- Limits: heap slope after the window is full at most 10 MiB/h (measured 5.02 MiB/h = 41 bytes per server poll with the heap levelling off; earlier runs 4.67 and 4.45 MiB/h; limit = highest x 2), open handles flat (a probe socket open at sampling time may move the count by up to 2), live window within one sample per poll and instance for 24 h and only the ids of live instances plus those replaced within 30 h, at most 2000 events, alert state only for live instances plus one, p95 under 500 ms.
- Sensitivity: the 10-minute gate catches a leak of more than about 40 extra bytes per server poll. A smaller one would only show over hours; that is what the long native run (Phase J) is for.
- Result as a non-root user, Node 22, 25 servers x 64 players, 10 min: PASS. 860 polls (215 h monitoring time), 17 instances replaced, handles constant at 30, live window 2497 samples and 27 ids (limits 4074 and 29), poll p95 10.8 ms, HTTP p95 2.1 ms.
- `test/load-smoke.test.mjs` runs 5 servers for 30 s in the normal suite (probe timeout 200 ms, so a slow runner still fills the window) and checks handles, the window and id bounds, pruning and the alert state; `test/load-lib.test.mjs` covers the arithmetic.
- Memory by design: the live window keeps every poll of the last 24 h, about 240 bytes per sample (measured: 1.85 MiB for 8000 samples). With the real 15 s interval that is about 30 MiB for 25 servers and 125 MiB for 100 servers after a day; it does not grow beyond that.

### Load findings

- Fixed: the live window kept the samples of an instance that was deleted (or a remote server that was removed) until the backend restarted, because only a new sample trimmed an instance's list. The 6-hourly prune now drops lists whose newest sample is older than 24 h.
- Fixed: the alert rules kept their per-instance state (repeat brake, open alerts, B3 and player thresholds) for deleted instances for the life of the process. It is now dropped once an instance has been missing from 20 polls in a row. Not at once, so a single failed instance list does not reset the repeat brake and the B3 and player arming of every server.
- Test double: the fake CoD4x server recorded every received packet; the load test turns that off (`recordPackets: false`).

## Electron hardening (phase F, #91)

- Inventory: permission requests (only clipboard writes of the app page), `will-attach-webview`, new windows, navigation and the sender check of every IPC call were already in place (security audit 4.18.26). Phase F adds what was missing.
- IPC argument schemas: every channel of `electron-main.cjs` has a fixed schema in `lib/electron-navigation-policy.cjs` (`IPC_SCHEMAS`). `handle()` refuses a call with wrong types, extra or missing arguments, values over the length limit, inherited or symbol keys, or non-plain objects (`IPC_ARGS_REFUSED`) after the sender check and before the listener runs. A test keeps handlers, preload channels and schemas in step and forbids fire-and-forget channels.
- `release-verify` now also checks the packaged app: the remote page's policy (the `REMOTE_CSP` header of `lib/remote-gateway.mjs`, which is now a required app.asar entry), the desktop page's meta policy, no inline scripts or event handlers in either built page, and that the bundled Electron is a stable release within the three supported major versions (`LATEST_ELECTRON_MAJOR`, 45 on 2026-12-01; a prerelease or a newer major fails until the constant is raised). Character references in the meta policy and escapes in `REMOTE_CSP` are findings, since the check reads the raw text. Policies must keep `default-src` at `'self'`/`'none'`, `script-src` (and `script-src-elem`/`-attr` where set) limited to `'self'`/`'none'` (keywords compared case-insensitively, a repeated directive is a finding), `object-src 'none'`, `base-uri 'none'` and, for the header policy, `frame-ancestors 'none'`.

## Startup time and bundle size (phase G, #92)

- The desktop start bundle shrinks from 578 KB to 403 KB (−30 %, gzip 166 → 115 KB): the panels of the runtime, monitoring and Remote Linux pages load with their page (`React.lazy`, fallback with `role="status"`). The backend loads `ssh2` on the first remote call. Measured times: backend ready 234 → 203 ms, first render 50 → 44 ms (medians, noisy at this size). Details in `docs/PERFORMANCE-4.18.32.md`, raw data in `perf/`.
- `scripts/measure-startup.mjs` measures backend start, first render in Chromium and bundle sizes.
- `release-verify` enforces a size budget: start bundle and `app.asar` at most 10 % over `RELEASE_BUDGET`.
- `test/lazy-sections.test.mjs` builds the page, checks that the panels are own chunks the start file does not contain, and opens the runtime, monitoring and Remote Linux pages in Chromium from `file://` under the desktop CSP against a real backend (skipped without a Chromium). The browser harness (`test/support/ui-browser.mjs`, dev dependency `playwright-core` 1.63.0) is reused for accessibility in phase H.

## Accessibility (phase H, #93)

- `test/a11y.test.mjs` (dev dependency `axe-core` 4.14.1) runs axe (WCAG 2.0/2.1 A and AA) on the sign-in page and every page of the main menu in English and German, in the built page from `file://` against a real backend, and fails on any finding of impact serious or critical. It also checks that every enabled control of each page as it opens is in the Tab order, the sign-in focus order, a visible focus ring (at least 2 px), that an inline dialog takes the focus, closes on Escape and gives the focus back, that a wrong value marks its field (`aria-invalid`, error text as description, summary in a live region), and runs axe on the server-rendered markup of the phone web app's views with its stylesheet (sign-in and dashboard in English and German, remote actions in English; no keyboard checks there).
- New CI job "Accessibility" runs these checks and the lazy-section test in the runner's Chrome; there a missing browser is an error (`COD4X_REQUIRE_BROWSER=1`), locally the tests skip without one.

### Accessibility findings (starting point, same in English and German)

| Page | Finding (axe rule, impact) | Elements |
| --- | --- | --- |
| Sign-in | captions not tied to the fields (`label`, critical) | 2 |
| All 12 pages | sidebar captions and version line below 4.5:1 contrast (`color-contrast`, serious; 2.98:1 and 3.68:1) | 3 |
| Server Config | fields without a label (`label` 8, `select-name` 17, critical) | 25 |
| Mods, Security, Diagnostics, Runtime, Version Manager, Monitoring | selects and inputs without a label (`select-name`, `label`, critical) | 5, 7, 5, 2, 5, 1 |
| Audit | user form, role and level selects without a label (`label` 4, `select-name` 3, critical) | 7 |
| Tools | a filter button without text (`button-name`, critical); the Dvar list cannot be scrolled by keyboard (`scrollable-region-focusable`, serious) | 2 |

All fixed:

- `Field` ties its caption to the first control inside it (`for`/`id`) and its help text and error text to the control (`aria-describedby`); this covers about 70 fields at once. Controls outside a `Field` (user form, role select, audit level, map rotation, search boxes, remote gateway form, assistant input) got an `aria-label`.
- The empty Tools filter button was a real bug: a doubled comma in the Dvar catalogue left a hole in the list, which showed up as a nameless filter for an undefined subsystem. Fixed in the catalogue.
- Sidebar text colour raised to the muted text colour (5.86:1). The Dvar and RCON lists are focusable regions with a name; the map-rotation arrows and remove button name the map they act on.
- Focus ring: one rule `:focus-visible` with 2 px for every focusable element (before: 1 px, only buttons, inputs and selects, and switched off by the inline `outline: none` of the inputs).
- Inline dialogs (host key check, B3 kick) take the focus when they open, close on Escape and give the focus back (`lib/use-dialog-focus.mjs`); when the opener is gone (the key was pinned) the focus stays in the section the dialog was in.
- Error boxes have `role="alert"`; the Server Config summary sits in a polite live region and each wrong field (including the custom mod path) is marked at the field.

## Coverage gaps, version and quality gate (phase I)

- Coverage gaps closed in seven of the ten risk-0 files with the lowest branch coverage (`test/coverage-gaps-4.18.32.test.mjs`; branches before → after): `runtime-secret-redaction` 64 → 100 %, `launch-secrets-file` 76 → 95 %, `web-push` 82 → 97 %, `monitor-store` 82 → 94 %, `remote-session-pool` 83 → 92 %, `remote-sessions` 83 → 97 %, `b3-plugin-validate` 84 → 99 %. The tests found no defect. Still below 86 %: `pidfd-signal` (Windows and kernel branches), `credential-vault-storage` and `archive-install` (file-system failure paths); left for later.
- Totals 84.93 % lines, 87.99 % branches, 77.73 % functions (before the block: 84.77 / 86.94 / 77.27); the CI floor moved up to the new baseline minus one point. Report: `docs/COVERAGE.md`.
- `scripts/verify-4.18.32-quality-gate.mjs` (part of `npm run preflight`) checks that every check of the block stays wired: zizmor, Scorecard, coverage and accessibility jobs, SBOM, provenance, CSP, Electron support window and size budget, the fuzz, upgrade, load, accessibility and coverage-gap tests and the pinned dev dependencies. `test/quality-gate-4.18.32.test.mjs` runs it against a copy with one point removed (each case fails). A CI check only counts when its line is not commented out and the job is not switched off (any `continue-on-error`, a job-level `if:` or a condition naming `false`, also as an expression).
- Dependencies: `cross-spawn` 7.1.2 via `overrides` (GHSA-ghv9-86vm-4v8m, command injection on Windows with batch files; dev dependency of electron-builder; Dependabot alert #91).
- Version 4.18.32 in `package.json`, lock file, `BUILD_INFO.json`, `build.ps1`, UI, README and `cod4x-control-features.md`; `npm run preflight` runs `scripts/preflight-4.18.32.mjs`.

### Runs

Cloud container, Linux, Node 22, non-root user, `umask 022`, from `git archive`:
- `npm run preflight` (preflight-4.18.32): PASS. SKIP without a release build (installer gate), Python 2.7/eBc-B3, a Docker daemon, a real core.
- Full suite `node --test "test/*.test.mjs"`: 1206 tests, 1192 PASS / 0 FAIL / 14 SKIP.
- `npm run coverage` and `npm run coverage:check`: PASS.

## Follow-up: the last three coverage gaps

- `test/coverage-gaps-rest.test.mjs` covers the failure paths of the three files that stayed below 86 % branch coverage (31 cases, no defect found; product code unchanged). Branches before → after: `pidfd-signal` 78 → 98 % (a scripted helper process: gone, unsupported, ended, timeout, sent/gone/error answers, single use), `credential-vault-storage` 79 → 87 % (unsafe root, invalid file, lock during an operation, stale and empty operation locks, injected write and rename failures that must fail closed), `archive-install` 86 → 93 % (plain file, file/directory clashes, FIFO in the target, malformed restore points).
- Totals 85.01 % lines, 88.49 % branches, 77.84 % functions; `coverage/baseline.json` and `docs/COVERAGE.md` regenerated.
- Runs (cloud container, Linux, Node 22, non-root, umask 022): `npm run preflight` PASS; full suite 1237 tests, 1223 PASS / 0 FAIL / 14 SKIP; `npm run coverage`, `coverage:report` and `coverage:check` PASS.

## Native runs on real hardware (phase J)

- Windows (#96): tests no longer assume `sh` (skipped when missing), temp folders are removed with retries (EBUSY), the B3 timing tests wait on events instead of fixed delays. Product fix: the credential vault retries its atomic rename on Windows when a scanner briefly holds the file (`renameWithRetry`, EPERM/EACCES/EBUSY, 8 attempts).
- Linux core 21.2 (WSL): the core writes its console, including `execing <file>`, to stderr, not stdout. The local and the remote start only searched stdout, so the RCON password and master token transfer was reported UNKNOWN instead of PROVISIONED and every start waited the full 15 s launch-file timeout. Both now search stdout and stderr; new tests with a fake core that prints on stderr (local fixture and the native remote fake core).
- `scripts/verify-4.18.28-e2e-native.mjs`: start, restart and B3 start use a 60 s request timeout (a real start took about 12 s, the default was 10 s), and a failed run stops every instance and kills a leftover core pid, so no orphan core stays behind.
- `scripts/verify-4.18.23-remote-linux-native.mjs`: the check made its directories with `makeDirectoriesCommand`, which since the remote hardening only takes plain lower-case names and never adopts an existing directory, so it stopped with REMOTE_ARGUMENT_INVALID right after the login. It now makes them with its own `mkdir -p` (like the Docker check) and names a leftover directory only when it made one.
- Monotonic clock for deadlines (product fix): in WSL2 the wall clock stepped by seconds under load (a backup made 1.1 s later carried a time 5 s earlier; a 3 s start confirmation window ended after 0.8 s; the real core logged a 4288912 ms "hitch"). Start confirmation, launch-file wait, stop/kill waits, B3 stop wait, the RCON online cache and RCON/monitor latencies now use `lib/monotonic-clock.mjs` (`performance.now()`); shown and stored timestamps stay wall time. `test/monotonic-clock.test.mjs` keeps `Date.now()` out of that code.
- Flaky under the full suite in WSL, now stable: the Docker flap test (the fake flaps on every other inspect instead of a timer racing the settle window), the remote fixture's start confirmation window (10 s instead of 3 s; it only bounds a failing start), the test helpers' `until()` (monotonic), the remote backup order test (expected order from the backup IDs, which follow the wall clock), `restore-points-http` (a free UDP port instead of a fixed 28960), the fuzz time limit (CPU time of the process instead of wall time, so waiting for a CPU is not a slow input).
- Second native round (main c275d7a): WSL preflight PASS, suite 1243 tests with one wall-clock flake in run 1 and 0 FAIL in run 2, native multi-server 19/19 PASS; native E2E passed Install, Detect, Create, Start and Map; Windows suite 2 × 999 PASS / 0 FAIL / 221 SKIP. Follow-up fixes:
  - Product: the Windows retry for a busy rename (EPERM/EACCES/EBUSY) moved to `lib/atomic-rename.mjs` and now covers every write-to-temporary-then-rename in `lib/` (the Windows preflight failed on the B3 plugin code write in the restore guard). `test/atomic-rename.test.mjs` keeps plain `fs.rename(temporary, …)` out of `lib/`.
  - Native E2E: the real core prints `map     :` with spaces before the colon; the status check now accepts that.
  - Native remote Linux and Docker checks: their directories are made under `umask 077`; `mkdir -p -m 0700` only set the last level, and a login umask of 0002 left the run root group-writable (REMOTE_ROOT_UNSAFE, correctly refused by CONTROL).
  - Every wait loop in tests and native scripts uses the monotonic clock (the WSL2 wall clock ended a 3 s wait after 1 s).
  - `test/upgrade-real-data.test.mjs` (skipped unless `COD4X_UPGRADE_DATA` names a copy of a real data folder): today's backend starts on a second copy (the absolute data root saved in instance records is moved to the test root, and every registry must load), recognises the existing users, removes and rewrites no file and changes nothing on a second start; with locally typed credentials it also lists instances and the vault. `docs/WSL-NATIVE-CHECKLIST.md` is now "Stand 4.18.32" with upgrade (3h), load (3i), start time (3j) and the Phase J lessons (3k).
- Third native round (main ffe872c): native E2E in WSL PASS for the first time end to end (Install, Detect, Create, Start, Map, RCON status, master list state, B3 state, three cores on consecutive ports, Stop + Restart, crash detection, backend restart); load gate 25 servers × 64 players × 30 min PASS on Windows (heap −0.6 MiB/h, poll p95 17.6 ms) and in WSL (heap +2.8 MiB/h, poll p95 17.7 ms); backend start to `/api/auth/status` 200 on Windows median 405 ms over 5 runs; `test/upgrade-real-data.test.mjs` on a copy of the installed 4.18.31 data folder PASS (75 files kept, none rewritten, the copy itself unchanged); Windows preflight PASS on the second run. Follow-up fixes:
  - Product (remote Linux): the core writes nothing to stdout, so its stdout log stays empty, and ssh2 refuses a read into an empty buffer ("offset is out of bounds"), so every remote log request failed with REMOTE_LOGS_FAILED (EINVAL). A read of zero bytes over SFTP now returns nothing without asking the host, and `readOutput` skips the read of an empty file. The loopback SFTP emulation in the tests now applies ssh2's argument checks, and a new test reads an empty stdout over it (it failed with EINVAL before the fix).
  - `scripts/verify-4.18.23-remote-linux-native.mjs`: the log check also counts stderr.
  - Tests that start the backend remove their temp folder with retries (Windows EBUSY in `audit-http` during the preflight), like `security-backend` already did.
  - Runs (cloud container, Linux, Node 22, non-root, umask 022, from `git archive`): the new empty-stdout test failed with EINVAL before the fix and passes after it; `npm run preflight` PASS; full suite 1248 tests, 1233 PASS / 0 FAIL / 15 SKIP.
- Dependency: `tar` 7.5.24 → 8.0.4. GHSA-25mm-r35j-6hgm (high, published during phase J) affects tar >=7.5.22 <8.0.0 and made the production `npm audit` gate of the preflight fail. Only `tar.x({ sync: true })` without `file` and a directly built `UnpackSync` hang; CONTROL uses only the asynchronous file API (`tar.t`/`tar.x` with `file` in `lib/archive-install.mjs`), so it was not exposed, but the gate checks versions. tar 8 needs Node 22 (CONTROL requires 22.12), still loads with `require('tar')`, keeps `onReadEntry` as an alias of `onEntry`, and in strict mode stops at the first bad entry. The build tools (`app-builder-lib`, `node-gyp`) keep their own tar 7 as dev dependencies. Runs (cloud, non-root, umask 022): archive, fuzz, coverage-gap and plugin tests 62/62 PASS; `npm run preflight` PASS; full suite 1248 tests, 1233 PASS / 0 FAIL / 15 SKIP; `npm audit --omit=dev` 0 vulnerabilities.
- Desktop run on Windows 11 (portable 4.18.32 from e5f170f, fresh data folder via `--user-data-dir`; Windows there starts everything elevated, so the app ran with administrator rights): first setup, login, update check with both GitHub release links opening in the system browser, core adoption of a copied `cod4x18_dedrun.exe` (VERIFIED, operator-adopted), instance create and start (RUNNING) all worked. Follow-up fixes:
  - Product (Windows): the Windows core writes its console only to its own window and `qconsole.log`, not to stdout or stderr, so CONTROL never saw `execing launch-<id>.cfg` and reported the RCON and master token transfer as UNKNOWN ("RCON not active in this run") although the core had read the file. The local start now also looks for that line in what the run appended to the instance's `qconsole.log` (from the file size at launch, up to 4 MiB, independent of the 64 KiB tail the console view shows; launch file names are random UUIDs, so an older run's line never matches). New test with a fake core that logs `execing` only to `qconsole.log` (failed before the fix).
  - Test fixtures that start a backend or a fake core remove their temp folders with retries (Windows EBUSY left `%TEMP%\cod4x-rcon-*` behind, which the desktop core search then listed), and the RCON fixture never hands out the same free UDP port twice (CI coverage run: INSTANCE_PORT_CONFLICT).
  - Config editor: after a restart the activation line kept showing "STOPPED – changed since last start" until the file was loaded again; it now refreshes the activation (only that, so unsaved edits stay) whenever the run or its status changes, and asks again every 3 s (at most 10 times) while an active run is still UNKNOWN, and once more after an editor action that skipped a refresh, because the start records its activation a few seconds after the process runs. The qconsole.log check runs alongside the Windows process inspection, so a slow or failing tasklist/CIM query no longer skips it.
