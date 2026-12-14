# IW4MAdmin-Integration und Ausbauideen – Recherchebericht

Stand: 2026-12-02, Code-Basis `main` 70c9481 (4.18.32). Nur Recherche und Vorschlag, keine Umsetzung.
Quellen am Ende; Aussagen über fremde Projekte sind mit ihrer Quelle belegt, ungeprüfte Punkte sind als „offen“ markiert.

## 1. Ist-Stand: Was von „IW4MAdmin / RaidMax“ im Code übrig ist

Kurz: **Es gibt keine funktionierende IW4MAdmin-Integration.** Übrig sind ein README-Abschnitt, zwei unbenutzte Konstanten, ein toter UI-Zweig und ein Prüf-Endpunkt, den die Oberfläche nie aufruft.

| Stelle | Inhalt | Bewertung |
|---|---|---|
| `README.md:273-301` | Abschnitte „IW4MAdmin / RaidMax integration — 2.3.0“ und 2.4.0 beschreiben IW4MAdmin als „first-class server administration profile“ | **Irreführend**: beschreibt Fähigkeiten, die es nicht gibt |
| `cod4x-control-improved.jsx:140` | `SERVER_VALIDATION_CHECKS` enthält „B3 / IW4MAdmin / Native RCON“ | Konstante wird nirgends verwendet |
| `cod4x-control-improved.jsx:150` | `SERVER_MODULES` enthält `{id:"iw4madmin", name:"IW4MAdmin Provider"}` | Konstante wird nirgends verwendet |
| `cod4x-control-improved.jsx:154-158` | `ADMIN_INTEGRATIONS`: B3, „RAID Server Admin Tool – RCON adapter“, Native | Einzige genutzte Liste (Auswahlfeld im Konfig-Builder) |
| `cod4x-control-improved.jsx:696-702, 914-932` | `ConfigBuilder`: Auswahl „Admin Framework“, bei „raid“ Felder Endpoint, API-Key, Game-Log | **Toter Zustand**: `adminIntegration`, `raidEndpoint`, `raidApiKey`, `raidLogPath` werden nie gesendet oder in die Config geschrieben. Startwert `"native-rcon"` passt zu keiner Option (`"native"`), das Auswahlfeld zeigt daher still die erste Option an |
| `installer-server.mjs:913` | `validateProfile` akzeptiert `adminIntegration` ∈ {native, b3, raid} | Wird vom UI nicht befüllt |
| `installer-server.mjs:1955-1965` | `POST /api/admin/test`: bei `raid` nur URL-Syntaxprüfung („config-validation-only“) | Kein Aufrufer im UI, kein Test |

Geprüft per `grep -rni "iw4m\|raidmax\|raid"` über `lib/`, `src/`, `installer-server.mjs`, `cod4x-control-improved.jsx`, `test/`. Keine Treffer in `lib/` oder `test/`.

**Empfehlung unabhängig von der Integration (Quick Win, klein):** Altlast entfernen oder ehrlich beschriften: README-Abschnitt 2.3.0 als historisch kennzeichnen, `SERVER_MODULES`/`SERVER_VALIDATION_CHECKS` löschen, den RAID-Zweig im Konfig-Builder entfernen, `/api/admin/test` auf `native`/`b3` reduzieren, Startwert auf `"native"` korrigieren.

## 2. Was IW4MAdmin heute ist (belegt)

| Punkt | Befund | Quelle |
|---|---|---|
| Projekt | RaidMax/IW4M-Admin, MIT-Lizenz, ca. 258 Sterne, 55 Forks, aktiv | GitHub-Repo [1], Developer-Index [2] |
| Aktuelle Version | `2026.11.23.2` (stabil, 23.11.2026), Asset `IW4MAdmin-2026.11.23.2.zip`; davor Vorabversionen 2026.2.4.1, 2026.1.24.1 | Releases-Seite [3] |
| Laufzeit | **.NET 10 ASP.NET Core Runtime (Hosting Bundle)**, Windows und Linux | README [4], zweimal bestätigt [2] |
| Start | `StartIW4MAdmin.cmd` bzw. `StartIW4MAdmin.sh`; erster Start ist interaktiv („Configure IW4MAdmin“) | README [4] |
| CoD4x | offiziell unterstützt; eigener Parser `Plugins/ScriptPlugins/ParserCoD4x.cs` | README [4], Solution-Datei [5] |
| Konfiguration | `IW4MAdminSettings.json`; je Server `IPAddress`, `Port`, `Password`, `ManualLogPath`, `GameLogServerUrl`, `RConParserVersion`, `EventParserVersion`; Webfront `BindUrl`; Datenbank `DatabaseProvider` sqlite/mysql/postgresql | Wiki Configuration [6] |
| Webfront | Standard-Port **1624**, Login-Daten per `!rt` im Spiel, Besitz per `!owner` | README [4] |
| Update | `UpdateIW4MAdmin`-Skript mit `-Silent`, `-Clean`, `-Verified`, `-Directory`; Config und DB bleiben erhalten | README [4] |
| Erweiterbarkeit | C#-Plugins (Stats, Welcome, Login, Mute, LiveRadar, …) und Script-Plugins; Docker-Datei im Repo | Solution-Datei [5] |
| Eigene Master-Liste | IW4MAdmin meldet sich bei einer RaidMax-Master-Liste (`IMasterCommunication`) | `Application/Main.cs` [7], IW4MAdmin-Master [8] |

**Offen (vor Umsetzung in einem Spike zu prüfen):**
- Exakte Werte für `RConParserVersion`/`EventParserVersion` bei CoD4x und ob der Parser mit CoD4x **21.3** und dem GUID-Format zurechtkommt (bei B3 war genau das ein Problem, siehe `lib/b3-dependencies.mjs:59`).
- Ob der erste Start ohne Eingaben läuft, wenn eine vollständige `IW4MAdminSettings.json` vorliegt.
- Ob die Master-Kommunikation abschaltbar ist (Datenschutz, „local only by default“).
- Umfang und Authentifizierung der Webfront-JSON-API (es gibt API-Routen, z. B. Feature-Wunsch „GET api/info“ [9]; ein stabiler, dokumentierter Vertrag wurde nicht gefunden).
- Keine veröffentlichten SHA-256-Prüfsummen gefunden → Hash muss wie bei B3 im Repo gepinnt werden.

## 3. Integrationsvorschlag (analog zur B3-Integration)

Ziel: IW4MAdmin als **optionale, pro Instanz verwaltete Begleitanwendung**, genauso behandelt wie B3 (`lib/b3-*.mjs`, `lib/instance-b3-*.{mjs,jsx}`, zusammen rund 4 100 Zeilen). Kein Bündeln der Binärdateien; Download aus dem offiziellen Release mit gepinntem Hash.

| Baustein | Inhalt | Vorbild in CONTROL |
|---|---|---|
| `lib/iw4m-dependencies.mjs` | Prüft .NET: `dotnet --list-runtimes` enthält `Microsoft.AspNetCore.App 10.*`; Ports 1624 frei; Game-Log aktiv (`g_log`, `g_logsync`) | `lib/b3-dependencies.mjs`, `lib/b3-dependency-panel.jsx` |
| `lib/iw4m-install.mjs` | Download `IW4MAdmin-<tag>.zip` von GitHub-Release, SHA-256 gegen Pin, Entpacken über `lib/archive-install.mjs` in den Instanzordner; Update = neue Version daneben, Umschalten, Rollback | `lib/archive-install.mjs`, `lib/b3-manager.mjs` |
| `lib/iw4m-config.mjs` | Erzeugt `IW4MAdminSettings.json` ohne Interaktion: Server `127.0.0.1:<port>`, RCON-Passwort aus dem Tresor, `ManualLogPath` auf das Instanz-`games_mp.log`, CoD4x-Parser, Webfront `BindUrl=http://127.0.0.1:<port>`, SQLite; Datei nur für den Dienstbenutzer lesbar | `lib/b3-config.mjs`, `lib/launch-secrets-file.mjs` |
| `lib/iw4m-runtime.mjs` | Start/Stop/Neustart über `dotnet` mit Prozessbesitz-Prüfung, Health-Check per HTTP auf den Webfront, Logs aus `Log/` mit Geheimnis-Schwärzung | `lib/b3-runtime.mjs`, `lib/runtime-secret-redaction.mjs`, `lib/windows-process-ownership.mjs` |
| `lib/instance-iw4m-service.mjs` + `lib/instance-iw4m.jsx` | Routen und Panel pro Instanz: Status, Abhängigkeiten, Installieren/Aktualisieren, Start/Stop, Logs, Link „Webfront öffnen“ (nur lokal) | `lib/instance-b3-service.mjs`, `lib/instance-b3-runtime.jsx` |
| Ausschlussregel | B3 und IW4MAdmin nicht gleichzeitig auf einer Instanz (doppelte Kicks/Bans, doppelte Chat-Befehle) | neu |
| Fernzugriff | Webfront nie direkt öffentlich; nur Status und Start/Stop über das bestehende Gateway | `lib/remote-*.mjs` |
| Gates/Tests | Gate-Skript wie bei B3, Unit-Tests für Config-Erzeugung und Pfadsicherheit, nativer Lauf auf Rafikis PC und in WSL | `scripts/preflight-4.18.32.mjs` |

**Risiken:** RCON-Passwort liegt zwangsläufig im Klartext in `IW4MAdminSettings.json` (Dateirechte wie bei B3 nötig); .NET-Runtime ist eine große Fremdabhängigkeit, die CONTROL nicht installieren sollte (nur prüfen und verlinken); IW4MAdmin hat eigene Benutzer und Rechte, die nicht mit den CONTROL-Rollen synchronisiert werden.

**Aufwand (Schätzung, Sparvariante):**

| Schritt | Umfang | PRs |
|---|---|---|
| 0. Altlast aufräumen (Abschnitt 1) | klein, ca. 0,5 Tag | 1 |
| 1. Spike: offene Punkte aus Abschnitt 2 auf Rafikis PC/WSL klären | 0,5–1 Tag | Bericht |
| 2. Abhängigkeiten + Installation | 1–2 Tage | 1 |
| 3. Config-Erzeugung + Laufzeit + Logs | 2–3 Tage | 1–2 |
| 4. Panel, Fernzugriff-Status, Gate, native Läufe | 1–2 Tage | 1 |

Gesamt etwa 5–8 Arbeitstage bzw. 4–5 PRs. Zum Vergleich: B3 wurde über mehrere Versionen (4.18.9 bis 4.18.21) ausgebaut, war aber wegen Python 2.7, MySQL und Plugin-Prüfung deutlich aufwendiger.

**Alternative mit weniger Aufwand:** Nur „Erkennen und Verknüpfen“ – CONTROL prüft eine vorhandene IW4MAdmin-Installation, zeigt Status und schreibt die passende Serverzeile in deren Config. Etwa 1–2 Tage, aber ohne Installation/Update.

## 4. Vergleich mit anderen Werkzeugen

Bewertung: Stark / Ausreichend / Schwach / Fehlt. CONTROL nach Code-Stand; andere nach Dokumentation (nicht selbst getestet).

| Bereich | CONTROL 4.18.32 | IW4MAdmin [4][5] | B3 (in CONTROL) | LinuxGSM [10] | Panels (Pterodactyl/Pelican, AMP) |
|---|---|---|---|---|---|
| CoD4x-Installation, Versionen, Prüfsummen | Stark | Fehlt | Fehlt | Ausreichend | Ausreichend (Vorlagen) |
| Start/Stop/Crash-Erkennung | Stark | Fehlt (nur eigener Prozess) | Fehlt | Stark | Stark |
| Geplante Aufgaben (Neustart, Backup, Ansagen) | **Fehlt** | Teilweise (Plugins) | Teilweise (Plugins) | Stark (cron) | Stark |
| FastDL / HTTP-Download für Maps/Mods | **Fehlt** | Fehlt | Fehlt | Ausreichend (`fastdl`) [10] | Schwach |
| Spielerverwaltung, Bans, Verlauf | Schwach (nur über B3) | **Stark** | Ausreichend | Fehlt | Fehlt |
| Statistiken / Rangliste | Fehlt | Stark (Stats-Plugin) | Schwach | Fehlt | Fehlt |
| Web-Oberfläche / Handy | Stark (Remote, 2FA) | Stark (Webfront) | Fehlt | Fehlt | Stark |
| Monitoring + Alarme | Stark (Discord, Push) | Ausreichend | Fehlt | Ausreichend | Ausreichend |
| Sicherheit/Lieferkette (Tresor, Hash-Pinning, SBOM, Provenance) | **Stark** | Schwach | Schwach | Ausreichend | Ausreichend |
| Mehrere Benutzer/Rechte pro Server | Ausreichend (globale Rollen) | Stark | Ausreichend | Fehlt | Stark (Subuser) |

Folgerung: CONTROLs Alleinstellung ist **sicherer Betrieb** (Installation, Prüfsummen, Tresor, Wiederherstellung, Audit). Die größte Lücke gegenüber IW4MAdmin ist **Spielerverwaltung/Statistik**, gegenüber LinuxGSM und Panels **Zeitpläne und FastDL**.

## 5. Priorisierte Ideenliste

Nutzen: H/M/N (hoch/mittel/niedrig). Aufwand: S (≤1 Tag), M (2–4 Tage), L (≥5 Tage).

| # | Idee | Nutzen | Aufwand | Begründung |
|---|---|---|---|---|
| 1 | ~~IW4MAdmin-Altlast aufräumen (Abschnitt 1)~~ erledigt (nach 4.18.32) | H | S | README verspricht, was es nicht gibt; toter UI-Zustand |
| 2 | Client-Join-Diagnose (erledigt nach 4.18.32: `lib/join-diagnosis.mjs`, ohne Client-Versionsprüfung): Server-/Client-Version, Port erreichbar, `sv_authtoken`, Master-Listung in einem Bericht | H | S–M | aktuell offener Fall Client 21.5 ↔ Server 21.3 (Timeout); häufigste Admin-Frage |
| 3 | Zeitpläne pro Instanz: geplanter Neustart, Backup, Ansagen (rotierende Chatnachrichten), Map-Wechsel | H | M | Standard bei LinuxGSM/Panels, fehlt in CONTROL |
| 4 | Code-Signing über SignPath abschließen | H | S (Wartezeit extern) | Vertrauen, SmartScreen; Vorarbeit in `docs/CODE-SIGNING.md` |
| 5 | Native Spielerhistorie + Bannliste ohne B3 (GUID/Name/IP, Ablaufdatum, instanzübergreifend) | H | L | IW4MAdmin-Kernstärke; B3 ist Python 2.7 und Altlast |
| 6 | **Erledigt in 4.19.0** (Block 25, Plan `docs/superpowers/plans/2026-12-09-iw4madmin-integration.md`): IW4MAdmin-Integration (Abschnitt 3) | M | L | Für Admins, die IW4MAdmin schon kennen; nach #5 abwägen, damit nicht zwei Wege gepflegt werden |
| 7 | FastDL: lokaler HTTP-Download für `usermaps`/`mods` mit `sv_wwwBaseURL`/`sv_wwwDownload` | M | M | LinuxGSM und cod4-docker [11] bieten das |
| 8 | Chat-Log mit Suche/Filter und Spieler-„Report“-Ansicht | M | M | Grundlage für Moderation ohne B3 |
| 9 | Statistiken/Rangliste aus `games_mp.log` | M | L | IW4MAdmin-Stats als Vorbild |
| 10 | Discord zweiseitig: Status-Embed, einfache Befehle (Status, Neustart mit 2FA) | M | M | heute nur Webhook (`lib/discord-webhook.mjs`) |
| 11 | Metrik-Export (Prometheus/OpenMetrics) für Homelab-Nutzer | N–M | S | Daten liegen in `lib/monitor-store.mjs` schon vor |
| 12 | Rechte pro Instanz (Operator nur für Server A) | M | M | Panels bieten Subuser; CONTROL hat nur globale Rollen |
| 13 | App-Selbstupdate (signiert, mit Bestätigung) | M | M | erst nach #4 sinnvoll |
| 14 | Instanz-Export/Import zwischen Hosts (Windows ↔ Linux/Docker) | M | M | baut auf Wiederherstellungspunkten auf |
| 15 | Benutzerhandbuch/Website mit Screenshots | M | S–M | README ist Changelog-lastig (Abschnitte 2.x bis 4.18.x) |

**Vorschlag Reihenfolge:** 1 → 2 → 3 → 4 (parallel, extern) → Entscheidung zwischen 5 und 6 → Rest nach Bedarf.

## 6. Quellen

1. GitHub-Repo RaidMax/IW4M-Admin: https://github.com/RaidMax/IW4M-Admin (abgerufen 2026-12-02)
2. Firecrawl Developer-Index, README raidmax/iw4m-admin (Lizenz MIT, .NET 10)
3. Releases: https://github.com/RaidMax/IW4M-Admin/releases
4. README (develop): https://github.com/RaidMax/IW4M-Admin/blob/develop/README.md
5. Solution-Datei: https://github.com/RaidMax/IW4M-Admin/blob/develop/IW4MAdmin.sln
6. Wiki Configuration: https://github.com/RaidMax/IW4M-Admin/wiki/Configuration (gelesen über github-wiki-see.page)
7. `Application/Main.cs`: https://github.com/RaidMax/IW4M-Admin/blob/master/Application/Main.cs
8. IW4MAdmin-Master: https://github.com/RaidMax/IW4MAdmin-Master
9. Issue #231 „Add Webfront info to API“: https://github.com/RaidMax/IW4M-Admin/issues/231
10. LinuxGSM Call of Duty 4: https://docs.linuxgsm.com/game-servers/call-of-duty-4
11. qdm12/cod4-docker: https://github.com/qdm12/cod4-docker
12. CoD4x: https://cod4x.ovh/ (Client 21.5/21.8, Server 21.2 Downloads)

Mehrfach geprüft: .NET-Version (README + Index), CoD4x-Unterstützung (README + Parser-Datei), Lizenz (Repo-Seite + Index). Nur einfach belegt: Config-Schlüssel (Wiki), Webfront-Port (README).
