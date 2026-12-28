# COD4X CONTROL 4.23.1 – Vault busy fix, rights per server, zoom

Base: 4.23.0 (tag `v4.23.0`, commit ed4d095). 4.23.1 replaces 4.23.0, which should not be published. Features: see `CHANGELOG-4.23.0.md`.

## Fix
- **"Vault busy" while a server runs:** the player history (#177) reads the players of each running server every 5 seconds and opens the vault for the RCON password. Unlocking the vault, changing its passphrase or saving a credential at that moment failed with `VAULT_OPERATION_BUSY`. These changes now wait for their turn (up to 20 seconds). A second change at the same time is still refused at once, so parallel passphrase guesses cannot queue up behind the vault brake.
- **Regression test:** a change waits for an open scope, a second change is refused. It fails on 4.23.0. With the tracker sped up to 60 ms, the E2E tests failed with `VAULT_OPERATION_BUSY` on 4.23.0 and passed with the fix.
- **Rights per server:** a user limited to some servers could read the folder path (with the ID) of other servers in the disk list of `GET /api/monitor/overview` (also through the remote gateway), and name and address of every Linux host in `GET /api/remote-hosts`. Both now show only what belongs to their servers. The audit log stays unfiltered for auditors and viewers, as designed.
- **Menu:** pages the backend refuses to such a user (Players & bans, Remote Linux without a remote server, Audit for operators) are no longer shown.
- **Zoom:** Ctrl with +, - and 0 works again in the packaged app (it was lost with the menu bar).
- **Documentation:** 4.22.0 was tagged but never published; 4.23.0 said it was never tagged.

## Notes
- Known fault: the Windows uninstaller also deletes the data folder (servers, vault, settings). Fixed in 4.23.2, which replaces 4.23.1.
- Not tested natively: player history and bans with a real player, Prometheus scrape, zoom in the packaged app. On the packaged 4.23.0 the Demo Radar worked with a real `.dm_1` and map image.
- Unsigned executables.

## Checks
- Preflight `scripts/preflight-4.23.1.mjs` (version check `verify-4.23.1-version.mjs`, runtime check `verify-4.23.1-runtime.mjs`).
