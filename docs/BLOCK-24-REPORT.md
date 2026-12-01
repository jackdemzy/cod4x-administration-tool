# Block 24 – Abschlussbericht (4.18.32, Phasen A bis I)

Stand: 2026-12-01. Grundlage: Spec `docs/superpowers/specs/2026-11-30-quality-hardening-design.md`, Plan `docs/superpowers/plans/2026-11-30-quality-hardening.md`. Sparvariante, eine Version 4.18.32 für den ganzen Block, ein PR pro Phase. Phase J (native Läufe auf Rafikis PC) ist offen.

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
| I | dieser PR | Abdeckungslücken (7 von 10 Dateien), Quality-Gate, Version 4.18.32, Preflight 4.18.32, cross-spawn 7.1.2 | keine Fehler in den neuen Tests |

## Läufe (Cloud-Container, Linux, Node 22, Nicht-Root, `umask 022`)

- `npm run preflight` (preflight-4.18.32): PASS. SKIP wie gewohnt ohne Release-Build, Python 2.7/eBc-B3, Docker-Daemon und echten Core.
- Volle Suite: 1237 Tests, 1223 PASS / 0 FAIL / 14 SKIP (nach den Nachtrags-Tests, siehe unten).
- Abdeckung: Zeilen 85,01 %, Zweige 88,49 %, Funktionen 77,84 % (vor dem Block 84,77 / 86,94 / 77,27).
- CI pro PR: Preflight Windows und Linux (Node 22 und 24), Release-Builds Windows und Linux, Coverage, Accessibility, CodeQL (GitHub Default Setup, wöchentlich und pro PR), zizmor.

## Nachtrag: Abdeckung der letzten drei Dateien

Nach dem Merge von Phase I deckt `test/coverage-gaps-rest.test.mjs` die Fehlerwege der drei Dateien ab, die unter 86 % Zweigabdeckung lagen (31 Fälle, kein Produktfehler gefunden). Zweige vorher → nachher: `pidfd-signal` 78 → 98 % (Helfer-Antworten, Zeitüberschreitung, Einmal-Nutzung über einen nachgebauten Helferprozess), `credential-vault-storage` 79 → 87 % (unsichere Ordner, kaputte Datei, Sperre während einer Operation, verwaiste Sperrdatei, eingespeiste Schreib- und Umbenennungsfehler), `archive-install` 86 → 93 % (einfache Datei, Datei/Ordner-Konflikte, FIFO, fehlerhafte Wiederherstellungspunkte).

## Noch offen

- **Phase J** (braucht Rafikis PC per Remote Control): native Läufe aus `docs/WSL-NATIVE-CHECKLIST.md`, echter Core, Windows-Desktop (Electron), langer Lastlauf über Stunden. Manuell bei Rafiki: NVDA, Handy, Spiel-Client.
- **Code-Signing** der Windows-Dateien (SignPath, siehe `docs/RELEASE.md`) ist unverändert offen.

## Code-Scanning- und Dependabot-Alerts

Die Alert-Liste kann ich über die API nicht lesen (403). Die Tabelle stützt sich auf das öffentliche Scorecard-Ergebnis vom 2026-12-01 (Commit d7552fb, Gesamtwert 7,3). Jeder Scorecard-Check unter 10 Punkten erscheint als Code-Scanning-Alert.

| Alert | Wert | Empfehlung | Begründung |
| --- | --- | --- | --- |
| Code-Review | 0 | Won't fix | Ein-Personen-Projekt: Änderungen kommen als PR mit CI und automatischem Review (Codex), aber ohne zweite Person, die freigibt. Eine Pflicht-Freigabe würde jeden eigenen PR blockieren. |
| Maintained | 0 | Won't fix (erledigt sich selbst) | Das Repository ist jünger als 90 Tage. Der Wert steigt mit der Zeit von selbst, eine Änderung ist nicht nötig. |
| CII-Best-Practices | 0 | Won't fix | Das OpenSSF-Badge ist ein manueller Fragebogen auf bestpractices.dev. Lässt sich später nachholen, am Code ist nichts zu ändern. |
| Branch-Protection | 3 | Won't fix | Das Ruleset „Protect main“ ist aktiv (PR-Pflicht, Status-Checks, kein Force-Push, kein Löschen). Für die volle Punktzahl wären Pflicht-Reviews durch eine zweite Person und Code-Owner nötig, siehe Code-Review. |
| Contributors | 3 | kein Handlungsbedarf | Zählt Organisationen der Mitwirkenden; bei einem Ein-Personen-Projekt nicht beeinflussbar. Erscheint vermutlich nicht als Alert. |
| Vulnerabilities | 9 | **behoben in diesem PR** | Ursache ist cross-spawn 7.0.6 (GHSA-ghv9-86vm-4v8m, Dependabot #91). cross-spawn steht jetzt per Override auf 7.1.2, der Alert sollte sich nach dem Merge und dem nächsten Scorecard-Lauf schließen. |
| Signed-Releases | –1 | beobachten | Heute gibt es noch kein veröffentlichtes Release. Nach der Veröffentlichung sucht Scorecard Signatur- oder Provenance-Dateien unter den Release-Dateien. Die GitHub-Attestierungen liegen nicht dort, deshalb kann der Check danach niedrig ausfallen. Wenn ja, eine `.intoto.jsonl` mit hochladen (kleine Änderung am Release-Workflow) oder den Alert begründet schließen. |
| Packaging | –1 | kein Alert | Scorecard erkennt nur Paket-Veröffentlichungen (npm, PyPI usw.). Eine Desktop-App ohne Paket ist nicht bewertbar. |

CodeQL und zizmor hatten auf allen PRs des Blocks keine neuen Funde. Ob in der Security-Ansicht noch alte CodeQL-Alerts offen sind, kann nur Rafiki sehen (Screenshot genügt).
