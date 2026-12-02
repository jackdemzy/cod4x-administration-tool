# Block 24 – Abschlussbericht (4.18.32, Phasen A bis J)

Stand: 2026-12-02. Grundlage: Spec `docs/superpowers/specs/2026-11-30-quality-hardening-design.md`, Plan `docs/superpowers/plans/2026-11-30-quality-hardening.md`. Sparvariante, eine Version 4.18.32 für den ganzen Block, ein PR pro Phase. Phase J (native Läufe auf Rafikis PC) ist gelaufen; offen sind nur die unten genannten Punkte.

## Ergebnis je Phase

| Phase | PR | Inhalt | Funde |
| --- | --- | --- | --- |
| A | #86 | zizmor-Audit der Workflows (CI-Gate ab mittel), OpenSSF Scorecard, CycloneDX-SBOM in `release-verify`, signierte Build-Provenance im Release | Workflow-Funde behoben (siehe `docs/SECURITY-ADVISORIES.md`) |
| B | #87 | Abdeckung messen, CI-Job „Coverage“ mit Untergrenze, Bericht `docs/COVERAGE.md` | – |
| C | #88 | Fuzzing der Parser und Prüfer mit fast-check (21 Ziele) | keiner mit Codeänderung; ein Grenzverhalten dokumentiert |
| D | #89 | Upgrade-Test vom gespeicherten Stand von sechs früheren Releases | Laufzeitstatus und Verified-Core zeigten alte Versionslabels; behoben |
| E | #90 | Last- und Lecktest (25 Server × 64 Spieler, 10 min) plus Rauchtest in der Suite | zwei Lecks (Live-Fenster gelöschter Instanzen, Alarmzustand); behoben |
| F | #91 | IPC-Argumentschemas in Electron; `release-verify` prüft Remote-/Desktop-CSP, Inline-Skripte, Electron-Support-Fenster | – |
| G | #92 | Lazy Loading der selten genutzten Bereiche (Startbundle 578 → 403 KB, −30 %), `ssh2` erst beim ersten Remote-Aufruf, Größenbudget im Release | – |
| H | #93 | Barrierefreiheit: axe (WCAG 2.1 AA) und Tastatur in Englisch und Deutsch, CI-Job „Accessibility“ | rund 70 Felder ohne Beschriftung, Kontrast der Seitenleiste, Fokusrahmen abgeschaltet, leerer Filterknopf durch doppeltes Komma im Dvar-Katalog; alles behoben |
| I | #94, #95 | Abdeckungslücken (7 von 10 Dateien), Quality-Gate, Version 4.18.32, Preflight 4.18.32, cross-spawn 7.1.2 | keine Fehler in den neuen Tests |
| J | #96–#101, #105 (behebt auch Issues #102, #103) | Native Läufe auf Rafikis PC (Windows 11 und WSL Ubuntu 24.04 mit echtem Core 21.2/21.3) und Desktop-Lauf der Portable-App | Windows: Tresor-Umbenennung bei Virenscanner-Sperre, Startdatei-Bestätigung nur in `qconsole.log`; Linux-Core schreibt auf stderr; WSL2-Wanduhr springt (Fristen jetzt monoton); leere stdout über SFTP (EINVAL); tar-Advisory; Start bei gesperrtem Tresor ohne Warnung (#102); veraltete Map in der RCON-Zeile (#103). Alles behoben |

## Läufe (Cloud-Container, Linux, Node 22, Nicht-Root, `umask 022`)

- `npm run preflight` (preflight-4.18.32): PASS. SKIP wie gewohnt ohne Release-Build, Python 2.7/eBc-B3, Docker-Daemon und echten Core.
- Volle Suite: 1237 Tests, 1223 PASS / 0 FAIL / 14 SKIP (nach den Nachtrags-Tests, siehe unten).
- Abdeckung: Zeilen 85,01 %, Zweige 88,49 %, Funktionen 77,84 % (vor dem Block 84,77 / 86,94 / 77,27).
- CI pro PR: Preflight Windows und Linux (Node 22 und 24), Release-Builds Windows und Linux, Coverage, Accessibility, CodeQL (GitHub Default Setup, wöchentlich und pro PR), zizmor.

## Phase J: native Ergebnisse

- Natives E2E in WSL mit echtem Core: PASS von Install bis Backend-Neustart (drei Cores, Mapwechsel, RCON, Absturz, Neustart).
- Drei echte Cores parallel: 19/19 PASS. Remote Linux über SSH gegen echten sshd und Core: 25/25 PASS.
- Lasttest 25 Server × 64 Spieler × 30 min: Windows PASS (Heap −0,6 MiB/h, p95 17,6 ms), WSL PASS (+2,8 MiB/h, p95 17,7 ms).
- Backend-Start unter Windows: Median 405 ms. Upgrade auf einer Kopie der installierten 4.18.31-Daten: PASS (75 Dateien, nichts umgeschrieben).
- Windows-Preflight und -Suite PASS; Windows-Build mit `release-verify` PASS.
- Desktop (Portable, frischer Datenordner, mit Admin-Rechten, weil Rafikis Windows alles erhöht startet): Einrichtung, Login, Update-Links im System-Browser, Core übernehmen (VERIFIED), Server anlegen und starten, Config anwenden, Neustart, RCON `status` und `map mp_crash`: PASS.
- Nach #105 im Cloud-Container: Preflight PASS, volle Suite 1253 Tests, 1238 PASS / 0 FAIL / 15 SKIP (Stand main a21793a mit Join-Prüfskript); CI auf allen Plattformen grün.

## Nachtrag: Abdeckung der letzten drei Dateien

Nach dem Merge von Phase I deckt `test/coverage-gaps-rest.test.mjs` die Fehlerwege der drei Dateien ab, die unter 86 % Zweigabdeckung lagen (31 Fälle, kein Produktfehler gefunden). Zweige vorher → nachher: `pidfd-signal` 78 → 98 % (Helfer-Antworten, Zeitüberschreitung, Einmal-Nutzung über einen nachgebauten Helferprozess), `credential-vault-storage` 79 → 87 % (unsichere Ordner, kaputte Datei, Sperre während einer Operation, verwaiste Sperrdatei, eingespeiste Schreib- und Umbenennungsfehler), `archive-install` 86 → 93 % (einfache Datei, Datei/Ordner-Konflikte, FIFO, fehlerhafte Wiederherstellungspunkte).

## Noch offen

- **Client-Join** mit echtem Spiel-Client: `/connect 127.0.0.1:28960` lief in einen Timeout (Client: CoD4x 21.5 „FPSChallenge hotfix“, ein Fremd-Build). Nächste Schritte stehen in `docs/WSL-NATIVE-CHECKLIST.md` 3f (`scripts/probe-cod4x-join.mjs`, öffentliche Bindung, offizieller Client).
- Nicht gemessen oder geprüft: erstes Rendern auf dem PC, ein Desktop-Lauf ohne Admin-Rechte, der Fehlerfall `BASEGAME_INVALID` in der Desktop-App, Master-Token mit echtem Master unter Windows, Docker-Betrieb mit echtem Core.
- Manuell bei Rafiki: NVDA, Handy, langer Lastlauf über Stunden.
- **Code-Signing** der Windows-Dateien (SignPath, siehe `docs/RELEASE.md`) ist unverändert offen.

## Code-Scanning- und Dependabot-Alerts

Die Alert-Liste kann ich über die API nicht lesen (403). Die Tabelle stützt sich auf das öffentliche Scorecard-Ergebnis vom 2026-12-01 23:10 UTC (Commit 70c9481, Gesamtwert 7,3). Jeder Scorecard-Check unter 10 Punkten erscheint als Code-Scanning-Alert.

| Alert | Wert | Empfehlung | Begründung |
| --- | --- | --- | --- |
| Code-Review | 0 | Won't fix | Ein-Personen-Projekt: Änderungen kommen als PR mit CI und automatischem Review (Codex), aber ohne zweite Person, die freigibt. Eine Pflicht-Freigabe würde jeden eigenen PR blockieren. |
| Maintained | 0 | Won't fix (erledigt sich selbst) | Das Repository ist jünger als 90 Tage. Der Wert steigt mit der Zeit von selbst, eine Änderung ist nicht nötig. |
| CII-Best-Practices | 0 | Won't fix | Das OpenSSF-Badge ist ein manueller Fragebogen auf bestpractices.dev. Lässt sich später nachholen, am Code ist nichts zu ändern. |
| Branch-Protection | 3 | Won't fix | Das Ruleset „Protect main“ ist aktiv (PR-Pflicht, Status-Checks, kein Force-Push, kein Löschen). Für die volle Punktzahl wären Pflicht-Reviews durch eine zweite Person und Code-Owner nötig, siehe Code-Review. |
| Contributors | 3 | kein Handlungsbedarf | Zählt Organisationen der Mitwirkenden; bei einem Ein-Personen-Projekt nicht beeinflussbar. Erscheint vermutlich nicht als Alert. |
| Vulnerabilities | 9 | **behoben** | Der eine Fund war Dependabot #92: tar 7.5.24 (GHSA-25mm-r35j-6hgm) in den Build-Werkzeugen `app-builder-lib` und `node-gyp`. Seit #105 bekommen auch sie per Override tar 8 (`npm audit` mit Dev-Paketen: 0). Davor schon behoben: cross-spawn 7.1.2 (#91, Phase I), tar 8 für die App (#100). Schließt sich nach dem nächsten Dependabot- und Scorecard-Lauf auf main von selbst. |
| Signed-Releases | –1 | beobachten | Heute gibt es noch kein veröffentlichtes Release. Nach der Veröffentlichung sucht Scorecard Signatur- oder Provenance-Dateien unter den Release-Dateien. Die GitHub-Attestierungen liegen nicht dort, deshalb kann der Check danach niedrig ausfallen. Wenn ja, eine `.intoto.jsonl` mit hochladen (kleine Änderung am Release-Workflow) oder den Alert begründet schließen. |
| Packaging | –1 | kein Alert | Scorecard erkennt nur Paket-Veröffentlichungen (npm, PyPI usw.). Eine Desktop-App ohne Paket ist nicht bewertbar. |

CodeQL und zizmor hatten auf allen PRs des Blocks keine neuen Funde. Ob in der Security-Ansicht noch alte CodeQL-Alerts offen sind, kann nur Rafiki sehen (Screenshot genügt).

### Zum Abschluss für Rafiki (Security-Tab)

Diese Alerts lassen sich am Code nicht beheben und können mit „Won't fix“ geschlossen werden. Die Begründung steht jeweils oben in der Tabelle: **Code-Review**, **Maintained**, **CII-Best-Practices**, **Branch-Protection**. **Contributors** und **Packaging** erscheinen normalerweise nicht als Alert; falls doch, gilt dieselbe Begründung („Ein-Personen-Projekt“ bzw. „Desktop-App ohne Paket“). **Vulnerabilities** und Dependabot #92 schließen sich nach #105 von selbst. Wenn danach noch ein anderer Alert offen ist, genügt ein Screenshot.

Repo-Beschreibung (About): Die Einstellung kann ich von hier aus nicht ändern (403). Vorschlag zum Einfügen unter „About“ → Zahnrad:

> COD4X CONTROL 4.18.32: all-in-one administration tool for CoD4x servers (Windows and Linux, local, SSH and Docker): instances, RCON console, vault, B3, plugins, backups, monitoring. Features: https://github.com/jackdemzy/cod4x-administration-tool/blob/main/cod4x-control-features.md
