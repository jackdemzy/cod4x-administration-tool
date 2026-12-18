# UI Simplification Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the pages behind the (already grouped) sidebar simpler: no duplicate or unreachable pages, long pages split into tabs, one global instance choice.

**Architecture:** Pure front-end work in `cod4x-control-improved.jsx` and `lib/*.jsx`; no backend change. One small PR per task. A tiny shared `PageTabs` component (`lib/page-tabs.jsx`) renders a tab row (role="tablist") and the active child, reused by Tasks 2, 3 and 4.

**Tech Stack:** React (JSX, lazy panels), esbuild-based render tests (`node --test`), Vite.

**Spec:** `docs/superpowers/specs/2026-12-18-ui-simplification-design.md`

## Global Constraints

- App default language English, German selectable (`pick(de, [german, english])`); every new label needs both languages.
- Every menu id in `TABS` needs an entry in `MENU_LABELS` and `MENU_GUIDE`, in menu order (`test/ui-language.test.mjs`).
- No free-text path fields (Rafiki, 2026-12-18): every path is chosen with a Browse button, shown read-only.
- Existing panels keep their behavior and API calls; only their placement changes.
- Keep a11y: tabs use `role="tablist"`/`role="tab"` with `aria-selected`; `test/a11y.test.mjs` must stay green.
- Tests as non-root with `umask 022`; full suite only once at the end (savings mode); CI plus Codex without open findings before merge, merge decided by Rafiki (he allowed merge after clean Codex).

## Review Focus

- Role without `audit.read` (operator) opens the split Audit page: no tab may show only 403 panels (existing rule at the audit tab).
- Menu id removed (`mods`): a stored/opened `tab==="mods"` or `openTab("mods")` must not leave an empty page.
- Instance list empty or instance deleted while selected: global selector falls back to "none" and pages show their existing empty state.
- Small window (720 px height): new tab rows wrap or scroll, never clip.
- Language switch while a tab is open keeps the selected tab.

---

### Task 1: Remove duplicate page, connect map rotation

**Files:**
- Modify: `cod4x-control-improved.jsx` (TABS, tab render block, Config page), `lib/overview-guide.mjs` (MENU_LABELS, MENU_GUIDE)
- Test: `test/ui-language.test.mjs`

**Interfaces:**
- Produces: `TABS` without `"mods"` (13 items); `versions` label "Versions & Mods" / "Versionen & Mods"; `MapRotationBuilder` rendered below `ConfigBuilder` in the `config` tab.

- [ ] **Step 1:** In `test/ui-language.test.mjs` change `assert.equal(ids.length, 14)` to `13` and add `assert.ok(!ids.includes('mods'))`; run `node --test test/ui-language.test.mjs`, expect FAIL.
- [ ] **Step 2:** Remove `["mods","▣"]` from `TABS`, the `tab==="mods"` render line, and the `mods` entries in `MENU_LABELS` and `MENU_GUIDE`; set `versions` label to `['Versionen & Mods', 'Versions & Mods']` and merge the two guide sentences into the `versions` entry (both languages). Check `grep -rn '"mods"' cod4x-control-improved.jsx lib` for `openTab("mods")` callers and repoint them to `"versions"`.
- [ ] **Step 3:** Render `<MapRotationBuilder t={t}/>` after `<ConfigBuilder .../>` in the `config` tab and delete the dead `tab==="rotation"` line.
- [ ] **Step 4:** Run `node --test test/ui-language.test.mjs test/a11y.test.mjs` and `npx vite build`; expect PASS.
- [ ] **Step 5:** Commit `feat(ui): drop duplicate Mods page, show map rotation in Server Config`.

### Task 2: Audit page into tabs, Tools page into tabs

**Files:**
- Create: `lib/page-tabs.jsx` exporting `PageTabs({tabs, de, initial})`, where `tabs` is `[{id, label: [german, english], node}]`
- Modify: `cod4x-control-improved.jsx` (`audit` and `tools` render lines)
- Test: `test/page-tabs.test.mjs`

**Interfaces:**
- Produces: `PageTabs` renders a tablist and only the active tab's `node`; first tab active by default; `tabs` with a falsy `node` are skipped.

- [ ] **Step 1:** Write `test/page-tabs.test.mjs` (render with `renderToStaticMarkup`, same loader pattern as `test/ui-language.test.mjs`): asserts the first tab is `aria-selected="true"`, only its content is in the markup, a tab with `node: null` is absent, and German labels are used when `de` is true. Expect FAIL.
- [ ] **Step 2:** Implement `PageTabs` with `useState(initial ?? first id)`; styling reuses the `.b3-page` tab look from `lib/b3-workspace.jsx` (reuse its classes, add none unless needed).
- [ ] **Step 3:** Audit tabs: "Log" (AuditTrail, PersistentAudit, PersistentLogHardening; only for roles `admin`, `auditor`, `viewer`), "Users & roles" (RBACPanel, UserAdministrationPanel, SessionManagementPanel), "Backup" (BackupRecoveryPanel), "Config policy" (ConfigurationPolicyPanel, ConfigurationProfilesPanel). Operator sees no "Log" tab.
- [ ] **Step 4:** Tools tabs: "DVARs" (DvarBrowser), "GSC assistant" (GSCAssistant).
- [ ] **Step 5:** Run `node --test test/page-tabs.test.mjs test/ui-language.test.mjs test/a11y.test.mjs test/ui-tools-scroll.test.mjs`; expect PASS. Commit `feat(ui): split Audit and Tools into tabs`.

### Task 3: Merge Diagnostics and Security

**Files:**
- Modify: `cod4x-control-improved.jsx` (TABS, render block), `lib/overview-guide.mjs`
- Test: `test/ui-language.test.mjs`

**Interfaces:**
- Consumes: `PageTabs` (Task 2).
- Produces: menu id `diagnostics` (label "Checks" / "Prüfen") with tabs "Diagnostics" and "Security"; id `security` removed (12 items).

- [ ] **Step 1:** Update the id count in `test/ui-language.test.mjs` to `12` and assert `security` is absent; expect FAIL.
- [ ] **Step 2:** Remove `security` from `TABS`, `MENU_LABELS`, `MENU_GUIDE`; render `PageTabs` with `DiagnosticsPanel` and `SecurityPanel` under `diagnostics`; repoint any `openTab("security")` callers.
- [ ] **Step 3:** Run the UI tests and `npx vite build`; expect PASS. Commit `feat(ui): merge Diagnostics and Security into one Checks page`.

### Task 4: Server Config basic and advanced view

**Files:**
- Modify: `cod4x-control-improved.jsx` (`ConfigBuilder`, ~37 fields)
- Test: `test/ui-config-basic.test.mjs`

**Interfaces:**
- Produces: `ConfigBuilder` shows basic fields (server name, slots, passwords, game type/map) first; all other fields inside a collapsed `<details>` "Advanced" / "Erweitert"; generated `server.cfg` output unchanged.

- [ ] **Step 1:** Write the test: render `ConfigBuilder`; assert basic field labels are outside `<details>` and an advanced field label (e.g. one DVAR-style field) is inside it; assert output of the config generator is identical to before (golden string taken from the current output). Expect FAIL.
- [ ] **Step 2:** Group the existing `<Field>` blocks; wrap non-basic groups in `<details>`. No state or generator change.
- [ ] **Step 3:** Run the new test, `test/ui-language.test.mjs`, `test/a11y.test.mjs`; expect PASS. Commit `feat(ui): basic and advanced view in Server Config`.

### Task 5: Global instance selector

**Files:**
- Create: `lib/instance-context.jsx` exporting `InstanceProvider`, `useSelectedInstance()` returning `{instances, selectedId, select(id)}`
- Modify: `cod4x-control-improved.jsx` (sidebar, provider), pages that pick an instance themselves: `lib/instance-config-editor.jsx`, `lib/instance-rcon-console.jsx`, `lib/instance-join-diagnosis.jsx`, `lib/b3-workspace.jsx`, `lib/instance-iw4m.jsx`
- Test: `test/instance-context.test.mjs`

**Interfaces:**
- Produces: sidebar selector above the menu (persisted in `localStorage` key `cod4x.ui.instance`, wrapped in try/catch); each page uses `selectedId` as its default and keeps its own selector only where a page works with several instances.

- [ ] **Step 1:** Write the test: provider with instances `[a, b]` returns `a` first; selecting `b` persists; a stored id that no longer exists falls back to the first instance; empty list gives `selectedId === ""`. Expect FAIL.
- [ ] **Step 2:** Implement the provider (reads the existing instance list endpoint the pages already use; no new API).
- [ ] **Step 3:** Replace the per-page local choice with `useSelectedInstance()` in the five files, one file per commit-sized edit; the existing `openTab(id, instanceId)` path (B3, IW4MAdmin) sets the global selection.
- [ ] **Step 4:** Run `node --test test/instance-context.test.mjs test/ui-language.test.mjs test/a11y.test.mjs test/b3-*.test.mjs`; expect PASS.
- [ ] **Step 5:** Commit `feat(ui): one global instance selector`.

### Task 6: No typed paths (Browse buttons only)

**Files:**
- Create: `lib/path-picker.jsx` exporting `PathPicker({label, value, onChange, kind, disabled, de})`, `kind` is `"folder"` or `"file"`
- Modify: `electron-main.cjs` (new IPC `select-path` taking `{kind, title, extensions}`), `electron-preload.cjs` (expose `selectPath`), and every typed path input: `cod4x-control-improved.jsx` lines for BaseGame directory, server directory (Runtime, Version Manager), core executable, PROMOD source path, security installation path; `lib/b3-dependency-panel.jsx` (Python interpreter), `lib/instance-iw4m.jsx` (dotnet path), `lib/instance-plugin-manager.jsx` (plugin source path), `lib/restore-points-panel.jsx` (core file path)
- Test: `test/path-picker.test.mjs`, `test/electron-app-menu.test.mjs` (preload exposure)

**Interfaces:**
- Produces: `PathPicker` shows the current value as read-only text with a "Browse…" button and a "Clear" button where the field is optional; it calls `window.cod4xControl.selectPath({kind, title})` and `onChange(path)` only with a non-null result.

- [ ] **Step 1:** Write `test/path-picker.test.mjs`: markup has no `<input type="text">` that is editable (read-only or none); Browse button is disabled when `disabled`; with `window.cod4xControl` missing the component shows a visible "Browse is only available in the desktop app" hint instead of a free-text field. Expect FAIL.
- [ ] **Step 2:** Add `select-path` IPC (reuse the dialog code of `select-runtime-folder`/`select-runtime-executable`, which stay for compatibility), expose it in the preload, implement `PathPicker`.
- [ ] **Step 3:** Replace each typed path input listed above with `PathPicker`; keep each existing state variable and validation (`preflight` messages for BaseGame stay).
- [ ] **Step 4:** Add a test that scans `cod4x-control-improved.jsx` and `lib/*.jsx` for `placeholder="C:\\`, `placeholder="/` and `placeholder="./` on `<input>` (no typed path placeholders remain); expect PASS.
- [ ] **Step 5:** Run `node --test test/path-picker.test.mjs test/electron-app-menu.test.mjs test/ui-language.test.mjs test/a11y.test.mjs`; expect PASS. Commit `feat(ui): choose all paths with Browse buttons, no typed paths`.
- [ ] **Step 6 (decided by Rafiki, 2026-12-18): server-side folder browser** for places without a desktop dialog (remote Linux hosts, browser):
  - Create `lib/fs-browse.mjs` exporting `listDirectory(dir, { roots, kind }) -> { path, parent, entries: [{name, type}] }`; refuses any path outside `roots` (allow-list from configured instance root, base game parent, home), resolves symlinks before checking, never returns file contents.
  - Route `GET /api/fs/browse?path=&kind=folder|file` with permission `server.code`; for remote hosts the same call goes through the existing SSH layer (`lib/remote-*.mjs`) and lists only the chosen host.
  - `PathPicker` falls back to a modal listing (breadcrumb, folders, "Select this folder") when `window.cod4xControl` is missing; no typed path anywhere.
  - Test `test/fs-browse.test.mjs`: path outside roots refused (including `..` and a symlink pointing out), file entries only when `kind=file`, hidden system folders skipped, empty directory returns `entries: []`; a security review of this route is part of the task (new file-system read surface).

### Task 7: "New server" wizard (create folder and download everything)

**Files:**
- Create: `lib/new-server-wizard.jsx` (UI, 4 steps), `lib/new-server-service.mjs` (orchestration, reuses the existing installer download/verify code in `installer-server.mjs` and `POST /api/instances`)
- Modify: `installer-server.mjs` (route `POST /api/instances/new-from-scratch`), Runtime page (button "Create new server")
- Test: `test/new-server-service.test.mjs`, `test/new-server-wizard.test.mjs`

**Interfaces:**
- Produces: `detectCod4Installations(platform) -> [{path, source}]` and `createServerFromScratch({ parentFolder, name, cod4xVersion, baseGameSource, copyMods, copyUsermaps, extras }) -> { instanceId, folder }`: creates `<parentFolder>/<name>` with `main`, `zone`, `mods`, `plugins`, `usermaps`, `players`, `logs`; downloads and verifies the chosen CoD4x core (SHA-256 as the existing installer does); links or copies the base game files from `baseGameSource`; registers the instance; every step writes to the install log and rolls back the new folder on failure.
- Rafiki (2026-12-18): the wizard copies the needed CoD4 game files **automatically** into the new folder, including installed mods. Detection: look for an existing CoD4 installation (default Steam/retail paths, registry on Windows, the base game folder of existing instances) and offer it as a preselected choice; a Browse button stays for other locations. Copy set: `main/*.iwd` and `zone/*` (required), plus the user's `mods/*` and `usermaps/*` when present, chosen with checkboxes (default: all). Copy, never move; source stays read-only; progress shown per folder; free-disk-space check before copying.
- Constraint: the CoD4 base game (`main/*.iwd`, `zone/*`) is copyrighted and is NOT downloaded; the user picks their own CoD4 installation with a Browse button (Task 6), the wizard validates it with `assertValidBaseGame` and links/copies it.

- [ ] **Step 1:** Write `test/new-server-service.test.mjs` with injected download and filesystem stubs: detection returns candidates from default paths and ignores invalid ones; mods and usermaps are copied only when selected and the source stays unchanged; not enough free disk space stops before copying; success creates all folders and registers the instance; a failed download removes the new folder and leaves existing folders untouched; an invalid base game stops before anything is written; a name that exists already is refused (no overwrite).
- [ ] **Step 2:** Implement `createServerFromScratch` using the existing download helpers (`downloadArtifact`, checksum verification, size and time limits) and `server-instance-store` for registration.
- [ ] **Step 3:** Add the route with permission `server.code` (same as instance creation) and the wizard: step 1 parent folder (Browse), step 2 name, version and port, step 3 base game source (Browse) with validation message, step 4 progress with log and a final "Open instance" button.
- [ ] **Step 4:** Run the new tests, `test/ui-language.test.mjs`, `test/a11y.test.mjs`; expect PASS. Commit `feat: wizard to create a complete new server folder`.
- [ ] **Step 5:** Native check on Rafiki's PC (real download, real base game) before release; cloud tests use stubs only.

### Final: full verification

- [ ] Run the full suite as non-root with `umask 022` and the preflight of the current version once; fix what fails (re-run only failed tests while fixing).
- [ ] Update `DEVELOPMENT_STATUS.md`/README menu list if they name `Mods` or `Security` as separate pages.
