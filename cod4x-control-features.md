# COD4X CONTROL – Features

Version 4.18.34 · release candidate (development source; releases are drafted by the Release workflow)

- Desktop app for Windows and Linux
- Install, configure, run and monitor CoD4x dedicated servers
- Backend local only (`127.0.0.1:8787`); optional remote gateway

## Servers

- **Version Manager**
  - CoD4x **server**: official releases 21.2 (May 2022) and 21.3 (November 2026)
  - CoD4x **client**: latest release 21.8 (players only, not needed for the server)
  - Only the official server releases are selectable
  - SHA-256 verified downloads
- **Promod builds and rulesets**
  - FPSChallenge.eu: FPS Promod 2.84 to 2.93 (each one if configured)
  - eBc Promod (live-server ruleset)
  - Promod LIVE 2.20 / V2, or a custom build
  - Bot Warfare
- **Update check**
  - compares with the latest official server and client releases on GitHub
  - shows version, date and link
  - installs nothing automatically
  - FPSChallenge anti-cheat: optional auto-update setting
- **Instances**
  - own home folder, port, settings
  - base game separate, read-only
  - clone an instance
- **Runtime**
  - start / stop / restart
  - process verification, crash detection
- **Network**
  - local only by default
  - public only after explicit confirmation
- **Join diagnosis** (per instance, read-only)
  - explains why players cannot join: server not running or silent, port held by
    another program (for example the CoD4 game), core version label wrong, core
    package files missing, launch file not confirmed, local-only binding,
    Windows firewall rule missing, master list not confirming reachability

## Configuration

- **Config Engine**
  - `server.cfg` from validated input
  - preview → diff → backup → apply → verify
  - every change restorable
- **Plugins**
  - load only with an approved hash
  - changed plugin blocks the start
- **Mods**: mod, anti-cheat, Bot Warfare

## Security

- **Vault**: encrypted RCON password, master token, B3 DB password
- **Roles**: admin, operator, viewer, monitor
- **Login**: lockout after repeated failures
- **2FA**: authenticator app (TOTP) plus recovery codes
- **Audit log**: user and result, never secrets

## RCON & Players

- Live console with a safe command set
- Live kick by slot, checked before and after

## Master Server

- Master token in the vault
- Registration status
- Listing check against the official server list

## B3 (Big Brother Bot)

- Start / stop / monitor per server
- Health checks, logs, root cause first
- MySQL/MariaDB setup with verified backup
- Players, admins, bans, warnings

## Monitoring & Remote

- **Monitoring**
  - status, map, players, latency, host load
  - outages with cause
  - 30-day history
  - no RCON password needed
- **Remote access**
  - phone and browser
  - off by default
  - Tailscale (recommended), LAN, or public domain via Caddy
- **Alerts**
  - server down / back up, low disk space
  - Discord and phone push
  - repeat brake
- **Remote actions**
  - chat message, kick, restart
  - fresh authenticator code per action

## Quality and supply chain

- **Tests**: unit, integration, end-to-end against the real backend, fuzzing of the parsers (fast-check), upgrade from the saved data of six earlier releases (4.18.3 to 4.18.31), load and leak test, accessibility (axe-core, WCAG 2.1 AA, keyboard)
- **Gates**: one per roadmap block, run together by `npm run preflight`; the 4.18.32 quality gate checks that every check below stays wired
- **CI**: preflight and build on Windows and Linux (Node 22 and 24), coverage with a floor, accessibility in Chrome, CodeQL (GitHub default setup), zizmor workflow audit, OpenSSF Scorecard
- **Releases**: NSIS installer, portable exe and AppImage built only by `scripts/release.mjs`; `release-verify` checks files, SHA-256, `app.asar` contents, CSP of both pages, Electron support window, size budget and writes a CycloneDX SBOM; every file of a draft release gets signed build provenance (`gh attestation verify <file> -R jackdemzy/cod4x-administration-tool`)

## Components

- Electron 45.5, React 19.3, Vite 8.4 (desktop page and phone web app)
- Node.js 22.12 or newer, Express 5.3 (local backend), ssh2 1.17 (Remote Linux)
- electron-builder 26.18 (release builds)

## Development

- About 1,200 tests plus one gate per roadmap block (`npm run preflight`)
- CI on Windows and Linux
- Release notes: `CHANGELOG-<version>.md` (latest: `CHANGELOG-4.18.34.md`)
- License: AGPL-3.0-or-later
