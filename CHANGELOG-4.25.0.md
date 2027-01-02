# COD4X CONTROL 4.25.0 (not released, version not bumped yet)

Base: 4.24.0.

## New
- **Join password for local servers:** the "Join password" entry of the encrypted vault (Server → instance) is now set as `g_password` at start. While one is stored, the server only starts with the vault unlocked. If the server does not confirm that it read the password, it is stopped again. A join password stored earlier takes effect at the next start.
- **New look (design A):** line icons in the menu, calmer cards, larger type, ripple on click; buttons that change something show a spinner, a check mark and a short "Done".
- **Light theme and compact view:** two switches at the bottom of the menu, kept per computer. Demo Radar stays dark.
- Server and player names show CoD4 colour codes; Monitoring cards have a curve of the players of the last 6 hours.
- Status is shown with colour, symbol and text; empty pages offer the next step; loading shows placeholders.
- **Plugins page:** one menu item for the plugins of all local servers, with a table of plugin by server for CoD4x, B3 and IW4MAdmin. The official CoD4x plugins can be installed on several servers at once.
- **SourceBans and screenshot upload:** address and key are stored in the encrypted vault and passed to the server at start when the plugin is enabled.
- **IW4MAdmin plugins:** switch on and off, install your own files, edit their JSON configuration. Switched-off bundled plugins stay off after an IW4MAdmin update.
- **IW4MAdmin code editor:** script plugins (.cs, .js) can be edited with the new permission "IW4MAdmin plugin code" (admin only). The previous version is kept in `Plugins/backup`.

## Changed
- The B3 plugins moved from the B3 page to the Plugins page.

## Fixed
- Deleting a custom B3 plugin or a config profile and removing a vault secret or SSH key now ask first.
- Removing a remote host, the IW4MAdmin account, the Discord webhook or the B3 database settings asks first.
- Switching pages no longer silently drops input: the config page keeps it, and open editors ask before you leave.
- The fixed "READY" labels and the fixed RCON port in the sidebar are gone.
- Session messages follow the chosen language.
- A player file that cannot be read at start (locked, no permission) is no longer overwritten with an empty list, which lost history and bans. A broken file is copied and logged.
- Users without full rights could find players by their hidden IP address or key through the search.

## Notes
- IW4MAdmin changes need a stopped IW4MAdmin.
- Not tested natively: SourceBans and screenshot upload with a real web server, and the IW4MAdmin plugin switches with a running IW4MAdmin.
