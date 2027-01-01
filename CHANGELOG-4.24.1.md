# COD4X CONTROL 4.24.1

Base: 4.24.0.

## Fixed
- **Start with a damaged account file:** the desktop message points to the backend log, which names the file, instead of asking whether port 8787 is in use.
- **Byte order mark:** `users.json` and `auth-user.json` saved with a UTF-8 byte order mark are read and no longer count as damaged.

## Notes
- Linux is not tested natively.
