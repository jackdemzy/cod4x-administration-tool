# Startup time and bundle size – 4.18.32 (Block 24 phase G)

Measured with `npm run build && node scripts/measure-startup.mjs --runs 9 --out perf/<name>.json`
on Linux x64, 4 CPUs, Node 22, headless Chromium 1.63 build. `perf/before.json` is main at the start
of phase G (c30554e), `perf/after.json` this change. Medians of 9 runs.

| | before | after | change |
| --- | ---: | ---: | ---: |
| Desktop start bundle (`assets/index-*.js`) | 577,823 B (166,297 B gzip) | 403,153 B (114,736 B gzip) | −30 % |
| Desktop page, all files | 585,565 B | 592,239 B | +1 % (15 chunks) |
| Remote page, all files | 251,352 B | 251,352 B | unchanged |
| Backend: spawn until `/api/auth/status` 200 | 234 ms | 201 ms | −14 % |
| Page: navigation until first render | 50 ms | 44 ms | −12 % |

How to read it:

- The bundle numbers are exact. The two times are small and noisy (backend runs 189–264 ms, page
  37–56 ms); the direction holds over repeated runs, the size of the gain is approximate.
- Backend: `ssh2` is imported on the first remote call instead of at start (about 28 ms of about
  255 ms module loading). Every security check at start is unchanged and still runs before the
  backend listens.
- Page: the panels of the runtime, monitoring and Remote Linux pages (B3 runtime, database and
  administration, plugins, restore points, RCON console, master status, credentials, config editor,
  online players, monitoring dashboard, remote access, Remote Linux hosts) are separate chunks
  that load when their page opens. A page shows "Loading section …" (`role="status"`) until then;
  on this machine that is not visible.
- The first window of the desktop app (Electron `ready-to-show`) could not be measured in the
  container (no display); the native run (phase J) records it on Windows.

Budget: `release-verify` fails a release whose start bundle or `app.asar` is more than 10 % over
`RELEASE_BUDGET` in `scripts/release-lib.mjs` (start bundle 403,153 B; `app.asar` per platform).
Raising it is a deliberate change with a reason in the changelog.
