# Block 24 – Prüfen, Testen, Optimieren (4.18.32) – Umsetzungsplan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Die zehn Punkte der Liste vom 2026-11-30 in zehn kleinen Phasen umsetzen, jede mit eigenem Gate, ohne neue Funktionen.

**Architecture:** Je Phase ein Zweig und ein PR. Messwerkzeuge (Abdeckung, Fuzzer, Upgrade-, Last-, a11y-Test) liegen unter `test/` und `scripts/`, Gates in `scripts/verify-4.18.32-*.mjs`, gesammelt im Preflight 4.18.32. Produktcode ändert sich nur für Funde (roter Test zuerst) und in den Phasen F–H.

**Tech Stack:** Node 22.12+ (`node --test`, eingebaute Abdeckung), npm 10 (`npm sbom`), Electron 45, React 19, Vite 8, GitHub Actions; neu nur `axe-core` und `playwright-core` (Phase H, Dev).

**Spec:** `docs/superpowers/specs/2026-11-30-quality-hardening-design.md`

## Global Constraints

- Start erst, wenn PR #82, #83 und #84 gemergt oder geschlossen sind; diese PRs nicht anfassen.
- Zielversion 4.18.32, eine Version für den ganzen Block (Entscheidung Rafiki 2026-11-30).
- Code, Logs, Commits, Gate-Ausgaben auf Englisch; Doku-Texte für Rafiki auf Deutsch wie bisher.
- Tests als Nicht-Root mit `umask 022`; zwischendurch nur betroffene Testdateien; Preflight und volle Suite einmal in Phase I.
- Keine Prüfung lockern, überspringen oder in Quarantäne setzen; jedes neue Gate braucht einen roten Beleg.
- Actions per Commit-SHA pinnen, `persist-credentials: false`, Rechte je Job minimal.
- Keine echten Schlüssel und keine echten Daten von Rafiki im Repo; Fixtures nur mit Test-Geheimnissen.
- Neue Pakete nur `axe-core` und `playwright-core` (Dev); alles andere mit Bordmitteln.
- Ein Prüfer am Ende jeder Phase; Codex-Befunde auf dem PR beheben, bevor er als fertig gilt.

## Review Focus

1. **Fuzz-Fund ohne festen Seed nicht nachstellbar** → jede FAIL-Meldung des Fuzzers nennt Ziel, Seed und Index und gibt die Eingabe als Base64 aus (Test in Task C1).
2. **Upgrade-Stand mit fehlenden optionalen Dateien** (z. B. kein Tresor, keine Policy) → Backend startet, Instanzen bleiben, nichts wird angelegt, was vorher fehlte, außer Standarddateien (Fixture `4.18.0-minimal` in Task D2).
3. **Lasttest auf langsamer Maschine** → Leckgrenze hängt an GC-bereinigtem Heap und Steigung, nicht an absoluter Zeit; p95-Grenze nur im langen Lauf, nicht im Rauchtest (Task E1).
4. **Lazy geladener UI-Bereich lädt nicht (CSP, Pfad im asar)** → a11y-/Rauchtest öffnet jeden Bereich im gebauten Paket, nicht im Dev-Server (Task G2, H1).
5. **IPC-Aufruf mit unerwarteten Argumenten** (falscher Typ, zu lang, zusätzliche Argumente) → abgelehnt mit festem Fehler, Test je Kanal (Task F1).

---

## Phase 0 – Vorbereitung

### Task 0: Zweig auf aktuelles main, Bestand nachprüfen

**Files:** Modify: `docs/superpowers/specs/2026-11-30-quality-hardening-design.md` (nur falls sich der Bestand geändert hat)

- [ ] **Step 1:** `git fetch origin main && git checkout -B <phase-zweig> origin/main`; prüfen, dass #82, #83, #84 nicht mehr offen sind (`gh api repos/jackdemzy/cod4x-administration-tool/pulls?state=open`).
- [ ] **Step 2:** Bestandsaufnahme der Spec gegen main abgleichen (`lib/component-versions.mjs` vorhanden, `@electron/fuses` 2.x in `package.json`, Testdateien-Zahl). Abweichungen in die Spec schreiben.
- [ ] **Step 3:** `npm ci` als Nicht-Root; `npm run preflight` → `PASS` als Ausgangswert notieren.
- [ ] **Step 4:** Commit nur bei Spec-Änderung: `docs: refresh block 24 inventory after #82-#84`.

---

## Phase A – Workflow-Sicherheit, SBOM, Provenance (PR 1)

### Task A1: zizmor in CI

**Files:** Modify: `.github/workflows/ci.yml`; Create: `.github/zizmor.yml`, `test/workflow-zizmor.test.mjs`

**Interfaces:** Produces: Job `zizmor` in `ci.yml` (SARIF-Upload, Kategorie `zizmor`).

- [ ] **Step 1: Failing test** `test/workflow-zizmor.test.mjs`: `ci.yml` enthält Job `zizmor` mit `permissions: { contents: read, security-events: write }`, jede `uses:` des Jobs mit 40-stelligem SHA, zizmor-Version fest (`zizmor==<x.y.z>`), `persist-credentials: false`.
- [ ] **Step 2:** `node --test test/workflow-zizmor.test.mjs` → FAIL (Job fehlt).
- [ ] **Step 3:** Job anlegen: `pipx run zizmor==<aktuelle Version> --format sarif .github/workflows > zizmor.sarif`, Upload mit `github/codeql-action/upload-sarif` (SHA). Lokal `pipx run zizmor .github/workflows` laufen lassen; Funde ≥ medium beheben, niedrige mit Begründung in `.github/zizmor.yml`.
- [ ] **Step 4:** Test → PASS; zizmor lokal → keine Funde ≥ medium.
- [ ] **Step 5:** Commit `ci: audit workflows with zizmor`.

### Task A2: OpenSSF Scorecard

**Files:** Create: `.github/workflows/scorecard.yml`; Modify: `test/workflow-zizmor.test.mjs` (Fall ergänzen), `docs/SECURITY-ADVISORIES.md`

- [ ] **Step 1: Failing test:** `scorecard.yml` existiert, Trigger `schedule` (wöchentlich) + `push: branches: [main]`, oberste `permissions: read-all` oder `{}`, Job-Rechte genau `security-events: write`, `id-token: write`, `contents: read`, `actions: read`; `ossf/scorecard-action` per SHA; `publish_results: true`.
- [ ] **Step 2:** Test → FAIL.
- [ ] **Step 3:** Workflow anlegen (SARIF-Upload wie A1). In `docs/SECURITY-ADVISORIES.md` Abschnitt „Scorecard“: je Check mit 0 Punkten Fix oder Begründung; Branch-Protection und Signed-Releases als „bei Rafiki“ markieren.
- [ ] **Step 4:** Test → PASS; zizmor auch über `scorecard.yml` ohne Funde ≥ medium.
- [ ] **Step 5:** Commit `ci: add OpenSSF Scorecard`.

### Task A3: SBOM im Release

**Files:** Modify: `scripts/release.mjs`, `scripts/release-lib.mjs`, `scripts/release-verify.mjs`, `test/release-verify.test.mjs`, `test/release-pipeline.test.mjs`

**Interfaces:** Produces: `sbomFindings(sbom: object, pkg: object, lock: object) -> string[]` in `scripts/release-lib.mjs` (leer = OK); Datei `dist-installer/sbom.cdx.json`.

- Umgesetzt in Phase A (Abweichung vom ersten Entwurf, nach Codex-Review von #85 und einem echten Lauf): die SBOM entsteht in `release-verify.mjs`, nicht als eigener Schritt in `release.mjs`, damit auch der gestufte Windows-Signierweg (`--stage installers`, danach `release:verify`) sie schreibt; je Plattform `sbom-win.cdx.json`/`sbom-linux.cdx.json`; `npm sbom --omit dev` lässt in npm 10.9 und 11 Produktionspakete aus (23 von 84, darunter `tar`), ohne `--omit dev` bricht npm 11 (Node 24 in CI) wegen der `minimatch`-Overrides ab; deshalb erzeugt `sbomFromLock` die SBOM direkt aus der Lock-Datei (gegengeprüft: gleiche 84 Pakete wie npm 10.9 voll + Filter). Upload und Release-Entwurf nehmen die SBOMs mit.
- [ ] **Step 1: Failing tests:** `sbomFindings` mit Fake-SBOM: fehlt `express` → Fund `missing express`; Version weicht von Lock ab → Fund; enthält `electron` oder `vite` → Fund `dev package electron`; `bomFormat !== 'CycloneDX'` → Fund. `release.mjs --dry-run` listet Schritt `sbom` zwischen `electron-builder` und `release-verify`.
- [ ] **Step 2:** Tests → FAIL.
- [ ] **Step 3:** Schritt `sbom`: `npm sbom --sbom-format cyclonedx --omit dev --package-lock-only` → `dist-installer/sbom.cdx.json`. `release-verify` ruft `sbomFindings`, nimmt die SBOM in `SHA256SUMS` und Manifest auf.
- [ ] **Step 4:** Tests → PASS; `npm run release:linux` lokal → `PASS SBOM` in der Ausgabe.
- [ ] **Step 5:** Commit `release: ship a CycloneDX SBOM`.

### Task A4: Build-Provenance

**Files:** Modify: `.github/workflows/release.yml`, `docs/RELEASE.md`, `test/workflow-zizmor.test.mjs`

- [ ] **Step 1: Failing test:** In `release.yml` gibt es einen Schritt `actions/attest-build-provenance` (SHA), nur mit `if: startsWith(github.ref, 'refs/tags/v')`, `subject-path` umfasst `*.exe`, `*.AppImage`, `sbom.cdx.json`; der Job hat `id-token: write`, `attestations: write`, sonst nur `contents: read`.
- [ ] **Step 2:** Test → FAIL.
- [ ] **Step 3:** Schritt ergänzen; `docs/RELEASE.md`: Prüfbefehl `gh attestation verify <datei> -R jackdemzy/cod4x-administration-tool`, Hinweis, dass erst ein Tag (bei Rafiki) die Attestierung auslöst und SignPath davon getrennt bleibt.
- [ ] **Step 4:** Test → PASS; zizmor ohne neue Funde; `workflow_dispatch`-Lauf auf dem Zweig grün (Attestierung dort übersprungen).
- [ ] **Step 5:** Commit `release: attest build provenance for tagged releases`. Phase-Ende: ein Prüfer, PR als Draft.

---

## Phase B – Abdeckung messen (PR 2)

### Task B1: Abdeckungslauf und Bericht

**Files:** Create: `scripts/coverage-report.mjs`, `test/coverage-report.test.mjs`, `docs/COVERAGE-4.18.32.md`; Modify: `package.json` (Skript `coverage`), `.github/workflows/ci.yml`

**Interfaces:** Produces: `parseLcov(text: string) -> Array<{file, lines:{hit,found}, branches:{hit,found}, functions:{hit,found}}>`, `riskRank(file: string) -> 0|1|2` (0 = Sicherheit/Speicher/Parser) in `scripts/coverage-report.mjs`; Datei `coverage/baseline.json` `{ lines, branches, functions }`.

- [ ] **Step 1: Failing tests:** `parseLcov` an einem kleinen LCOV-Text (2 Dateien) liefert exakte Zahlen; `riskRank('lib/credential-vault-codec.mjs') === 0`, `riskRank('lib/monitor-dashboard.jsx')` wird ausgefiltert (JSX zählt nicht).
- [ ] **Step 2:** Test → FAIL.
- [ ] **Step 3:** Skript `coverage`: `node --test --experimental-test-coverage --test-reporter=lcov --test-reporter-destination=coverage/lcov.info --test-reporter=spec --test-reporter-destination=stdout --test-coverage-include='lib/**/*.mjs' --test-coverage-include=installer-server.mjs --test-coverage-include='scripts/release*.mjs' test/`; `coverage-report.mjs` schreibt die Tabelle (nach Risiko, dann Zweigabdeckung aufsteigend) in `docs/COVERAGE-4.18.32.md` und `coverage/baseline.json`.
- [ ] **Step 4:** Test → PASS; `npm run coverage` lokal einmal (das ist der einzige volle Lauf vor Phase I; Zahlen in den Bericht).
- [ ] **Step 5:** CI: Job `coverage` (Ubuntu, Node 24) mit `--test-coverage-lines/branches/functions` = Basiswert − 1 (abgerundet). Commit `test: measure coverage and keep it from dropping`. Phase-Ende: ein Prüfer.

---

## Phase C – Fuzzing (PR 3)

### Task C1: Fuzz-Helfer

**Files:** Create: `test/support/fuzz.mjs`, `test/fuzz-support.test.mjs`

**Interfaces:** Produces: `rng(seed: number) -> () => number` (xorshift32), `mutate(input: Buffer|string, next: () => number) -> Buffer|string`, `fuzz(t, { name, seeds: Array<string|Buffer>, runs?: number, seed?: number, timeLimitMs?: number, check: (input) => void|Promise<void>, allowed: (err) => boolean })`. Standard `runs` = `Number(process.env.FUZZ_RUNS) || 500`, `seed` = `Number(process.env.FUZZ_SEED) || 0x24c0d4`, `timeLimitMs` = 50.

- [ ] **Step 1: Failing tests:** gleicher Seed → gleiche Folge; `mutate` erzeugt in 1000 Läufen mindestens einmal leere Eingabe, Steuerzeichen, Länge > 64 KB und `__proto__`; `fuzz` mit absichtlich werfendem `check` scheitert mit Meldung, die `name`, `seed`, Index und `base64:` enthält; Eingabe über `timeLimitMs` → FAIL `slow input`; `Object.prototype` nach dem Lauf verändert → FAIL.
- [ ] **Step 2:** Test → FAIL.
- [ ] **Step 3:** Implementieren.
- [ ] **Step 4:** Test → PASS.
- [ ] **Step 5:** Commit `test: add a seeded mutation fuzzer`.

### Task C2: Fuzz-Ziele

**Files:** Create: `test/fuzz-parsers.test.mjs`; Modify (nur bei Fund): die betroffene `lib/*.mjs` und ihr bestehender Test.

**Interfaces:** Consumes: `fuzz` aus C1.

Ziele und Invarianten (je ein `test()`; Startwerte aus den bestehenden Tests der Datei):

| Ziel | Aufruf | erlaubt | Zusatz |
|---|---|---|---|
| `parseStatus` (`lib/rcon-status.mjs`) | String | kein Fehler | Rückgabe `{ map, header, players, format }`, `players` ist Array, jedes `slot` ist eine Zahl |
| `normalizeRconCommand` (`lib/rcon-protocol.mjs`) | String | nur Fehler mit `code` | Ergebnis ohne `\n`, `\r`, `\0` |
| `parseConfigAssignments` → `writeConfigAssignments` (`lib/config-engine.mjs`) | String | nur Fehler mit `code` | erneutes Parsen der Ausgabe = gleiche Zuweisungen |
| `validateManagedConfigText` (`lib/instance-config-validator.mjs`) | String, mit Instanz aus der Test-Fixture (für `net_port` u. a.) | nur `INSTANCE_CONFIG_INVALID` | bei Erfolg Rückgabe `{ assignments }` (Array) |
| `validateB3PluginIni`/`Xml` (`lib/b3-plugin-validate.mjs`) | String | kein Fehler | Rückgabe `{ ok: boolean, line }` |
| `validateB3PluginCode`, `checkB3PluginText` (`lib/b3-plugin-validate.mjs`) | String bis `MAX_B3_PLUGIN_TEXT_BYTES`+1 | nur die benannten Validierungsfehler der Datei | bei Erfolg `undefined`; über dem Limit immer Fehler |
| `openVault` (`lib/credential-vault-codec.mjs`) | Bytes eines echten Tresors, mutiert | nur benannte Tresor-Fehler | nie Erfolg bei veränderten Bytes; `sealVault`→`openVault` Rundreise mit Zufallseinträgen |
| `assertSafeChildPath` (`lib/archive-install.mjs`) | Pfad-String | nur `Error('Unsafe path rejected')` (Nachricht exakt) | bei Erfolg liegt `path.resolve(root, p)` unter `root` |
| Spiel-Log-Zeilen (B3-Parser in `lib/b3-runtime.mjs` bzw. Log-Leser, Funktion beim Umsetzen bestimmen) | Zeile | kein Fehler | — |

- [ ] **Step 1:** Tests schreiben; `node --test test/fuzz-parsers.test.mjs`.
- [ ] **Step 2:** Jeder Fund: Eingabe als festen Fall in den bestehenden Test der Datei (rot), kleinster Fix, grün; Fund in `CHANGELOG-4.18.32.md` unter „Fuzzing findings“.
- [ ] **Step 3:** `FUZZ_RUNS=20000` einmal lokal je Ziel; Ergebnis (Läufe, Funde) in den Changelog.
- [ ] **Step 4:** Commit je Fix (`fix(<modul>): …`), Abschluss `test: fuzz RCON, config, B3, vault and archive parsers`. Phase-Ende: ein Prüfer.

---

## Phase D – Upgrade-Test (PR 4)

### Task D1: Fixture-Generator

**Files:** Create: `scripts/make-upgrade-fixtures.mjs`, `test/fixtures/upgrade/<stand>/…`, `test/fixtures/upgrade/README.md`

**Interfaces:** Produces: Ordner je Stand mit `data/`, `config/` wie das Backend sie schreibt, plus `expected.json` `{ instances: [{id, port, path}], vaultEntries: [name], restorePoints: number, policy: object }`.

- [ ] **Step 1:** Commits der Stände bestimmen (Version in `package.json` je Commit: 4.18.0, 4.18.22, 4.18.25, 4.18.27, 4.18.31 vor #84) und im Skript als feste SHAs festhalten.
- [ ] **Step 2:** Skript: je SHA `git worktree add --detach`, `npm ci --omit dev --ignore-scripts` im Worktree, dort die Store-Module (`lib/server-instance-store.mjs`, Tresor, Restore-Points, Remote-Store, soweit im Stand vorhanden) mit festen Test-Daten aufrufen, Ausgabe nach `test/fixtures/upgrade/<version>/` kopieren, Worktree entfernen. Tresor-Passwort `upgrade-fixture-only`.
- [ ] **Step 3:** Zusätzlich `4.18.0-minimal` (nur Instanzen, kein Tresor, keine Policy).
- [ ] **Step 4:** `git grep --untracked` in `test/fixtures/upgrade/` nach `BEGIN .*PRIVATE KEY` und echten Hostnamen → leer (die Fixtures sind vor dem Commit noch nicht versioniert).
- [ ] **Step 5:** Commit `test: add upgrade fixtures generated from old releases`.

### Task D2: Upgrade-Test

**Files:** Create: `test/upgrade.test.mjs`; Modify (nur bei Fund): Migrationscode im Backend.

**Interfaces:** Consumes: `e2eBackend(t, { extraEnv, seeded })` aus `test/support/e2e-backend.mjs` – neue Option `seeded: { root, adminCredentials }`: kopiert den Stand nach `root`, überspringt `/api/auth/init` und `/api/credentials/vault/initialize` und meldet sich mit den Fixture-Zugangsdaten an (Standard unverändert); Fixtures aus D1.

- [ ] **Step 1: Tests** je Stand (Kopie in Temp-Ordner): Login klappt; `GET` Instanzliste = `expected.instances` (id, port, path); Tresor mit `upgrade-fixture-only` entsperrbar, Einträge = `expected.vaultEntries`; Restore-Points-Zahl ≥ `expected.restorePoints`; Stand 4.18.31: Kern-Label 21.4/21.5 → `21.3`, FPS 3.00 → `custom`, SHA-256 des Kerns unverändert; keine Datei des Stands gelöscht (Dateiliste vorher ⊆ nachher); zweiter Start → Dateien byte-gleich zum ersten Start (idempotent); `4.18.0-minimal` → kein Tresor angelegt.
- [ ] **Step 2:** `node --test test/upgrade.test.mjs` → rote Fälle sind Funde: kleinster Fix, Regressionstest, Eintrag im Changelog. Legt die Migration keine Sicherung an, als Fund notieren (nicht im Block beheben, Issue anlegen).
- [ ] **Step 3:** Alles grün; Commit `test: upgrade saved data from 4.18.0 to 4.18.32`. Phase-Ende: ein Prüfer.

---

## Phase E – Last- und Leck-Test (PR 5)

### Task E1: Lastskript und Rauchtest

**Files:** Create: `scripts/load-4.18.32.mjs`, `scripts/load-lib.mjs`, `test/load-smoke.test.mjs`, `test/load-lib.test.mjs`

**Interfaces:** Produces: `heapSlope(samples: Array<{tMs, heapUsed}>) -> bytesPerHour` (lineare Regression nach Verwerfen der ersten Minute), `percentile(values: number[], p: number) -> number`, `loadRun({ servers=25, players=64, minutes=10, gc=true }) -> { slope, handles: number[], storeSize, p50, p95 }` in `scripts/load-lib.mjs`. CLI: `node --expose-gc scripts/load-4.18.32.mjs --servers N --minutes T`, Exit 1 bei Verstoß.

- [ ] **Step 1: Failing tests** (`load-lib.test.mjs`): `heapSlope` auf konstanter Reihe ≈ 0, auf +1 MB/min ≈ 60 MB/h; `percentile([1..100], 95) === 95`.
- [ ] **Step 2:** Test → FAIL; implementieren → PASS.
- [ ] **Step 3:** `loadRun` mit `fake-cod4x-udp.mjs` (je Server eigene Spielerliste, Namen wechseln jede Runde) und echtem Backend; misst jede Minute nach `global.gc()`.
- [ ] **Step 4:** Erster langer Lauf lokal (25 Server, 10 min): Werte notieren, Grenzen festlegen = gemessene Steigung × 2, mindestens 5 MB/h; Handles dürfen nach Minute 2 nicht steigen; Store ≤ seiner Grenze aus `MonitorStore`; p95 < 500 ms. Grenzen im Skript als Konstanten mit Kommentar „measured 2026-…“.
- [ ] **Step 5:** `load-smoke.test.mjs`: 5 Server, 30 s, prüft nur Handles und Store-Grenze. Funde (Leck) → roter Test, Fix, grün.
- [ ] **Step 6:** Commit `test: load and leak test for monitoring`. Phase-Ende: ein Prüfer.

---

## Phase F – Electron-Härtung (PR 6)

### Task F1: Berechtigungen, Webview, IPC-Absender

**Files:** Modify: `electron-main.cjs`, `lib/electron-navigation-policy.cjs`, `test/security-electron.test.mjs`

**Interfaces:** Produces: `IPC_SCHEMAS` (je Kanal Typ und Höchstlänge der Argumente) und `ipcArgsAllowed(channel: string, args: unknown[]) -> boolean` in `lib/electron-navigation-policy.cjs`. Bestehend und unverändert: `permissionAllowed` (nur `clipboard-sanitized-write` auf der Hauptseite), `will-attach-webview` gesperrt, Absenderprüfung `IPC_SENDER_REFUSED` in `handle()`.

- [ ] **Step 1: Failing tests:** jeder registrierte Kanal hat einen Eintrag in `IPC_SCHEMAS` (statische Prüfung von `electron-main.cjs`); je Kanal ein Fall mit falscher Eingabe (falscher Typ, zu lang, zusätzliche Argumente) → `ipcArgsAllowed` `false`, gültige Eingabe → `true`; `handle()` wirft `IPC_ARGS_REFUSED` vor dem Listener. Regression: `permissionAllowed` erlaubt weiterhin `clipboard-sanitized-write` nur auf der Hauptseite und lehnt alles andere ab (Kopier-Knöpfe und RCON-Konsole bleiben nutzbar).
- [ ] **Step 2:** Test → FAIL; implementieren → PASS.
- [ ] **Step 3:** Commit `electron: check the arguments of every IPC channel`.

### Task F2: Paketprüfungen

**Files:** Modify: `scripts/release-lib.mjs`, `scripts/release-verify.mjs`, `test/release-verify.test.mjs`

**Interfaces:** Produces: `remoteCspFindings(html: string) -> string[]`, `electronSupportFindings(version: string, latestMajor: number) -> string[]` (Fund, wenn Hauptversion < latestMajor − 2; `latestMajor` als Konstante, beim Release aktualisiert).

- [ ] **Step 1: Failing tests:** `remoteCspFindings` ohne CSP-Meta → Fund; mit `script-src 'unsafe-inline'` → Fund; `electronSupportFindings('45.2.3', 47)` → leer, `('44.0.0', 47)` → Fund.
- [ ] **Step 2:** Test → FAIL; implementieren, in `release-verify` aufrufen (`dist/remote/remote.html` aus dem asar) → PASS.
- [ ] **Step 3:** Lokal `npm run release:linux` → `PASS Electron fuses` (mit `@electron/fuses` 2.x nach #83), `PASS remote CSP`, `PASS Electron support window`.
- [ ] **Step 4:** Commit `release: check remote CSP and the Electron support window`. Phase-Ende: ein Prüfer.

---

## Phase G – Startzeit und Bundle-Größe (PR 7)

### Task G1: Messen

**Files:** Create: `scripts/measure-startup.mjs`, `docs/PERFORMANCE-4.18.32.md`

**Interfaces:** Produces: `measureBackend() -> { healthMs }` (Start bis `/api/health` 200, Median aus 5), `bundleSizes(dir) -> Array<{file, bytes, gzip}>`; Ausgabe JSON nach `perf/before.json`.

- [ ] **Step 1:** Skript schreiben; `npm run build`, dann Messung; Fenster-Zeit (`ready-to-show`) misst ein Log-Zeitstempel in `electron-main.cjs`, der nur mit `COD4X_MEASURE_STARTUP=1` schreibt, im AppImage gemessen.
- [ ] **Step 2:** Tabelle in `docs/PERFORMANCE-4.18.32.md` (vorher).
- [ ] **Step 3:** Commit `perf: measure startup time and bundle size`.

### Task G2: Optimieren und Budget

**Files:** Modify: `cod4x-control-improved.jsx`, `src/main.jsx`, `installer-server.mjs`, `scripts/release-lib.mjs`, `scripts/release-verify.mjs`; Test: `test/release-verify.test.mjs`, `test/lazy-sections.test.mjs`

**Interfaces:** Produces: `budgetFindings(sizes, budget: { startBundleBytes, asarBytes }) -> string[]` (Fund bei > budget × 1,10).

- [ ] **Step 1: Failing tests:** `budgetFindings` an Grenzwerten (genau 110 % → leer, 110 % + 1 Byte → Fund); `lazy-sections.test.mjs`: die gebaute `dist/` hat für B3-Datenbank, Plugins, Remote Linux, Docker, Wiederherstellung eigene Chunks, und die Startdatei importiert sie nicht statisch.
- [ ] **Step 2:** Bereiche per `React.lazy` + `Suspense` (Fallback mit `role="status"`) laden; im Backend `ssh2`, Docker- und B3-Module per `await import()` beim ersten Aufruf (Sicherheitsprüfungen beim Start bleiben unverändert und vor dem Lauschen).
- [ ] **Step 3:** Tests → PASS; betroffene bestehende Tests (Remote, Docker, B3-Routen) laufen grün.
- [ ] **Step 4:** Messung wiederholen (`perf/after.json`), Tabelle vorher/nachher; Budget = Nachher-Werte in `release-verify`.
- [ ] **Step 5:** Commit `perf: lazy-load rarely used sections and modules; size budget`. Phase-Ende: ein Prüfer.

---

## Phase H – Barrierefreiheit (PR 8)

### Task H1: Automatische Prüfung

**Files:** Modify: `package.json` (Dev: `axe-core`, `playwright-core`), `.github/workflows/ci.yml` (Job `a11y`); Create: `test/a11y.test.mjs`, `test/support/ui-browser.mjs`

**Interfaces:** Produces: `openUi(t, { lang: 'en'|'de' }) -> { page, section(name) }` in `test/support/ui-browser.mjs` (gebautes `dist/` über `file://` mit Test-Backend aus `e2eBackend`; SKIP mit Grund ohne Chromium).

- [ ] **Step 1: Failing test:** für Login, Hauptmenü und jeden Menübereich, `en` und `de`: axe ohne Verstöße `serious`/`critical`; Tastatur: Tab erreicht jedes Bedienelement des Bereichs, `:focus-visible` hat sichtbaren Rahmen, Escape schließt offene Dialoge, Fokus kehrt zum Auslöser zurück.
- [ ] **Step 2:** `node --test test/a11y.test.mjs` → FAIL (Liste der Verstöße als Ausgangslage in `CHANGELOG-4.18.32.md`).
- [ ] **Step 3:** Commit `test: accessibility checks with axe and keyboard` (Test rot erlaubt nur auf dem Zweig bis H2).

### Task H2: Funde beheben

**Files:** Modify: `cod4x-control-improved.jsx`, `lib/*.jsx` (betroffene), `src/styles.css`, `src/remote.css`

- [ ] **Step 1:** Je Verstoßart ein Commit: Beschriftungen (`label`/`aria-label`), Fehlermeldungen am Feld mit `aria-describedby` und `aria-live="polite"`, Kontrast nach WCAG AA (4.5:1 Text, 3:1 große Schrift/Bedienelemente), Fokusrahmen, Dialog-Fokusfalle.
- [ ] **Step 2:** `node --test test/a11y.test.mjs` → PASS; betroffene UI-Tests grün.
- [ ] **Step 3:** Commit je Art `a11y: …`. Phase-Ende: ein Prüfer.

---

## Phase I – Lücken, Version, Abschluss (PR 9)

### Task I1: Abdeckungslücken schließen

**Files:** Test: bestehende Testdateien der zehn Dateien aus `docs/COVERAGE-4.18.32.md` mit Risiko 0 und niedrigster Zweigabdeckung.

- [ ] **Step 1:** Je Datei die ungetesteten Fehlerpfade (aus `coverage/lcov.info`, Zeilen mit `BRDA:…,0`) mit Tests abdecken; Funde wie üblich (rot, Fix, grün).
- [ ] **Step 2:** `npm run coverage`; Bericht nachher; CI-Schwellen auf neuen Stand − 1.
- [ ] **Step 3:** Commit `test: close coverage gaps in security and storage code`.

### Task I2: Version 4.18.32, Preflight, volle Suite

**Files:** Modify: `package.json`, `package-lock.json`, `BUILD_INFO.json`, `DEVELOPMENT_STATUS.md`, `README.md` (Versionszeile); Create: `CHANGELOG-4.18.32.md` (falls noch nicht), `scripts/preflight-4.18.32.mjs`, `scripts/verify-4.18.32-quality-gate.mjs`

- [ ] **Step 1:** Gate `verify-4.18.32-quality-gate.mjs` prüft das Vorhandensein und den Aufruf aller neuen Prüfungen (zizmor-, Scorecard-, Coverage-, a11y-Job in CI; SBOM-, Provenance-, CSP-, Support-, Budget-Prüfung in `release-verify`; Fuzz-, Upgrade-, Last-Rauchtest in `test/`). Roter Beleg: Gate gegen eine Kopie ohne einen der Punkte → FAIL.
- [ ] **Step 2:** `preflight-4.18.32.mjs` = Preflight 4.18.31 + neues Gate; `package.json` `preflight` darauf umstellen.
- [ ] **Step 3:** Als Nicht-Root, `umask 022`: `npm run preflight` → PASS; `node --test test/` einmal → Zahlen (gesamt/PASS/FAIL/SKIP) in Changelog und `DEVELOPMENT_STATUS.md`.
- [ ] **Step 4:** Ein Prüfer über den ganzen Block; Codex-Befunde beheben.
- [ ] **Step 5:** Commit `release: 4.18.32 quality hardening`.

---

## Phase J – Native Läufe (Ergebnis-PR)

### Task J1: Checkliste auf 4.18.32

**Files:** Modify: `docs/WSL-NATIVE-CHECKLIST.md`

- [ ] **Step 1:** Kopfzeile „Stand 4.18.32“; neue Abschnitte mit Befehl, erwarteter PASS-Zeile und Bedeutung eines Fehlschlags: **3h Upgrade mit echten Daten** (nur Kopie des Datenordners, Befehl `COD4X_UPGRADE_DATA=<kopie> node --test test/upgrade.test.mjs`), **3i Lasttest** (`node --expose-gc scripts/load-4.18.32.mjs --servers 25 --minutes 30`, Windows und WSL), **3j Startzeit** (`scripts/measure-startup.mjs` unter Windows), **4 NVDA-Durchgang** (Login, Hauptmenü, ein Dialog).
- [ ] **Step 2:** `test/upgrade.test.mjs` unterstützt `COD4X_UPGRADE_DATA` (ohne `expected.json`: prüft nur Start, Instanzzahl gleich, nichts gelöscht, idempotent). Test für den Pfad ohne `expected.json`.
- [ ] **Step 3:** Commit `docs: native checklist for 4.18.32`.

### Task J2: Ergebnisse eintragen

- [ ] **Step 1:** Remote-Control-Lauf auf Rafikis PC (Entscheidung 2 der Spec) für alle skriptbaren Abschnitte unter Windows und WSL, nur gegen Kopien der Daten; die manuellen Punkte (NVDA, Handy, echter Client) arbeitet Rafiki selbst ab.
- [ ] **Step 2:** Ergebnisse in `DEVELOPMENT_STATUS.md`, `BUILD_INFO.json`, `CHANGELOG-4.18.32.md`; FAIL-Ausgaben werden zu Issues.
- [ ] **Step 3:** Commit `docs: native results for 4.18.32`.

---

## Hinweise für Rafiki (nicht Teil der Umsetzung)

Tag `v4.18.31`/`v4.18.32` setzen (löst Release-Entwurf und Provenance aus), SignPath-Antrag, GitHub Pages abschalten, Mail-Privatsphäre bei GitHub, Branch-Schutz für main.
