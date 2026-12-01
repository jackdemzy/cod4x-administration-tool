# Upgrade fixtures (Block 24, phase D)

Data roots written by earlier COD4X CONTROL releases, used by `test/upgrade.test.mjs` to start
today's backend on them. Generated with `node scripts/make-upgrade-fixtures.mjs` (Linux, git and
npm): for each stand the script checks out the release commit, installs its production
dependencies and fills **that release's own backend** through its HTTP API.

| Stand | Commit | Content |
|---|---|---|
| 4.18.3 | c4c4de6 | oldest release in the repository: two instances, vault with one RCON password, config profile, adopted standard-server core |
| 4.18.3-minimal | c4c4de6 | two instances only: no vault, no profile, no adopted core |
| 4.18.22 | 4304d67 | as 4.18.3 (multi-server release) |
| 4.18.25 | fe62ef2 | as 4.18.3 (Docker and remote Linux release) |
| 4.18.27 | 8925ecb | as 4.18.3 plus one instance restore point |
| 4.18.31 | e6b562b | last release before #84: instance cores labelled 21.4 and 21.5, adopted core 21.5 with FPS Promod 3.00, one restore point |

`expected.json` holds what the release was asked to store. In text files the absolute data root
is written as `@@ROOT@@`; the test puts the stand back at the same fixed path
(`/tmp/cod4x-upgrade-<stand>`), because CONTROL binds vault entries to the instance's home path.

All secrets are test-only: administrator `upgradeAdmin` / `Upgrade-fixture-only-1A!`, vault
passphrase `upgrade-fixture-only`, RCON password `UpgradeRcon12345`. `alerts.json` is left out: it
holds a generated Web Push private key. Owner-only file modes are not kept by git; the test
restores 0700/0600 when it copies a stand.
