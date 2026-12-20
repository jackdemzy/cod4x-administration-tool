# COD4X CONTROL 4.21.1 – Demo Radar fix

Base: 4.21.0 (tag `v4.21.0`, commit 3e5c1cd). 4.21.1 contains everything merged after that tag (#160, #162).

## Fixes
- **Demo Radar page stayed empty in 4.21.0:** vue-i18n 9 evaluates message text as code (`Function`), which the page's Content-Security-Policy refuses (EvalError at start). vue-i18n 11 (#160) needs no eval and the page starts.
- **Regression test:** a test builds the viewer and fails if the bundle contains `eval` or `Function(`.
- **Viewer cleanup (#162):** unused `fieldIndex` and `parseOptions` import removed (CodeQL notes).

## Notes
- 4.21.0 should not be published; 4.21.1 replaces it.
- Not tested natively: a real `.dm_1` demo in the packaged app.

## Checks
- Preflight `scripts/preflight-4.21.1.mjs` (version check `verify-4.21.1-version.mjs`, runtime check `verify-4.21.1-runtime.mjs`).
