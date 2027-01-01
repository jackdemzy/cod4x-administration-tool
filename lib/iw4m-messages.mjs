// Block 25: operator texts [German, English] for every IW4MAdmin code (plan Global Constraints).
export const IW4M_MESSAGES = Object.freeze({
  IW4M_DOTNET_MISSING: ['.NET wurde nicht gefunden. IW4MAdmin braucht die .NET Runtime 10 und die ASP.NET Core Runtime 10 (unter Windows am einfachsten das „Hosting Bundle“).', '.NET was not found. IW4MAdmin needs the .NET Runtime 10 and the ASP.NET Core Runtime 10 (on Windows the "Hosting Bundle" installs both).'],
  IW4M_DOTNET_INCOMPATIBLE: ['Passende .NET-Laufzeiten fehlen. IW4MAdmin braucht beide Pakete in Version 10 (keine Vorschau): .NET Runtime 10 und ASP.NET Core Runtime 10, oder das Hosting Bundle.', 'Matching .NET runtimes are missing. IW4MAdmin needs both packages in version 10 (no preview): .NET Runtime 10 and ASP.NET Core Runtime 10, or the Hosting Bundle.'],
  IW4M_GAME_LOG_NOT_CONFIGURED: ['Die Instanz schreibt kein Spiel-Log (g_log leer oder g_logsync 0). IW4MAdmin liest Ereignisse aus diesem Log.', 'The instance writes no game log (g_log empty or g_logsync 0). IW4MAdmin reads events from that log.'],
  IW4M_PORT_IN_USE: ['Der Webfront-Port ist belegt (andere Instanz oder fremdes Programm).', 'The webfront port is in use (another instance or a foreign program).'],
  IW4M_DOWNLOAD_FAILED: ['Download von IW4MAdmin fehlgeschlagen.', 'Downloading IW4MAdmin failed.'],
  IW4M_INTEGRITY_FAILED: ['Die heruntergeladene Datei stimmt nicht mit dem festgelegten SHA-256 überein und wurde verworfen.', 'The downloaded file does not match the pinned SHA-256 and was discarded.'],
  IW4M_DOWNLOAD_REDIRECT_REFUSED: ['Download abgelehnt: Weiterleitung zu einem nicht erlaubten Server.', 'Download refused: redirect to a host that is not allowed.'],
  IW4M_NOT_INSTALLED: ['IW4MAdmin ist für diese Instanz nicht installiert.', 'IW4MAdmin is not installed for this instance.'],
  IW4M_RUNNING: ['IW4MAdmin läuft. Vorher stoppen.', 'IW4MAdmin is running. Stop it first.'],
  IW4M_B3_CONFLICT: ['B3 ist für diese Instanz aktiv. B3 und IW4MAdmin laufen nicht gleichzeitig auf einer Instanz.', 'B3 is enabled for this instance. B3 and IW4MAdmin do not run on the same instance.'],
  B3_IW4M_CONFLICT: ['IW4MAdmin ist für diese Instanz aktiv. B3 und IW4MAdmin laufen nicht gleichzeitig auf einer Instanz.', 'IW4MAdmin is enabled for this instance. B3 and IW4MAdmin do not run on the same instance.'],
  IW4M_START_FAILED: ['IW4MAdmin konnte nicht gestartet werden.', 'IW4MAdmin could not be started.'],
  IW4M_IDENTITY_MISMATCH: ['Der Prozess gehört nicht mehr zu diesem IW4MAdmin-Lauf und wird nicht angefasst.', 'The process no longer belongs to this IW4MAdmin run and is left alone.'],
  IW4M_START_TIMEOUT: ['IW4MAdmin hat nicht rechtzeitig geantwortet.', 'IW4MAdmin did not answer in time.'],
  IW4M_ROOT_BLOCKED: ['IW4MAdmin wird unter Linux nicht als root gestartet.', 'IW4MAdmin is not started as root on Linux.'],
  IW4M_ACCOUNT_MISSING: ['Kein IW4MAdmin-Konto hinterlegt (Client-ID und Passwort im Tresor).', 'No IW4MAdmin account stored (client ID and password in the vault).'],
  IW4M_LOGIN_FAILED: ['Anmeldung bei IW4MAdmin fehlgeschlagen. Client-ID, Passwort und Rang „Owner“ prüfen.', 'Login to IW4MAdmin failed. Check client ID, password and the "Owner" rank.'],
  IW4M_RUNTIME_BUSY: ['IW4MAdmin wird gerade gestartet oder gestoppt. Kurz warten und erneut versuchen.', 'IW4MAdmin is being started or stopped. Wait a moment and try again.'],
  IW4M_MANIFEST_INVALID: ['Die Dateiliste der installierten IW4MAdmin-Version ist beschädigt. Die Datei iw4madmin/release-manifest.json im Instanzordner löschen und IW4MAdmin erneut installieren.', 'The file list of the installed IW4MAdmin release is damaged. Delete iw4madmin/release-manifest.json in the instance folder, then install IW4MAdmin again.'],
  IW4M_ROLLBACK_REQUIRED: ['Eine IW4MAdmin-Änderung ist fehlgeschlagen und wartet auf ihre Wiederherstellung. Bitte zuerst den markierten Punkt über „IW4MAdmin zurücksetzen“ wiederherstellen.', 'A failed IW4MAdmin change is waiting for its restore. First restore the marked point with the IW4MAdmin rollback.'],
  IW4M_PROCESS_EXITED: ['IW4MAdmin hat sich unerwartet beendet. Details in den IW4MAdmin-Logs.', 'IW4MAdmin exited unexpectedly. See the IW4MAdmin logs for details.'],
  IW4M_PROCESS_LOST: ['Der IW4MAdmin-Prozess läuft nicht mehr (nach einem Neustart von CONTROL nicht wiedergefunden).', 'The IW4MAdmin process is gone (not found again after CONTROL restarted).'],
  IW4M_INSPECTION_FAILED: ['Der Zustand des IW4MAdmin-Prozesses ließ sich nicht prüfen. Er gilt weiter als laufend.', 'The IW4MAdmin process could not be checked. It still counts as running.'],
  IW4M_STOP_FAILED: ['IW4MAdmin ließ sich nicht beenden. Der Prozess läuft noch.', 'IW4MAdmin could not be stopped. The process is still running.'],
  IW4M_NOT_RUNNING: ['IW4MAdmin läuft nicht.', 'IW4MAdmin is not running.'],
  IW4M_API_FAILED: ['IW4MAdmin hat eine unerwartete Antwort geliefert.', 'IW4MAdmin returned an unexpected answer.'],
  IW4M_PERMISSION_DENIED: ['Dafür fehlt die Berechtigung.', 'You do not have permission for this.'],
  IW4M_INPUT_INVALID: ['Ungültige Eingabe.', 'Invalid input.'],
  IW4M_SETTINGS_INVALID: ['Ungültige IW4MAdmin-Einstellungen.', 'Invalid IW4MAdmin settings.'],
  IW4M_BACKUP_SPACE: ['Nicht genug Speicherplatz für die Sicherung der IW4MAdmin-Datenbank.', 'Not enough disk space to back up the IW4MAdmin database.'],
  IW4M_DB_BACKUP_MISSING: ['Die Datenbank-Sicherung zu diesem Wiederherstellungspunkt fehlt.', 'The database backup for this restore point is missing.'],
  IW4M_DB_BOOTSTRAP_FAILED: ['Die IW4MAdmin-Datenbank konnte nicht angelegt werden.', 'The IW4MAdmin database could not be created.'],
  IW4M_SERVER_UNREACHABLE: ['IW4MAdmin erreicht den Spielserver nicht. Die Instanz muss laufen und RCON muss stimmen.', 'IW4MAdmin cannot reach the game server. The instance must be running and RCON must be correct.'],
  RCON_PASSWORD_MISSING: ['RCON-Passwort fehlt im Tresor – IW4MAdmin kann den Server nicht erreichen.', 'RCON password missing from the vault – IW4MAdmin cannot reach the server.'],
  VAULT_LOCKED: ['Tresor gesperrt – unter „Zugangsdaten“ entsperren.', 'Vault locked – unlock it under “Credentials”.'],
  VAULT_OPERATION_BUSY: ['Der Tresor ist gerade beschäftigt. Bitte gleich noch einmal versuchen.', 'The vault is busy. Please try again in a moment.']
});

export const IW4M_CODES = Object.freeze(Object.keys(IW4M_MESSAGES));

// Plugin page codes (2027-01-01); kept apart from the Block 25 list that its plan pins.
export const IW4M_PLUGIN_MESSAGES = Object.freeze({
  IW4M_PLUGIN_NAME_INVALID: ['Ungültiger Dateiname. Erlaubt sind .dll, .cs und .js mit einfachen Zeichen (Konfigurationen: .json).', 'Invalid file name. Allowed are .dll, .cs and .js with plain characters (configurations: .json).'],
  IW4M_PLUGIN_PATH_INVALID: ['Im Plugin-Pfad liegt eine Verknüpfung oder ein ungültiger Ordner.', 'The plugin path contains a link or an invalid folder.'],
  IW4M_PLUGIN_FILE_INVALID: ['Die Datei ist keine normale Datei oder zu groß.', 'The file is not a regular file or is too large.'],
  IW4M_PLUGIN_MISSING: ['Die Datei wurde nicht gefunden.', 'The file was not found.'],
  IW4M_PLUGIN_CHANGED: ['Die Datei hat sich inzwischen geändert. Liste neu laden.', 'The file changed in the meantime. Reload the list.'],
  IW4M_PLUGIN_EXISTS: ['Ein Plugin mit diesem Namen gibt es schon.', 'A plugin with this name already exists.'],
  IW4M_PLUGIN_FIXED: ['Dieses Plugin braucht IW4MAdmin selbst und lässt sich nicht ausschalten.', 'IW4MAdmin itself needs this plugin; it cannot be switched off.'],
  IW4M_PLUGIN_BUNDLED: ['Mitgelieferte Plugins lassen sich nur ausschalten, nicht entfernen.', 'Bundled plugins can only be switched off, not removed.'],
  IW4M_PLUGIN_CONFIG_INVALID: ['Die Konfiguration ist kein gültiges JSON oder zu groß.', 'The configuration is not valid JSON or is too large.'],
});

export function iw4mMessage(code, lang = 'en') {
  const entry = Object.hasOwn(IW4M_MESSAGES, code) ? IW4M_MESSAGES[code] : Object.hasOwn(IW4M_PLUGIN_MESSAGES, code) ? IW4M_PLUGIN_MESSAGES[code] : null;
  return entry ? entry[lang === 'de' ? 0 : 1] : String(code || '');
}
