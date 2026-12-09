# B3 as its own main menu item — design

Date: 2026-12-09 · Requested by Rafiki · Savings variant (small steps, one reviewer, full suite at the end)

## Problem

B3 is hard to find and crowded. Today every B3 function sits inside each instance card on the **Runtime** page:
B3 manager (with the b3hide connection and the plugin table nested inside it), B3 database and B3 administration,
plus the global "B3 / eBc-B3 dependencies" section further down the same page. With two or three instances the
Runtime page holds up to nine collapsed B3 blocks between core, RCON and restore-point panels.

## Goal

B3 gets its own entry in the left menu, next to Runtime, Server Config, Security and so on, with:

- an instance selector at the top (local managed instances),
- sub-items: **Overview**, **Manager**, **Plugins**, **CoD4x connection**, **Database**, **Administration**,
- a plugin list that is easier to scan: counts, a filter (all / enabled / needs attention / custom) and a name search.

English stays the default, German selectable, like every CONTROL screen.

## Non-goals

- No backend change: every route, permission and audit entry stays as it is.
- Remote Linux instances keep their B3 database and administration panels on the Remote Linux page
  (they run against a remote host and need its base path). The B3 page points there.
- No IW4MAdmin work. The thread "IW4MAdmin-Integration planen" plans an IW4MAdmin menu item; it can reuse
  the same layout (instance selector + sub-navigation, `lib/b3-workspace.jsx`).

## Design

### Menu

`TABS` gets `["b3","β"]` directly after `runtime`. `MENU_LABELS.b3 = ['B3', 'B3']`, `MENU_GUIDE` gets a line,
and the Runtime line no longer mentions B3. The overview guide lists the new item automatically.

### `lib/b3-workspace.jsx` (new, lazy chunk)

- Loads `/api/instances` once (and on "Refresh"), keeps the selected instance id; falls back to the first instance.
- No instance: a note with a button that opens Runtime.
- Sub-navigation as a `role="tablist"` of buttons; the active panel is keyed by `instance.id`, so switching
  the instance remounts the panel and no state of one instance leaks into another.
- **Overview**: short numbered setup path (1 dependencies, 2 CoD4x connection, 3 database, 4 plugins, 5 start in Manager)
  with buttons that jump to the sub-item, the current B3 process state of the selected instance, and the global
  dependency panel (Python 2.7 / eBc-B3 path), opened.
- **Manager / Plugins / CoD4x connection / Database / Administration**: the existing components in an
  `embedded` mode.

### `embedded` mode for the existing components

A small shared wrapper `B3Section` renders either the old `<details>` (default, used elsewhere, e.g. Remote Linux)
or an open `<section>` with a heading. Components that loaded on "open" (plugins, connection) load on mount when
embedded. `InstanceB3Runtime` in embedded mode does not nest the connection and plugin panels (they have their
own sub-items) and checks the status once on mount.

### Plugins

`B3PluginsPanel` gets a summary line (`n plugins · n enabled · n need attention`), filter buttons and a search field.
"Needs attention" = state `NOT_APPROVED`, `INTEGRITY_MISMATCH`, `MISSING`, `UNAVAILABLE`, or a required plugin missing.
The default filter is "all", so the existing behaviour and tests stay valid.

### Runtime page

The three B3 panels leave the instance card; a one-line hint with a button "Open B3" replaces them. The global
dependency section moves to the B3 overview.

## Testing

- Render tests (esbuild + `renderToStaticMarkup`) for `B3Workspace` sub-navigation, empty state, embedded
  sections and the plugin filter/summary.
- Menu test: 13 items, label and guide line for `b3`.
- Lazy-chunk test: B3 panels still own chunks, loaded on demand by the start file or the B3 workspace chunk.
- Full suite as non-root with `umask 022` and `npm run preflight` at the end.
