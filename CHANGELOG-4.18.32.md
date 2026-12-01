# COD4X CONTROL 4.18.32 – testing and hardening (Block 24)

Base: 4.18.31. Work in progress; each phase of Block 24 adds its part here.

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

## Upgrade from old data (phase D)

- `test/upgrade.test.mjs` starts today's backend on data roots written by six earlier releases: 4.18.3 (the oldest in the repository), 4.18.3 with instances only, 4.18.22, 4.18.25, 4.18.27 and 4.18.31 (the last release before the component-version migration in #84). Each root was filled through that release's own HTTP API by `scripts/make-upgrade-fixtures.mjs`: administrator, vault with an RCON password, two instances, a config profile, an adopted core and, from 4.18.27 on, a restore point. The roots are in `test/fixtures/upgrade/` (see its README).
- Each stand checks: login, instances with ports and home paths, core version labels, vault unlock, the RCON entry still bound to its instance and decrypting to the old password, profiles, restore points with a valid integrity check, runtime preflight and status, the core file unchanged, every seeded file still present, and that neither the first nor a second start removes or rewrites a saved file (only audit log, sessions and monitor samples change, and `alerts.json`, which the fixtures leave out, is created). No stand needed a data backup: the first start only appends to the audit log; old labels are migrated in memory.

### Upgrade findings

- Fixed: with data saved by 4.18.31, the runtime status still showed the old core label `21.4`/`21.5`, and the preflight's verified-core manifest also the old FPS Promod `3.00`/`3.02`. `loadRuntimeState` (core label) and the verified-core status (core and FPS Promod) now use the same normalization as instance labels (`21.3`, `custom`); the files are not rewritten.
