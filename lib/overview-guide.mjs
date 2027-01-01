// 4.18.31: text of the overview page: a short step-by-step guide and one line per menu item.
// Plain data (no JSX) so the test can check that every menu item has a description in both languages.

export const MENU_LABELS = {
  overview: ['Übersicht', 'Overview'],
  monitor: ['Monitoring', 'Monitoring'],
  config: ['Server Config', 'Server Config'],
  diagnostics: ['Prüfen', 'Checks'],
  runtime: ['Runtime', 'Runtime'],
  plugins: ['Plugins', 'Plugins'],
  b3: ['B3', 'B3'],
  iw4madmin: ['IW4MAdmin', 'IW4MAdmin'],
  players: ['Spieler & Bans', 'Players & bans'],
  demoradar: ['Demo Radar', 'Demo Radar'],
  remote: ['Remote Linux', 'Remote Linux'],
  audit: ['Audit', 'Audit'],
  rcon: ['RCON Referenz', 'RCON Reference'],
  versions: ['Versionen & Mods', 'Versions & Mods'],
  tools: ['Werkzeuge', 'Tools'],
};

export const QUICK_START = [
  ['Runtime öffnen und mit „Neuen Server erstellen“ den Assistenten starten, oder einen vorhandenen CoD4x-Dedicated-Core (cod4x18_dedrun) wählen und eine Serverinstanz anlegen.',
    'Open Runtime and start the wizard with "Create new server", or choose an existing CoD4x dedicated core (cod4x18_dedrun) and create a server instance.'],
  ['Unter Versionen & Mods die CoD4x-Version und das Mod-Profil festlegen.',
    'In Versions & Mods, set the CoD4x version and the mod profile.'],
  ['Unter Server Config Name, Slots, Passwörter und Spielmodus eintragen und die server.cfg erzeugen.',
    'In Server Config, enter name, slots, passwords and game type and generate the server.cfg.'],
  ['Unter Prüfen im Tab Sicherheit die Security-Prüfung laufen lassen und das Anti-Cheat-Profil wählen.',
    'In Checks, open the Security tab, run the security check and choose the anti-cheat profile.'],
  ['Unter Prüfen im Tab Diagnose den Gesamtstatus prüfen, bevor der Server das erste Mal startet.',
    'In Checks, open the Diagnostics tab and check the overall status before the first start.'],
  ['Unter Runtime den Server starten und unter Monitoring Status, Spieler und Ausfälle beobachten.',
    'Start the server in Runtime and watch status, players and outages in Monitoring.'],
  ['Bei Bedarf: Server auf Linux-Hosts unter Remote Linux verwalten, Benutzer, Rollen und Backups unter Audit.',
    'If needed: manage servers on Linux hosts in Remote Linux, and users, roles and backups in Audit.'],
];

export const MENU_GUIDE = [
  ['overview', 'Startseite mit dieser Anleitung und der Erklärung aller Menüpunkte.', 'Start page with this guide and an explanation of every menu item.'],
  ['runtime', 'Legt Serverinstanzen an und startet, stoppt und überwacht sie, inklusive RCON-Konsole.', 'Creates server instances and starts, stops and watches them, including the RCON console.'],
  ['config', 'Erstellt eine geprüfte server.cfg (Name, Slots, Passwörter, Netzwerk, Spielmodus, Logging) zum Kopieren oder Speichern.', 'Builds a validated server.cfg (name, slots, passwords, network, game type, logging) to copy or save.'],
  ['versions', 'Wählt CoD4x-Version und Mod-Profil, sucht nach Updates und verwaltet Profile, Installationsziel und Wiederherstellungspunkte.', 'Picks the CoD4x version and mod profile, checks for updates and manages profiles, the install target and restore points.'],
  ['monitor', 'Zeigt Status, Spielerzahl, Verlauf und Ausfälle aller Server. Hier richtest du auch Fernzugriff und Alarme ein.', 'Shows status, player count, history and outages of all servers. Remote access and alerts are set up here too.'],
  ['diagnostics', 'Tab Diagnose: liest Version, Pfade, Core, Konfiguration, Module, RCON und Netzwerk und meldet Fehler, ändert nichts. Tab Sicherheit: prüft die Server-Absicherung und stellt Anti-Cheat (FPSAC, CoD4x, RUSCOD) ein.', 'Diagnostics tab: reads version, paths, core, configuration, modules, RCON and network and reports problems, changes nothing. Security tab: checks the server hardening and configures anti-cheat (FPSAC, CoD4x, RUSCOD).'],
  ['plugins', 'Plugins aller lokalen Server in einer Übersicht: installieren, per Hash freigeben, ein- und ausschalten und konfigurieren.', 'Plugins of all local servers in one overview: install, approve by hash, switch on and off and configure.'],
  ['b3', 'B3 (eBc-B3) pro Serverinstanz: Abhängigkeiten, Manager, Plugins, CoD4x-Verbindung, Datenbank und Spieler-Administration.', 'B3 (eBc-B3) per server instance: dependencies, manager, plugins, CoD4x connection, database and player administration.'],
  ['iw4madmin', 'IW4MAdmin pro Serverinstanz: Installation, Einstellungen, Konto, Start/Stop, Spieler, Admins, Bans und Logs. Läuft nicht zugleich mit B3.', 'IW4MAdmin per server instance: installation, settings, account, start/stop, players, admins, bans and logs. Does not run together with B3.'],
  ['players', 'Spielerhistorie und Banliste ohne B3: gesehene Spieler (ID, Namen, IPs, zuletzt gesehen) und Bans über alle lokalen Instanzen. Bans wirken nur, solange CONTROL läuft: gebannte Spieler werden nach dem Beitritt gekickt. Ausnahme: Server mit dem Plugin simplebanlist.', 'Player history and ban list without B3: players seen (ID, names, IPs, last seen) and bans across all local instances. Bans only work while CONTROL runs: banned players are kicked after they join. Exception: servers with the simplebanlist plugin.'],
  ['demoradar', 'Spielt CoD1-, CoD2- und CoD4/CoD4X-Demos (.dm_1) als 2D-Replay mit Kill-Feed und Heatmaps ab. Die Demo wird nur lokal gelesen, nichts wird hochgeladen. Der Radar stammt von sunspinx (AGPL-3.0).', 'Plays CoD1, CoD2 and CoD4/CoD4X demos (.dm_1) as a 2D replay with kill feed and heatmaps. The demo is read locally, nothing is uploaded. The radar is by sunspinx (AGPL-3.0).'],
  ['rcon', 'Nachschlagewerk der wichtigsten RCON-Befehle mit Argumenten und Erklärung.', 'Reference of the main RCON commands with arguments and explanation.'],
  ['remote', 'Verwaltet CoD4x-Server auf Linux-Hosts über SSH: Hosts anlegen, Server installieren, starten, Backups, Docker.', 'Manages CoD4x servers on Linux hosts over SSH: add hosts, install, start and back up servers, Docker.'],
  ['audit', 'Benutzer, Rollen und Sitzungen, Backups mit Wiederherstellung sowie das Protokoll aller Aktionen.', 'Users, roles and sessions, backups with restore, and the log of every action.'],
  ['tools', 'Dvar-Browser zum Nachschlagen von Servervariablen und der GSC-Script-Assistent.', 'Dvar browser to look up server variables, and the GSC script assistant.'],
];

export const pick = (de, pair) => (de ? pair[0] : pair[1]);

// Sidebar groups; the first item of each group carries the caption (German, English).
export const MENU_GROUPS = {
  overview: ['EINRICHTEN', 'SET UP'],
  monitor: ['BETRIEB', 'OPERATE'],
  b3: ['SPIELER & ADMIN', 'PLAYERS & ADMIN'],
  remote: ['SYSTEM', 'SYSTEM'],
};

// Pages the backend refuses to a user with a server list (lib/instance-access.mjs): not offered in the menu.
export function hiddenTabs(user) {
  if (user?.role === 'admin' || !Array.isArray(user?.instances)) return [];
  return ['players',
    ...(user.instances.some(id => id.startsWith('rmt_')) ? [] : ['remote']),
    ...(['auditor', 'viewer'].includes(user.role) ? [] : ['audit'])];
}

// Visible menu items [id, caption]; a hidden first item hands its group caption to the next one.
export function menuItems(ids, user) {
  const hidden = hiddenTabs(user), items = [];
  let caption;
  for (const id of ids) {
    caption = MENU_GROUPS[id] || caption;
    if (hidden.includes(id)) continue;
    items.push([id, caption]);
    caption = undefined;
  }
  return items;
}
