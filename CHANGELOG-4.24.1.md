# COD4X CONTROL 4.24.1

Base: 4.24.0.

## Fixed
- **Start with a damaged account file:** the desktop message points to the backend log, which names the file, instead of asking whether port 8787 is in use.
- **Byte order mark:** `users.json` and `auth-user.json` saved with a UTF-8 byte order mark are read and no longer count as damaged.

- **Join password:** the config generator writes `g_password`, the dvar CoD4x reads. It wrote `sv_password`, which does nothing, so the server was open. A `server.cfg` with a non-empty `sv_password` is now refused at start with `CONFIG_USE_G_PASSWORD`.
- **Slots:** the configured `sv_maxclients` is passed as a start argument (local, SSH, Docker). In `server.cfg` it came too late and every server ran with the default of 24 slots.

## Before you update
- A running server with `sv_password` stays open until the line is changed to `g_password` and the server is restarted. `.cfg` files generated earlier and used outside CONTROL need the same change by hand.
- Servers now use the configured number of slots.
- CONTROL has no field for `g_password` in the config of a local instance yet.

## Notes
- Linux is not tested natively.
