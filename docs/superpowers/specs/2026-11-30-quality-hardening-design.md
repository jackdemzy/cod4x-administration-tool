# Block 24 – Prüfen, Testen, Optimieren (Zielversion 4.18.32) – Design

Stand: Entwurf zur Freigabe, 2026-11-30. Grundlage: main fedc0d6 (4.18.31, nach PR #81).
Sparvariante. Auftrag Rafiki (2026-11-30): **alle Punkte angehen, zuerst nur planen, die laufenden
Optimierungen (PR #82, #83, #84) abwarten.**

## Ziel

Zehn Arbeitspunkte, die aus der Liste vom 2026-11-30 stammen, in eine Reihenfolge bringen, in der
jeder Schritt klein bleibt, einzeln gemergt werden kann und nichts doppelt gemessen wird:

| # | Punkt | Art |
|---|---|---|
| 1 | Native Läufe auf Windows, Linux und WSL nach `docs/WSL-NATIVE-CHECKLIST.md` | Testen |
| 2 | Fuzzing der RCON-, Config- und B3-Parser | Testen |
| 3 | Lasttest: viele Instanzen und Spieler, Speicherlecks im Monitoring | Testen |
| 4 | Upgrade-Test von alten Versionen auf 4.18.32 mit gespeicherten Instanzen | Testen |
| 5 | Electron-Härtung (Sandbox, CSP, IPC) | Prüfen |
| 6 | Workflow-Sicherheit mit zizmor und OpenSSF Scorecard | Prüfen |
| 7 | SBOM und signierte Build-Provenance für Releases | Prüfen |
| 8 | Testabdeckung messen und Lücken schließen | Prüfen |
| 9 | Startzeit und Bundle-Größe | Optimieren |
| 10 | Barrierefreiheit und Bedienbarkeit | Optimieren |

Gate des Blocks: **alle neuen Gates PASS, Preflight 4.18.32 PASS, volle Suite ohne FAIL, keine neuen
CodeQL- oder zizmor-Funde der Stufe mittel oder höher.**

## Abhängigkeiten und Wartepunkt

Der Block startet erst, wenn PR #82, #83 und #84 gemergt oder geschlossen sind (Rafiki wartet deren
Abschluss ab; dieser Block fasst sie nicht an). Was sie für den Plan ändern:

- **#84 (Komponentenversionen):** führt `lib/component-versions.mjs` ein und migriert gespeicherte
  Instanzen, Manifeste und Policies mit 21.4/21.5 auf 21.3, FPS Promod 3.00/3.02 auf `custom`.
  Diese Migration wird Teil des Upgrade-Tests (Punkt 4). #84 ändert außerdem
  `docs/WSL-NATIVE-CHECKLIST.md` und `docs/SECURITY-AUDIT-4.18.31.md`; Punkt 1 baut auf dem
  gemergten Stand auf.
- **#83 (`@electron/fuses` 1.8 → 2.1.3):** `scripts/release-verify.mjs` liest die Fuses über
  `getCurrentFuseWire`. Punkt 5 prüft, ob die Fuse-Prüfung mit 2.x unverändert greift.
- **#82 (Minor/Patch-Gruppe):** ändert nur die Lock-Datei; Punkt 7 (SBOM) und Punkt 9 (Messwerte)
  messen erst danach, damit die Zahlen zum ausgelieferten Stand passen.

Vor Task 1 des Plans wird der Zweig auf das dann aktuelle main gesetzt und die Bestandsaufnahme
unten kurz nachgeprüft.

## Bestandsaufnahme (main fedc0d6)

- **Tests:** 151 Dateien unter `test/`, Runner `node --test`, Node 22.12+ (CI: 22 und 24, Windows und
  Ubuntu). Keine Abdeckungsmessung, kein Fuzzing, kein Last- oder Upgrade-Test. Hilfen für echte
  Läufe existieren: `test/support/fake-cod4x-udp.mjs`, `e2e-backend.mjs`, `e2e-core.mjs`,
  `rcon-instance-fixture.mjs`.
- **Parser:** `lib/rcon-protocol.mjs`, `lib/rcon-status.mjs`, `lib/config-engine.mjs`,
  `lib/instance-config-validator.mjs`, `lib/b3-config.mjs`, `lib/b3-plugin-validate.mjs`,
  `lib/credential-vault-codec.mjs`, `lib/archive-install.mjs` (Pfade in Archiven),
  `lib/game-log-rotation.mjs`.
- **Electron:** `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, Navigation und
  `window.open` gesperrt (`lib/electron-navigation-policy.cjs`), CSP über `lib/desktop-csp.mjs`,
  Fuses geprüft (Issue #67), Backend als Utility-Prozess. IPC: 5 Kanäle über eine `handle()`-Hülle.
  Schon vorhanden und in `test/security-electron.test.mjs` geprüft (Korrektur 2026-11-30 nach
  Codex-Review von #85): Berechtigungen nur `clipboard-sanitized-write` für die eigene Hauptseite
  (`permissionAllowed`), `will-attach-webview` gesperrt, Absenderprüfung jedes IPC-Aufrufs
  (`IPC_SENDER_REFUSED`). Nicht geprüft: Eingaben der IPC-Kanäle nach festem Schema, CSP der
  Remote-Seite im Paket, Electron-Supportfenster.
- **Workflows:** `ci.yml`, `release.yml`; Actions per SHA gepinnt, `persist-credentials: false`,
  `permissions: contents: read` oben. Dependabot für Actions und npm. Kein zizmor, kein Scorecard.
- **Release:** `scripts/release.mjs` → `release-verify.mjs` (SHA256SUMS, Manifest, asar-Policy,
  Fuses). Keine SBOM, keine Attestierung. Signieren über SignPath ist vorbereitet (PR #59), Antrag
  liegt bei Rafiki.
- **Größen:** `installer-server.mjs` 219 KB, `cod4x-control-improved.jsx` 209 KB (2656 Zeilen) als
  ein Bundle; keine Messung von Startzeit oder Bundle-Größe.
- **Barrierefreiheit:** nie systematisch geprüft.
- **Native Checkliste:** Stand 4.18.28 plus Abschnitt 3g (Windows-Installer); nichts davon ist
  laut Checkliste abgehakt.

## Ansätze

1. **Ein großer Block in einem PR.** Wenig Verwaltung, aber ein riesiger Diff, eine lange Prüfung,
   und ein Fehler in einem Punkt hält alle anderen auf.
2. **Phasen als eigene kleine PRs in Risiko-Reihenfolge (empfohlen, meine Wahl).** Erst die Punkte,
   die nur messen oder CI betreffen und keinen Produktcode ändern, dann die Testwerkzeuge, dann
   Härtung und Optimierung, zuletzt die nativen Läufe auf dem Endstand. Jede Phase hat ein eigenes
   Gate; zwischendurch laufen nur die betroffenen Tests; volle Suite und Preflight einmal am Ende.
3. **Nur messen und berichten, nichts beheben.** Am billigsten, lässt aber jeden Fund liegen und
   widerspricht „alle Punkte angehen“.

Gewählt: **Ansatz 2** (mein Vorschlag; Rafiki bestätigt mit der Freigabe dieses Dokuments).

## Phasen

| Phase | Punkte | PR | Produktcode? |
|---|---|---|---|
| A | 6 zizmor + Scorecard, 7 SBOM + Provenance | 1 | nein (nur Workflows, Skripte) |
| B | 8 Abdeckung messen | 1 | nein |
| C | 2 Fuzzing | 1 | nur Fixes von Funden |
| D | 4 Upgrade-Test | 1 | nur Fixes von Funden |
| E | 3 Last- und Leck-Test | 1 | nur Fixes von Funden |
| F | 5 Electron-Härtung | 1 | ja, klein |
| G | 9 Startzeit und Bundle | 1 | ja (Aufteilen, spätes Laden) |
| H | 10 Barrierefreiheit | 1 | ja (UI) |
| I | 8 Lücken schließen, Version 4.18.32, Preflight, volle Suite, Abschlussprüfung | 1 | Tests |
| J | 1 Native Läufe auf dem Endstand | Ergebnis-PR | nein |

Phase J kommt zuletzt, damit Rafiki die Checkliste nur einmal auf dem Endstand abarbeitet und nicht
nach jeder Phase erneut.

## Umfang je Punkt

### Punkt 6 – zizmor und OpenSSF Scorecard (Phase A)

- zizmor (Version gepinnt) läuft in einem eigenen Job von `ci.yml` über `.github/workflows/` mit
  Ausgabe als SARIF in den Security-Tab; lokal über `uvx zizmor` oder `pipx`.
- Funde ab Stufe „medium“ werden behoben, niedrige mit Begründung in einer `zizmor.yml` erlaubt.
- Scorecard über `ossf/scorecard-action` (SHA-gepinnt) in `.github/workflows/scorecard.yml`,
  wöchentlich und bei Push auf main, `publish_results: true` (Repo ist öffentlich), SARIF in den
  Security-Tab. Rechte nur `security-events: write`, `id-token: write` im Job.
- Ziel ist keine Punktzahl, sondern: jeder Scorecard-Check mit 0 Punkten hat entweder einen Fix oder
  eine Begründung in `docs/SECURITY-ADVISORIES.md`. Bekannte Kandidaten: Branch-Protection (main
  ohne Schutz, Einstellung bei Rafiki), Signed-Releases (hängt an SignPath), Fuzzing (Phase C).

### Punkt 7 – SBOM und Provenance (Phase A)

- SBOM im CycloneDX-Format mit dem eingebauten `npm sbom --sbom-format cyclonedx --omit dev`
  (npm ≥ 10.1, kein neues Paket) als `sbom.cdx.json` neben `SHA256SUMS`; `release-verify.mjs`
  prüft, dass die SBOM die Produktionsabhängigkeiten aus `package.json` mit den Versionen der
  Lock-Datei enthält und keine Dev-Pakete.
- Provenance: `actions/attest-build-provenance` (SHA-gepinnt) im Release-Workflow nur bei Tags
  `v*`, für Setup, Portable, AppImage und SBOM. Job-Rechte `id-token: write`,
  `attestations: write`. Prüfen mit `gh attestation verify <datei> -R jackdemzy/cod4x-administration-tool`;
  der Befehl kommt in `docs/RELEASE.md`.
- Die SignPath-Signatur (Authenticode) bleibt davon getrennt; die Attestierung ersetzt sie nicht.

### Punkt 8 – Testabdeckung (Phase B messen, Phase I Lücken)

- Messung mit dem eingebauten `node --test --experimental-test-coverage` (Node 22, kein neues
  Paket), `--test-coverage-include` für `lib/**`, `installer-server.mjs`, `scripts/release*.mjs`.
- Ergebnis als Bericht `docs/COVERAGE-4.18.32.md`: Zeilen-, Zweig- und Funktionsabdeckung je Datei,
  sortiert nach Risiko (Sicherheit, Speicherung, Parser zuerst).
- CI misst auf Ubuntu/Node 24 und setzt die Schwelle auf den gemessenen Stand minus 1 Punkt
  (`--test-coverage-lines` usw.), damit die Abdeckung nicht sinkt. Kein Zielwert wie „80 %“.
- Lücken schließen (Phase I): die zehn Dateien mit dem höchsten Risiko und der niedrigsten
  Zweigabdeckung bekommen Tests für die ungetesteten Fehlerpfade. JSX-Dateien zählen nicht mit
  (UI wird über Phase H und die E2E-Tests abgedeckt).

### Punkt 2 – Fuzzing (Phase C)

- Eigener kleiner Fuzzer `test/support/fuzz.mjs` ohne neues Paket: seed-basierter Zufall (xorshift),
  Mutationen (Bytes kippen, abschneiden, verdoppeln, Steuerzeichen, sehr lange Zeilen, Unicode,
  `__proto__`/`constructor`-Schlüssel) auf Basis echter Beispiel-Eingaben aus den vorhandenen Tests.
- Ziele: RCON-Antworten (`rcon-protocol`, `rcon-status`), Server-Config (`config-engine`,
  `instance-config-validator`), B3-Config und Plugin-Prüfung (`b3-config`, `b3-plugin-validate`),
  Tresor-Codec (`credential-vault-codec`), Archivpfade (`archive-install`), Spiel-Log-Zeilen.
- Invarianten je Ziel: nur bekannte, benannte Fehler (kein `TypeError`/`RangeError`), Laufzeit je
  Eingabe unter einem festen Limit (fängt Regex-Rückverfolgung), kein verändertes
  `Object.prototype`, kein Pfad außerhalb des Zielordners, Rundreise wo es eine gibt
  (Codec: decode(encode(x)) = x).
- In der Suite: fester Seed, 500 Eingaben je Ziel (Sekunden). Lokal länger über `FUZZ_RUNS` und
  `FUZZ_SEED`; ein Fund wird als feste Eingabe in einen Regressionstest übernommen.

### Punkt 4 – Upgrade-Test (Phase D)

- Datenstände alter Versionen als Fixtures unter `test/fixtures/upgrade/<version>/`, erzeugt einmal
  mit einem Skript `scripts/make-upgrade-fixtures.mjs`, das die Speicher-Module des jeweiligen
  Commits per `git worktree` ausführt (nicht von Hand nachgebaut). Stände: 4.18.0, 4.18.22
  (Mehrserver), 4.18.25 (Remote/Docker), 4.18.27 (Wiederherstellungspunkte), 4.18.31 vor #84
  (Versionsbezeichnungen 21.4/21.5, FPS 3.00). Nur Test-Geheimnisse.
- Test `test/upgrade.test.mjs` startet das aktuelle Backend über `test/support/e2e-backend.mjs`
  gegen eine Kopie jedes Stands und prüft: Login, alle Instanzen sichtbar mit gleichen Ports und
  Pfaden, Tresor entsperrbar und Einträge lesbar, Wiederherstellungspunkte gelistet, Policy geladen,
  Migration aus #84 (21.4/21.5 → 21.3, Kern weiter per SHA-256 geprüft), keine Datei gelöscht,
  zweiter Start ändert nichts mehr (idempotent).
- Rückweg (Downgrade) ist kein Ziel; der Test prüft nur, dass die Migration vorher einen
  Wiederherstellungspunkt bzw. eine Sicherung anlegt, falls das Backend das heute tut, sonst wird
  das als Fund notiert.

### Punkt 3 – Last- und Leck-Test (Phase E)

- Skript `scripts/load-4.18.32.mjs`: N Fake-Server (`fake-cod4x-udp.mjs`, Standard 25, Maximum 100)
  mit je 64 Spielern und wechselnden Namen, das echte Backend mit Monitoring-Sammler, Alarmen und
  RCON-Status für T Minuten (Standard 10).
- Messung: `heapUsed` nach erzwungenem GC (`--expose-gc`) jede Minute, offene Handles und Sockets,
  Größe von `monitor-store`, Antwortzeit von `/api/health` und der Statusliste (p50/p95).
- PASS: Heap-Anstieg nach der Aufwärmminute unter einem festen Wert je Stunde (aus dem ersten Lauf
  abgeleitet und im Skript festgehalten), keine wachsende Zahl offener Handles, Store bleibt in
  seiner Grenze, p95 unter 500 ms.
- In der Suite nur ein Kurzlauf (5 Server, 30 s) als Rauchtest; der lange Lauf ist ein eigenes Gate
  und Teil der nativen Checkliste (Windows misst anders als Linux).

### Punkt 5 – Electron-Härtung (Phase F)

- Abgleich mit der Electron-Sicherheitsliste; was schon erfüllt ist, bekommt einen Test, falls es
  keinen gibt (`test/security-electron.test.mjs` erweitern).
- Bestehende Berechtigungs-, Webview- und Absenderregeln bleiben, wie sie sind (die
  Zwischenablage-Ausnahme für die Hauptseite wird für die Kopier-Knöpfe und die RCON-Konsole
  gebraucht). Neu: Eingaben der IPC-Kanäle mit festem Schema,
  CSP der Remote-Seite (`remote.html`) im gebauten Paket prüfen, Electron-Version in
  `release-verify` gegen das unterstützte Fenster (drei neueste Hauptversionen) prüfen.
- Fuse-Prüfung mit `@electron/fuses` 2.x nach #83 einmal am echten AppImage gegenprüfen.

### Punkt 9 – Startzeit und Bundle-Größe (Phase G)

- Erst messen: Zeit bis Backend bereit (`/api/health` antwortet), Zeit bis Fenster `ready-to-show`,
  Bundle-Größe je Datei in `dist/` (roh und gzip), Größe von `app.asar`. Ergebnis als Tabelle in
  `docs/PERFORMANCE-4.18.32.md`.
- Dann optimieren, nur wo die Messung es zeigt: Menübereiche der Haupt-JSX per `React.lazy`
  aufteilen (zuerst selten genutzte: B3-Datenbank, Plugins, Remote Linux, Docker, Wiederherstellung),
  im Backend selten genutzte Module (`ssh2`, Docker, B3) erst beim ersten Aufruf laden.
- Budget-Gate in `release-verify.mjs`: Startbundle und `app.asar` dürfen den Messwert nach der
  Optimierung um nicht mehr als 10 % überschreiten.
- Keine Umbenennung oder Zerlegung von `installer-server.mjs` in diesem Block (zu großer Diff für
  die Sparvariante); nur spätes Laden.

### Punkt 10 – Barrierefreiheit (Phase H)

- Automatisch: `axe-core` (MPL-2.0) über `playwright-core` (Apache-2.0) – die einzigen neuen
  Dev-Pakete dieses Blocks; das Repo nutzt bisher kein Playwright – gegen die gebaute Oberfläche
  (`dist/`, mit CSP) und das Test-Backend, für Login, Hauptmenü und jeden Menübereich, Englisch und
  Deutsch. Ziel: keine Verstöße der Stufen „serious“ und „critical“. In CI ein eigener Ubuntu-Job,
  der Chromium über `npx playwright install chromium` holt; ohne Browser meldet der Test SKIP mit
  Grund.
- Tastatur: jeder Bereich ohne Maus bedienbar, sichtbarer Fokus, Fokus springt nach Dialogen
  zurück, Escape schließt Dialoge; als Playwright-Test.
- Bedienbarkeit: Formularfelder mit Beschriftung, Fehlermeldungen am Feld und per `aria-live`,
  Kontrast der Farben aus `src/styles.css` nach WCAG AA.
- Manuell (in die native Checkliste): Durchgang mit NVDA unter Windows.

### Punkt 1 – Native Läufe (Phase J)

- `docs/WSL-NATIVE-CHECKLIST.md` wird auf 4.18.32 gehoben: bestehende Abschnitte bleiben, neu kommen
  Upgrade-Test mit Rafikis echten Daten (Kopie, nie das Original), langer Lasttest unter Windows und
  WSL, Startzeit-Messung unter Windows, NVDA-Durchgang.
- Rafiki arbeitet die Liste auf dem Endstand ab und schickt die Ergebnisse; ein Ergebnis-PR trägt
  sie in `DEVELOPMENT_STATUS.md`, `BUILD_INFO.json` und den Changelog ein (wie Abschnitt 5 der
  Checkliste es vorgibt). Alternativ kann ein Remote-Control-Lauf auf Rafikis PC die
  skriptbaren Abschnitte ausführen (siehe offene Entscheidung 2).

## Nur als Hinweis (liegt bei Rafiki)

- Tag `v4.18.31` setzen (bzw. nach diesem Block `v4.18.32`); erst dann greifen Release-Entwurf und
  Provenance aus Punkt 7.
- SignPath-Antrag für signierte EXEs (Scorecard „Signed-Releases“ hängt daran).
- GitHub Pages abschalten.
- Mail-Privatsphäre bei GitHub einstellen (private Adresse in Commit-Autoren).
- Branch-Schutz für main (Scorecard „Branch-Protection“).

## Nicht-Ziele

- Keine neuen Funktionen, keine Änderung an Komponentenversionen (das macht #84).
- Kein Umbau von `installer-server.mjs` oder der Haupt-JSX in viele Dateien über das späte Laden
  hinaus.
- Keine feste Abdeckungsquote als Selbstzweck; kein Scorecard-Punktziel.
- Keine Testprüfung wird gelockert, übersprungen oder in Quarantäne gesetzt, um grün zu werden.

## Anti-Ziele

- Ein Gate, das immer PASS meldet, weil es nichts misst (jedes neue Gate braucht einen roten Beleg).
- Fixtures mit echten Schlüsseln oder Rafikis echten Daten im öffentlichen Repo.
- Optimierungen, die Startzeit verbessern, aber eine Sicherheitsprüfung beim Start verschieben.

## Arbeitsweise (Sparvariante)

- Je Phase ein Zweig und ein PR, je Task ein Commit; Code, Logs und Commits auf Englisch.
- Zwischendurch nur die betroffenen Testdateien, als Nicht-Root mit `umask 022`.
- Preflight 4.18.32 und die volle Suite einmal in Phase I; CI läuft ohnehin auf jedem PR.
- Ein Prüfer am Ende jeder Phase (kein paralleles Prüferteam), Codex-Befunde auf dem PR werden
  behoben, bevor ein PR als fertig gilt.
- Funde im Produktcode: erst roter Test als Beleg, dann kleinster Fix, dann Regressionstest.

## Entscheidungen (Rafiki, 2026-11-30 21:43 UTC)

1. **Eine Version 4.18.32 für den ganzen Block**; Versionssprung, Changelog und Preflight 4.18.32 nur in Phase I.
2. **Native Läufe per Remote Control auf Rafikis PC** (Windows und WSL); der PC muss während der Läufe an bleiben. Was kein Skript prüfen kann (NVDA, Handy, echter Client), bleibt manuell bei Rafiki.
3. **Neue Dev-Pakete `axe-core` und `playwright-core`** für Phase H freigegeben; nicht im ausgelieferten Paket (asar-Policy prüft das).

## Dem Umsetzer überlassen

Namen von Hilfsfunktionen, genaue Mutationsoperatoren, Messintervalle innerhalb der genannten
Grenzen, Reihenfolge der Tasks innerhalb einer Phase.
