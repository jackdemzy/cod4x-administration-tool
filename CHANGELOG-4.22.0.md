# COD4X CONTROL 4.22.0 – Demo Radar rebuilt

Base: 4.21.1 (tag `v4.21.1`, commit 651b0ec). 4.22.0 contains everything merged after that tag (#170, #171).

## Changes
- **Demo Radar as a React page (#171):** the Vue/Tailwind bundle in an iframe is gone. The page is part of the app, English and German, and the desktop CSP no longer allows frames.
- **Map images:** CoD4 minimaps are read from your own CoD4 installations (runtime base game, instance base games, default Steam folders; `main` and `usermaps` .iwd) through `GET /api/demo-radar/minimap`. Without minimap corners in the demo no image is shown. A map image can also be picked by hand.
- **Keyboard:** shortcuts only apply inside the radar and leave Space/Enter to focused buttons.
- **Removed dependencies:** Vue, vue-i18n, @vitejs/plugin-vue, Tailwind, autoprefixer, postcss. This makes the Tailwind 4 Dependabot PR #168 unnecessary.
- **Dependabot bundle (#170):** SignPath action 3.3, ssh2 2.0, fast-check 5, minor group.

## Notes
- Not tested natively: a real `.dm_1` demo with CoD4 map images in the packaged app.
- #170 and #171 were merged without a Codex review (limit exhausted); self-review instead.
- Unsigned executables.

## Checks
- Preflight `scripts/preflight-4.22.0.mjs` (version check `verify-4.22.0-version.mjs`, runtime check `verify-4.22.0-runtime.mjs`).
