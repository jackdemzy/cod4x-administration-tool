# COD4X CONTROL 4.25.0 (not released, version not bumped yet)

Base: 4.24.0.

## New
- **New look (design A):** line icons in the menu, calmer cards, larger type, ripple on click; buttons that change something show a spinner, a check mark and a short "Done".
- **Light theme and compact view:** two switches at the bottom of the menu, kept per computer. Demo Radar stays dark.
- Server and player names show CoD4 colour codes; Monitoring cards have a curve of the players of the last 6 hours.
- Status is shown with colour, symbol and text; empty pages offer the next step; loading shows placeholders.
- **Plugins page:** one menu item for the plugins of all local servers, with a table of plugin by server for CoD4x, B3 and IW4MAdmin. The official CoD4x plugins can be installed on several servers at once.
- **SourceBans and screenshot upload:** address and key are stored in the encrypted vault and passed to the server at start when the plugin is enabled.
- **IW4MAdmin plugins:** switch on and off, install your own files, edit their JSON configuration. Switched-off bundled plugins stay off after an IW4MAdmin update.
- **IW4MAdmin code editor:** script plugins (.cs, .js) can be edited with the new permission "IW4MAdmin plugin code" (admin only). The previous version is kept in `Plugins/backup`.
- **Server variables:** the DVAR browser searches about 1900 CoD4 / CoD4x / Promod variables with type, default and limits, and the instance config editor shows these next to each setting.

## Changed
- The DVAR browser no longer lists names that the game does not know (for example `g_maxping`) and no longer groups by subsystem.
- The B3 plugins moved from the B3 page to the Plugins page.

## Fixed
- The config generator writes the friendly fire setting as `scr_team_fftype`; `g_friendlyfire` had no effect. Remove or rename that line in `.cfg` files generated earlier.
- Deleting a custom B3 plugin or a config profile and removing a vault secret or SSH key now ask first.
- Removing a remote host, the IW4MAdmin account, the Discord webhook or the B3 database settings asks first.
- Switching pages no longer silently drops input: the config page keeps it, and open editors ask before you leave.
- The fixed "READY" labels and the fixed RCON port in the sidebar are gone.
- Session messages follow the chosen language.

## Notes
- IW4MAdmin changes need a stopped IW4MAdmin.
- Not tested natively: SourceBans and screenshot upload with a real web server, and the IW4MAdmin plugin switches with a running IW4MAdmin.
