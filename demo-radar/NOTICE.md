# Notices and third-party code

cod-demo-radar is Copyright (C) 2026 SOLUQA Technology s.r.o. and licensed under the GNU Affero General Public License v3.0 (see `LICENSE`).

The demo parsers are JavaScript ports of the following projects. Porting C/C++ code to JavaScript
creates a derivative work, so their licenses apply to these files and to the program as a whole.

| Files | Ported from | License |
|---|---|---|
| `engine/parser.js`, `engine/tables.js` | [Iswenzz/CoD4-DM1](https://github.com/Iswenzz/CoD4-DM1) - CoD4 / CoD4X `.dm_1` reader (demo reader, message reading, Huffman tree, netfield tables) | GPL-3.0 (`LICENSES/GPL-3.0.txt`) |
| `engine/parser_cod2.js`, `engine/tables_cod2.js` | [voron00/CoD2rev_Server](https://github.com/voron00/CoD2rev_Server) - reverse-engineered CoD2 server (message reading, Huffman tree, netfield tables) | AGPL-3.0 (`LICENSES/AGPL-3.0.txt`) |

Both upstream projects build on code from:

- [id Software - Quake III Arena](https://github.com/id-Software/Quake-III-Arena) (GPL-2.0-or-later): bit-level message format and Huffman compression.
- [callofduty4x/CoD4x_Server](https://github.com/callofduty4x/CoD4x_Server) (AGPL-3.0): CoD4 message and netfield code.

GPL-2.0-or-later and GPL-3.0 code may be combined with AGPL-3.0 code (GPLv3 section 13);
the combined program is distributed under the AGPL-3.0.

## Changes made

Changes relative to the upstream projects (GPLv3 / AGPLv3 section 5a):

- 2026-10: Rewritten in JavaScript to run in the browser. Read-only: only demo parsing is kept
  (no writing, no networking, no server code). Netfield tables and Huffman frequencies are
  emitted as generated JavaScript data (`tables*.js`).
- 2026-10: CoD1 (1.5) support added to the CoD2 parser (Quake 3 command numbers, own netfield
  tables in `tables_cod1.js`, generated from the CoD1 dedicated server binary).

## Original code

Everything else (`engine/extract.js`, `match.js`, `renderer.js`, `heat.js`, `iwi.js`,
`maps.js`, `format.js`, `tables_cod1.js`, upstream `src/demo-radar/i18n`, `src/demo-radar-app.js`, `src/components`, `src/composables`, `tests`)
was written for [FPSChallenge](https://fpschallenge.eu) and is released under the AGPL-3.0 as part of this program.

## Trademarks and game assets

Call of Duty is a trademark of Activision Publishing, Inc. This project is not affiliated with or
endorsed by Activision. No game files or map images are included in this repository.

## Changes in CoD4x Control

Vendored from https://github.com/sunspinx/cod-demo-radar at commit 9381b1e (2026-12-20). `LICENSE`, `LICENSES/`
and the files in `engine/` (upstream `src/demo-radar/`) are unchanged except: the pattern `/^gl_|_gl_/` in
`extract.js` was written as `/(?:^|_)gl_/` (same meaning) and unused code flagged by CodeQL was removed.

2026-12: the Vue user interface (upstream `src/components`, `src/composables`, `src/demo-radar/i18n`) was replaced
by a React port that runs as a normal page of the desktop app instead of an iframe: `radar-controller.js` (port of
`useDemoRadar.js`; no `?demo=<url>` loader), `DemoRadarPage.jsx` (port of the components) and `messages.js` (English
upstream texts plus German). Map images are no longer fetched from a website path: a CoD4 demo's minimap texture
is read from the user's own CoD4 installation through the app's backend (`lib/demo-radar-minimap.mjs`), or the user
picks an image file. No data leaves the computer.
