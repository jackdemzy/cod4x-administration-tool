# COD4X CONTROL 4.18.32 – testing and hardening (Block 24)

Base: 4.18.31. Work in progress; each phase of Block 24 adds its part here.

## Workflow audit, Scorecard, SBOM and provenance (phase A, #86)

See `docs/SECURITY-ADVISORIES.md` (update 2026-11-30) and `docs/RELEASE.md`.

## Test coverage (phase B, #87)

`npm run coverage`, report `docs/COVERAGE.md`, CI job "Coverage" with a floor one point below `coverage/baseline.json`.

## Fuzzing (phase C)

- Property-based fuzzing with fast-check 4.10.2 (dev dependency only): `test/support/fuzz.js`, targets in `test/fuzz-parsers.test.mjs`. Inputs start from each target's valid seeds and add line breaks, NUL, quotes, `;`, comment markers, `..`, lone surrogates, `__proto__`, random binary text and inputs above 64 KB. Every input has a time limit (1 s by default, 30 s for the full vault open with scrypt) to catch super-linear inputs, and a run fails if a built-in prototype (`Object`, `Array`, `String`, `Function`) gains or changes a property.
- Targets: `parseStatus` (core and b3hide), the RCON command allowlist, kick and say packets, server answers (`parsePacket`, getinfo, getstatus), the config engine round trip (parse → write → parse), managed config text, B3 plugin ini, xml, code and text gate, archive child paths, the B3 log run section and the credential vault (changed envelopes from a fixed fixture, seal/open round trip, changed salt with the real key derivation).
- Normal test run: 500 inputs per target (about 2.5 s). Long run once with `FUZZ_RUNS=20000` as a non-root user: 20 of 20 tests passed in 13 s.

### Fuzzing findings

None that needed a code change. One limit behaviour, checked by the test: the config writer quotes every value, so a file the parser accepts just under the 256 KiB limit, or a single unquoted command just under the 4096-byte command limit, can grow past the limit when written back; the writer then refuses with `CONFIG_PARSE_INVALID` (fail closed) instead of writing a cut or different file. No target threw an unexpected error, accepted a changed vault envelope, let a second command into an RCON packet, returned a path outside the root, took longer than the time limit or changed `Object.prototype`.
