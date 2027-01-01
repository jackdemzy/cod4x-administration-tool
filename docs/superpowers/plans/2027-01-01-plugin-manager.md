# Central Plugin Manager Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Native execution (Sparvariante: no subagents).

**Goal:** One menu item "Plugins" that manages CoD4x, B3 and IW4MAdmin plugins across all local instances.

**Architecture:** A `PluginsWorkspace` page with three tabs, each a plugin x server matrix that opens the per-instance panel below. CoD4x and B3 reuse the existing panels and routes; IW4MAdmin gets one new module (`lib/iw4m-plugins.mjs`) with routes under `/api/instances/:id/iw4m/`.

**Tech Stack:** React (existing lazy panels), Express, node:test.

**Spec:** https://claude.ai/artifact/CjMuXHTtozacs74mFmKEkk (approved by card 2026-12-31, including the IW4MAdmin code editor).

## Global Constraints
- UI English by default, German selectable. No typed paths (PathPicker only).
- Per-user server lists apply: only `/api/instances/:id/...` routes for instance data.
- Approval stays per server with SHA-256 shown; CoD4x changes only while the server is stopped, IW4MAdmin changes only while IW4MAdmin is stopped.
- Plugin credentials live in the vault and reach the core only through the private launch file.
- `server.code` to add or enable code or write IW4MAdmin plugin config; `iw4m.plugins.code` to read or write .cs/.js.
- Nothing is deleted: removed or overwritten files are kept beside the originals.
- No new dependencies. No merge before tag v4.24.0.

## Review Focus
- Secret with `"`, `;`, `\` or newline: rejected (would inject launch-file commands). Task 2.
- File name with `..`, separators or a link in Plugins/: rejected. Task 4.
- `IW4MAdminSettings.json` (RCON password) never listed, read or written through plugin config. Task 4.
- IW4MAdmin update must not re-enable a disabled bundled plugin. Task 4.
- Two editors on one script: the second save with a stale hash is rejected. Task 5.

### Task 1: Plugins page with CoD4x matrix
**Files:** Create `lib/plugins-workspace.jsx`, `test/plugins-workspace.test.mjs`; modify `cod4x-control-improved.jsx` (tab `plugins`, Runtime card button), `lib/overview-guide.mjs`, `lib/instance-plugin-manager.jsx`.
**Produces:** `PluginMatrix({ instances, cells, selected, onSelect, de })`, `PluginsWorkspace({ request, de, onOpenTab })`, `matrixRows(cells)`.
- [ ] Test: union of plugin names sorted, one column per instance, state per cell; menu item has label and description in both languages.
- [ ] Implement; official install on several checked instances loops the existing `install-official` route and reports each result. Commit.

### Task 2: Plugin credentials (SourceBans, Neho)
**Files:** modify `lib/instance-credential-service.mjs` (kinds `sourcebans`, `neho`, value `{url,key}`), `lib/server-instance-manager.mjs` (launch file lines), `lib/plugin-manager.mjs` (notes), credential routes and editor; tests beside the existing ones.
- [ ] Test: set/status/remove; `"`, `;`, `\`, newline, non-http URL rejected; launch file holds the two `set` lines only when that plugin is enabled; values never in args. Implement, commit.

### Task 3: Move B3 plugins to the Plugins page
**Files:** modify `lib/plugins-workspace.jsx` (B3 tab: matrix + `InstanceB3Plugins`), `lib/b3-workspace.jsx` (section replaced by a button), tests.
- [ ] Test, implement, commit.

### Task 4: IW4MAdmin plugins: list, on/off, install, remove, config
**Files:** create `lib/iw4m-plugins.mjs`, `lib/instance-iw4m-plugins.jsx`, `test/iw4m-plugins.test.mjs`; modify `lib/instance-iw4m-service.mjs`, `lib/iw4m-install.mjs`, `installer-server.mjs`, messages.
**Produces:** `listIw4mPlugins`, `setIw4mPlugin(instance, file, {enabled, sha256})`, `installIw4mPlugin(instance, sourcePath)`, `removeIw4mPlugin`, `listIw4mPluginConfigs`, `read/writeIw4mPluginConfig(instance, name, text, baseSha256)`, `applyDisabledPlugins(appDir)`.
- Layout: enabled `app/Plugins/<file>`, disabled `app/Plugins/disabled/<file>` (IW4MAdmin loads only the top level), removed `app/Plugins/removed/`. `Parser*.cs` (the CoD4x parser is required) and `Microsoft.*.dll` libraries are not switchable.
- [ ] Tests per Review Focus, implement, commit.

### Task 5: IW4MAdmin code editor
**Files:** extend the Task 4 files; permissions in `installer-server.mjs` (`iw4m.plugins.code`, same roles as `b3.plugins.code`).
**Produces:** `readIw4mPluginCode(instance, file) -> {text, sha256}`, `writeIw4mPluginCode(instance, file, text, baseSha256)`; max 512 KiB, no NUL, previous version kept in `app/Plugins/backup/`.
- [ ] Tests (stale hash, wrong extension, too large, permission), implement, commit.

### Task 6: Verify and open the draft PR
- [ ] Full suite (non-root, umask 022), preflight, build, screenshot check of the three tabs, own review and fixes, README/CHANGELOG line, draft PR.
