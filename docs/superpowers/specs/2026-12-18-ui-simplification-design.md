# Bestandsaufnahme der Seiten (Stand main + PR 141, 2026-12-18)

Basis: Code-Lesung (cod4x-control-improved.jsx, lib/*.jsx), nicht visuell am laufenden Programm geprüft.

## Sichere Funde (im Code belegt)
1. **Mods und Version Manager sind dieselbe Seite.** Beide Menüpunkte rendern `<VersionManager>` (Zeilen ~2579 und ~2588). Ein Punkt kann weg.
2. **Kartenrotation ist nicht erreichbar.** `MapRotationBuilder` hängt nur an `tab==="rotation"`, dieser Tab steht aber nicht in `TABS`. Entweder in Server Config einbauen oder entfernen.
3. **Audit ist eine Sammelseite mit 9 Panels untereinander** (Rollen, Benutzer, Sitzungen, Backup, Audit-Trail, persistentes Audit, Log-Härtung, Config-Policy, Config-Profile). Benutzer/Rollen/Sitzungen und Backup/Recovery haben mit „Audit“ wenig zu tun.
4. **Werkzeuge** = DVAR-Browser + GSC-Assistent untereinander, ohne Bezug zueinander.
5. **Instanzwahl pro Seite:** Config-Editor, RCON, Join-Diagnose, B3, IW4MAdmin wählen die Instanz jeweils selbst.
6. **Server Config:** ein Formular mit ~37 Feldern auf einer Seite (Basis und Experten gemischt).
7. **Runtime:** eine Seite mit Pfaden, Preflight, Core, Instanzen, Master-Status, Start/Stop; Status wird alle 2,5 s neu geladen.
8. **Doppelte Schreibweisen:** Topbar zeigt „SERVER ADMINISTRATION“ plus Breadcrumb, Seiten haben zusätzlich eigenen Header.

## Vorschlag pro Seite
| Seite | Vorschlag |
|---|---|
| Übersicht | Anleitung bleibt, oben Statuskarten (Instanzen, Spieler, Warnungen) |
| Runtime | Instanzliste oben, Pfade/Core in „Einrichtung“ einklappen |
| Server Config | Basis-Ansicht (Name, Slots, Passwörter, Modus) + „Erweitert“ einklappen; Kartenrotation hier einbauen |
| Mods + Version Manager | zu einer Seite „Versionen & Mods“ zusammenlegen |
| Monitoring | unverändert |
| Diagnose + Sicherheit | zu einer Seite mit zwei Tabs („Prüfen“) |
| B3 / IW4MAdmin | unverändert (schon Unterpunkte) |
| RCON | Instanz global, sonst unverändert |
| Remote Linux | unverändert |
| Audit | in Tabs teilen: Protokoll, Benutzer & Rollen, Backup, Config-Richtlinien |
| Werkzeuge | als zwei Tabs (DVARs, GSC) |
| Alle | eine globale Instanzwahl in der Seitenleiste |

## Vorgeschlagene Etappen (je ein kleiner PR)
1. Doppelte Seite entfernen, Kartenrotation anbinden (klein, sicher)
2. Audit und Werkzeuge in Tabs teilen
3. Diagnose + Sicherheit zusammenlegen
4. Server Config: Basis/Erweitert
5. Globale Instanzwahl (größter Eingriff)
