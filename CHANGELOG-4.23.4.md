# COD4X CONTROL 4.23.4 – Ban page messages, safer package import

Base: 4.23.3 (tag `v4.23.3`, commit d117113). Changes: #189, #190 and #191.

4.23.3 was tagged but never published, because its PC test found the ban page error below. Everything from 4.23.3 is included here, see `CHANGELOG-4.23.3.md`.

## Fixes
- **Ban page:** after a ban or unban, the page now shows whether the server needs a restart and warns when a ban file could not be written. In 4.23.3 these messages never appeared; the bans themselves were written correctly.
- **Ban page text:** the text no longer says that bans are not entered in the game server, which was wrong for servers with the `simplebanlist` plugin. Several bans of one player are counted once.
- **Plugins:** with several plugins in a server, only the alphabetically first one could be enabled; all others failed with `PLUGIN_MISSING` (since 4.18.8).
- **Uninstall:** the note about the kept data is German in a German uninstaller window and English in every other language.

## Security
- **Package import:** a crafted ZIP could block CONTROL for many seconds and use gigabytes of memory while it was read (core package upload and package import, both need the right to manage server code). Fixed by `adm-zip` 0.7.2 (GHSA-6jqc-qc69-x7x8).
- **Other packages:** `tar` 8.2.3, and `js-yaml`, `minimatch` and `semver` in the build tools. `npm audit` reports no findings. Details: `docs/SECURITY-ADVISORIES.md`.

## Notes
- The PC test of the packaged 4.23.3 passed for checksums, update from 4.23.2, uninstall with kept data, bans, the masked player ID and an unusable server folder. The fixes in 4.23.4 are covered by automated tests; the packaged 4.23.4 is tested on a PC before it is published.
- Not tested natively: a real IPv6 ban, Prometheus scrape.
- Unsigned executables.

## Checks
- Preflight `scripts/preflight-4.23.4.mjs` (version check `verify-4.23.4-version.mjs`, runtime check `verify-4.23.4-runtime.mjs`).
