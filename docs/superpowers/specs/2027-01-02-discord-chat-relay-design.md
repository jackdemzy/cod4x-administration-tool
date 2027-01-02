# Discord-Chat-Relay (nur Spiel → Discord)

**Ziel:** Der Chat lokaler Instanzen erscheint gefiltert in einem Discord-Kanal, unter Windows und Linux,
ohne Plugin und ohne Bot-Token.

**Ansätze:** (a) Spiel-Log (`say;`/`sayteam;`) lesen – gewählt, läuft überall, Team-Chat unterscheidbar.
(b) `qconsole.log` – kein Team-Kennzeichen. (c) CoD4x-Plugin – nur Linux, kann den Server beenden.

**Verhalten:**
- Pro Instanz: Ein/Aus, eigener Webhook (getrennt vom Alarm-Webhook), Team-Chat (Standard aus), Sperrwörter.
- Nie weitergeleitet: Befehle (`! @ & / \ $`), Zeilen mit Passwort/Token-Wörtern, Schnellnachrichten.
- Entschärft: Erwähnungen, Markdown, Links (`(link)`), Farbcodes, Steuerzeichen; IDs und IPs werden nie gesendet.
- Höchstens eine Nachricht je Instanz alle 3 s (Discord: ca. 30/min je Webhook), 100 Zeilen Puffer.
- Kein Nachholen alter Zeilen; nur solange CONTROL läuft.

**Nicht enthalten:** Discord → Spiel, Remote-Linux-Server.

**Grenze:** Promod setzt `g_logSync 0`; Chat kann dort verzögert ankommen.
