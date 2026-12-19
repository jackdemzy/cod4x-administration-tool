# COD4X CONTROL 4.20.0 – UI overhaul and new-server wizard

Base: 4.19.0 (tag `v4.19.0`, commit f42aa3c). 4.20.0 contains everything merged after that tag (#141, #143 to #151, #154 to #157). Spec and plan: `docs/superpowers/specs/2026-12-18-ui-simplification*.md` and `docs/superpowers/plans/`.

## New
- **Grouped sidebar (#141):** four sections (Set up, Operate, Players & admin, System).
- **Simpler pages (#143 to #147):** the duplicate Mods page is gone and the map rotation is shown in Server Config; Audit and Tools are tabs; Diagnostics and Security are one Checks page; Server Config has a Basic and an Advanced view; one server choice at the top applies to every page.
- **No typed paths (#148):** Browse buttons and a folder browser (`GET /api/fs/browse`) replace path text fields.
- **New-server wizard (#149, #151):** creates a complete server folder. The core comes from a folder or from the official CoD4x 21.2 package files (cod4x.ovh, pinned by SHA-256); optional Bot Warfare 2.2.0 (SHA-256 pinned) with a bot switch and `fs_game`; the CoD4 game files are copied from an installation the wizard finds (never downloaded). A duplicate server ID is refused before copying. Routes: `GET /api/new-server/detect`, `POST /api/instances/new-from-scratch` (`server.code`).
- **Bot Warfare dvars (#157):** accepted in the server config and the RCON console.

## Fixes
- **`fs_game` log path (#154):** B3 and IW4MAdmin read the game log from the `fs_game` folder (this lifts the 4.19.0 known limit).
- **Path checks (#155):** the remaining CodeQL path-injection alerts are cleared in core support; menu names in the texts updated.
- **Missing `PathPicker` import (#143 to #149 review):** the B3 dependency panel failed to load.

## Dependencies and docs
- npm minor and patch updates (#140) and the CodeQL action group at 4.39.6 (#142, #150); README and status describe the new menu and the wizard (#156).

## Behaviour changes and notes
- Menu names changed; texts and the README follow the new names.
- Not tested natively: the wizard with a real core download and a real CoD4 copy, the folder browser in the packaged desktop app, starting a server with `fs_game` from the app, a join with players from other networks.

## Checks
- Preflight `scripts/preflight-4.20.0.mjs` (version check `verify-4.20.0-version.mjs`, runtime check `verify-4.20.0-runtime.mjs`, IW4MAdmin gate unchanged).
