# COD4X CONTROL 4.21.0 – Demo Radar

Base: 4.20.0 (tag `v4.20.0`, commit 0a191eb). 4.21.0 contains everything merged after that tag (#159, #160 not included).

## New
- **Demo Radar (#159):** new menu item under Players & admin. It plays CoD demo files (`.dm_1`) as a 2D replay in the browser. The viewer is the AGPL-3.0 project sunspinx/cod-demo-radar (commit 9381b1e), vendored in `demo-radar/` with a `NOTICE.md` listing the changes, built with its own Vite config into `dist/demo-radar` and shown in an iframe with its own Content-Security-Policy without network access. The desktop CSP allows `frame-src 'self'`.

## Notes
- The `?demo=<url>` test loader of the original was removed (CodeQL).
- Map images (game files) and FontAwesome icons are not included; a density background is the fallback.
- The Linux app.asar size budget was raised to 16.3 MB (+354 KB).
- Two harmless CodeQL notes in the vendored code (`parser.js`) may stay open.
- The Demo Radar PR was merged without a Codex review (limit exhausted).
- Not tested natively: Demo Radar in the packaged app with a real `.dm_1` demo.

## Checks
- Preflight `scripts/preflight-4.21.0.mjs` (version check `verify-4.21.0-version.mjs`, runtime check `verify-4.21.0-runtime.mjs`).
