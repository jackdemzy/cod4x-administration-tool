# cod4-dvars.json

Names, types, defaults, limits, enum values and flags of CoD4 / CoD4x / Promod cvars.

- Source: `js/cod4/dvars-data.js` of https://github.com/TiPSYSPiT/TiPSYSPiT.github.io, commit `5465e915`,
  released under the Unlicense (public domain).
- The descriptions in that file are the game's own texts (Activision / Infinity Ward) and are **not** included.
- Where CoD4x differs from stock CoD4, the CoD4x value is kept.
- Checked on 2027-01-01 against https://github.com/callofduty4x/CoD4x_Server (master): all 365 defaults that
  could be compared were equal. A shipped server binary can still differ from these values.
- Rebuild: `node scripts/build-dvar-data.mjs <path to dvars-data.js>`
