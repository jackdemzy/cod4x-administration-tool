import { useEffect, useRef, useState } from 'react';

// Client join diagnosis: the backend returns codes and facts; the text is chosen here, so switching
// the UI language applies to a report already shown. Each entry is (detail) => [de, en].
// A client port to suggest that is not the server's own (PR #112 review).
const clientPort = port => (port === 28970 ? 28971 : 28970);
const owners = list => (list || []).map(owner => `${owner.name ? `${owner.name}.exe` : '?'} (PID ${owner.pid})`).join(', ');
const TEXTS = {
  JOIN_SERVER_RUNNING: () => ['Der Server läuft.', 'The server is running.'],
  JOIN_SERVER_STARTING: () => ['Der Server startet noch. Spieler können erst beitreten, wenn die Map geladen ist.', 'The server is still starting. Players can join once the map has loaded.'],
  JOIN_SERVER_NOT_RUNNING: d => [`Der Server läuft nicht (Status ${d.status}). Ohne laufenden Server kann niemand beitreten.${d.lastError ? ` Letzter Fehler: ${d.lastError}` : ''}`, `The server is not running (state ${d.status}). Nobody can join without a running server.${d.lastError ? ` Last error: ${d.lastError}` : ''}`],
  JOIN_NOT_CHECKED_STOPPED: () => ['Nur bei laufendem Server prüfbar.', 'Can only be checked while the server runs.'],
  JOIN_NOT_CHECKED: () => ['Nicht geprüft.', 'Not checked.'],
  JOIN_SERVER_ANSWERS: d => [`Der Server antwortet auf Abfragen (${d.latencyMs ?? '?'} ms, Map ${d.map || '?'}, ${d.clients ?? '?'}/${d.maxClients ?? '?'} Spieler).`, `The server answers queries (${d.latencyMs ?? '?'} ms, map ${d.map || '?'}, ${d.clients ?? '?'}/${d.maxClients ?? '?'} players).`],
  JOIN_SERVER_FULL: d => [`Der Server ist voll (${d.clients}/${d.maxClients}). Neue Spieler werden abgewiesen, bis ein Platz frei wird oder sv_maxclients steigt.`, `The server is full (${d.clients}/${d.maxClients}). New players are refused until a slot is free or sv_maxclients is raised.`],
  JOIN_SERVER_LOADING: () => ['Der Server antwortet noch nicht; er lädt vermutlich noch die Map.', 'The server does not answer yet; it is probably still loading the map.'],
  JOIN_SERVER_SILENT: () => ['Der Prozess läuft, aber der Server antwortet nicht auf seinem Port. Konsole prüfen: Häufig fehlt eine Datei oder der Port wurde nicht gebunden.', 'The process runs, but the server does not answer on its port. Check the console: often a file is missing or the port was not bound.'],
  // The bind probe uses IPv4 (0.0.0.0) only; an IPv6-only holder on :: is not seen (PR #112 review).
  JOIN_PORT_FREE: d => [`UDP-Port ${d.port} ist für IPv4 frei (IPv6 nicht geprüft).`, `UDP port ${d.port} is free for IPv4 (IPv6 not checked).`],
  JOIN_CORE_FILES_UNREADABLE: d => [`Einige Core-Dateien ließen sich nicht lesen${d.files?.length ? ` (${d.files.join(', ')})` : ''}${d.reason ? `: ${d.reason}` : ''}. Ob sie fehlen, ist unklar; Zugriffsrechte des Core-Ordners prüfen.`, `Some core files could not be read${d.files?.length ? ` (${d.files.join(', ')})` : ''}${d.reason ? `: ${d.reason}` : ''}. Whether they are missing is unknown; check the access rights of the core folder.`],
  JOIN_PORT_BUSY: d => [`UDP-Port ${d.port} ist belegt${d.owners.length ? ` von ${owners(d.owners)}` : ''}. Der Server kann so nicht starten: Programm beenden oder der Instanz einen anderen Port geben.`, `UDP port ${d.port} is in use${d.owners.length ? ` by ${owners(d.owners)}` : ''}. The server cannot start like this: close that program or give the instance another port.`],
  JOIN_PORT_HELD_BY_CLIENT: d => [`Das CoD4-Spiel (${owners(d.owners)}) belegt UDP-Port ${d.port}. Spiel schließen, Server starten und danach das Spiel wieder öffnen; CONTROL hält den Port dann frei.`, `The CoD4 game (${owners(d.owners)}) holds UDP port ${d.port}. Close the game, start the server, then open the game again; CONTROL then keeps the port free.`],
  JOIN_CLIENT_PORT_GUARDED: d => [`Port ${d.port} ist für den Server reserviert; ein später gestartetes Spiel weicht auf einen anderen Port aus.`, `Port ${d.port} is reserved for the server; a game started later moves to another port.`],
  JOIN_CLIENT_PORT_TAKEN: d => [`Ein anderes Programm${d.owners.length ? ` (${owners(d.owners)})` : ''} belegt 0.0.0.0:${d.port} neben dem Server. Die Antworten des Servers erreichen dann das Spiel nicht (Timeout beim Beitreten).${d.gameClient ? ` Es ist das CoD4-Spiel: Spiel schließen, Server neu starten, Spiel wieder öffnen, oder das Spiel mit +set net_port ${clientPort(d.port)} starten.` : ''}`, `Another program${d.owners.length ? ` (${owners(d.owners)})` : ''} holds 0.0.0.0:${d.port} next to the server. The server's replies then miss the game (join timeout).${d.gameClient ? ` It is the CoD4 game: close the game, restart the server, open the game again, or start the game with +set net_port ${clientPort(d.port)}.` : ''}`],
  JOIN_CLIENT_PORT_GUARD_FAILED: d => [`Die Reservierung von 0.0.0.0:${d.port} für den Server ist fehlgeschlagen, ${!d.ownersKnown ? 'der Halter des Ports ist nicht bekannt' : d.owners?.length ? `${owners(d.owners)} hält den Port auf einer bestimmten Adresse (nicht 0.0.0.0)` : 'ohne dass ein anderes Programm den Port hält'}. Ursache unklar; wenn ein Beitritt mit Timeout scheitert, Server neu starten.`, `Reserving 0.0.0.0:${d.port} for the server failed ${!d.ownersKnown ? 'and the holder of the port is not known' : d.owners?.length ? `while ${owners(d.owners)} holds the port on a specific address (not 0.0.0.0)` : 'although no other program holds the port'}. The cause is unclear; if joining times out, restart the server.`],
  JOIN_CLIENT_PORT_PENDING: d => [`Die Port-Reservierung für ${d.port} wird noch eingerichtet.`, `The port reservation for ${d.port} is still being set up.`],
  JOIN_PORT_UNVERIFIED: d => [`Ob der Server UDP-Port ${d.port} hält, ist noch nicht bestätigt: Er antwortet (noch) nicht.`, `Whether the server holds UDP port ${d.port} is not confirmed yet: it does not answer (yet).`],
  JOIN_PORT_OWNED: d => [`Der Server hält UDP-Port ${d.port}.`, `The server holds UDP port ${d.port}.`],
  JOIN_CORE_VERSION_OK: d => [`Core-Version ${d.version} (Build ${d.commit}) stimmt mit der Angabe überein.`, `Core version ${d.version} (build ${d.commit}) matches its label.`],
  JOIN_CORE_VERSION_MISMATCH: d => [`Der Core ist laut Datei CoD4x ${d.detected} (Build ${d.commit}), ist aber als ${d.label} eingetragen. Core mit der richtigen Version neu übernehmen.`, `The core file is CoD4x ${d.detected} (build ${d.commit}) but is labelled ${d.label}. Adopt the core again with the right version.`],
  JOIN_CORE_VERSION_UNREAD: d => [`Die Version im Core konnte nicht gelesen werden; eingetragen ist ${d.label}.`, `The version inside the core could not be read; the label is ${d.label}.`],
  JOIN_CORE_FILES_OK: () => ['Alle Zusatzdateien des Core-Pakets sind vorhanden.', 'All package files of the core are present.'],
  JOIN_CORE_FILES_MISSING: d => [`Im Core-Ordner fehlen Dateien aus dem CoD4x-Paket: ${d.missing.join(', ')}. Spieler bekommen dann Fehler beim Laden. Im Bereich „Core-Dateien“ die Paket-ZIP übernehmen.`, `Files from the CoD4x package are missing in the core folder: ${d.missing.join(', ')}. Players then get errors while loading. Import the package ZIP under "Core files".`],
  JOIN_LAUNCH_FILE_READ: () => ['Der Server hat die Startdatei mit den hinterlegten Zugangsdaten (RCON-Passwort, Master-Token, Join-Passwort) gelesen.', 'The server read the launch file with the stored credentials (RCON password, master token, join password).'],
  JOIN_LAUNCH_FILE_UNCONFIRMED: () => ['Der Server hat das Lesen der Startdatei nicht bestätigt. RCON-Passwort, Master-Token und Join-Passwort sind in diesem Lauf vielleicht nicht gesetzt (der Server kann dann offen sein). Server neu starten.', 'The server did not confirm reading the launch file. The RCON password, master token and join password may be unset in this run (the server may then be open). Restart the server.'],
  JOIN_LAUNCH_FILE_NOT_USED: () => ['Für diesen Lauf wurde keine Startdatei gebraucht oder es ist nichts darüber bekannt (z. B. nach einem Neustart von CONTROL).', 'No launch file was needed for this run, or nothing is known about it (for example after a restart of CONTROL).'],
  JOIN_NETWORK_PUBLIC: d => [`Öffentlich: Der Server nimmt Verbindungen von anderen Rechnern an (Port ${d.port}).`, `Public: the server accepts connections from other computers (port ${d.port}).`],
  JOIN_NETWORK_LOOPBACK: d => [`Nur lokal: Der Server ist an 127.0.0.1 gebunden. Nur Spieler auf diesem PC können beitreten (connect 127.0.0.1:${d.port}). Für LAN oder Internet die Netzwerkfreigabe unter „Master Server / Token“ auf öffentlich stellen.`, `Local only: the server is bound to 127.0.0.1. Only players on this PC can join (connect 127.0.0.1:${d.port}). For LAN or internet, set the network exposure under "Master server / token" to public.`],
  JOIN_FIREWALL_NOT_NEEDED: () => ['Bei lokaler Bindung nicht nötig.', 'Not needed with local binding.'],
  JOIN_FIREWALL_LINUX: d => [`Unter Linux nicht automatisch prüfbar. Eingehendes UDP ${d.port} in der Firewall (z. B. ufw allow ${d.port}/udp) und im Router freigeben.`, `Not checked automatically on Linux. Allow inbound UDP ${d.port} in the firewall (for example ufw allow ${d.port}/udp) and in the router.`],
  JOIN_FIREWALL_UNKNOWN: d => [`Die Windows-Firewall konnte nicht abgefragt werden. Eingehendes UDP ${d.port} für den Core freigeben.`, `The Windows firewall could not be queried. Allow inbound UDP ${d.port} for the core.`],
  JOIN_FIREWALL_OFF: d => [`Die Windows-Firewall ist für das aktuelle Netzwerkprofil aus${d.profiles?.length ? ` (${d.profiles.join(', ')})` : ''}.`, `The Windows firewall is off for the current network profile${d.profiles?.length ? ` (${d.profiles.join(', ')})` : ''}.`],
  JOIN_FIREWALL_BLOCKED: d => [`${d.rules} Sperrregel(n) der Windows-Firewall blockieren eingehendes UDP ${d.port} bzw. den Core im aktuellen Netzwerkprofil${d.profiles?.length ? ` (${d.profiles.join(', ')})` : ''}. Sperrregeln gehen Freigaben vor: Regel deaktivieren oder einschränken.`, `${d.rules} Windows firewall block rule(s) block inbound UDP ${d.port} or the core in the current network profile${d.profiles?.length ? ` (${d.profiles.join(', ')})` : ''}. Block rules win over allow rules: disable or narrow the rule.`],
  JOIN_FIREWALL_SCOPED_BLOCK: d => [`${d.rules} Sperrregel(n) der Windows-Firewall für UDP ${d.port} bzw. den Core gelten nur für bestimmte Adressen${d.profiles?.length ? ` (${d.profiles.join(', ')})` : ''}. Spieler aus diesen Adressbereichen werden blockiert; die Regel prüfen.`, `${d.rules} Windows firewall block rule(s) for UDP ${d.port} or the core apply to certain addresses only${d.profiles?.length ? ` (${d.profiles.join(', ')})` : ''}. Players from those ranges are blocked; check the rule.`],
  JOIN_FIREWALL_SCOPED_ALLOW: d => [`Die Freigabe(n) der Windows-Firewall für UDP ${d.port} bzw. den Core gelten nur für bestimmte Adressen${d.profiles?.length ? ` (${d.profiles.join(', ')})` : ''}. Spieler außerhalb dieser Bereiche werden blockiert; für alle Spieler die Remote-Adresse auf „Beliebig“ stellen.`, `The Windows firewall allow rule(s) for UDP ${d.port} or the core apply to certain addresses only${d.profiles?.length ? ` (${d.profiles.join(', ')})` : ''}. Players outside those ranges are blocked; set the remote address to "Any" to admit everyone.`],
  JOIN_FIREWALL_ALLOWED: d => [`Die Windows-Firewall hat ${d.rules} Freigaberegel(n) für eingehendes UDP ${d.port} bzw. den Core im aktuellen Netzwerkprofil${d.profiles?.length ? ` (${d.profiles.join(', ')})` : ''}.`, `The Windows firewall has ${d.rules} allow rule(s) for inbound UDP ${d.port} or the core in the current network profile${d.profiles?.length ? ` (${d.profiles.join(', ')})` : ''}.`],
  JOIN_PORT_CHECK_FAILED: d => [`Ob UDP ${d.port} frei ist, ließ sich nicht prüfen (${d.reason}). Ein anderes Programm ist damit nicht belegt; die Meldung beim Serverstart nennt den genauen Grund.`, `Could not check whether UDP ${d.port} is free (${d.reason}). This does not show that another program holds it; the message at server start gives the exact reason.`],
  JOIN_FIREWALL_INTERFACE_EXEMPT: d => [`Im Firewall-Profil ${d.profiles.join(', ')} sind einzelne Netzwerkadapter von der Firewall ausgenommen. Ob UDP ${d.port} durchkommt, hängt davon ab, über welchen Adapter die Spieler kommen; die Diagnose kann das nicht sicher sagen.`, `The firewall profile ${d.profiles.join(', ')} exempts some network adapters from the firewall. Whether UDP ${d.port} gets through depends on the adapter players arrive on; the diagnosis cannot tell for sure.`],
  JOIN_FIREWALL_RULES_IGNORED: d => [`Das Firewall-Profil ${d.profiles.join(', ')} blockiert alle eingehenden Verbindungen und ignoriert dabei auch Freigaberegeln. Spieler von außen erreichen UDP ${d.port} so nicht. In den Windows-Defender-Firewall-Einstellungen „Alle eingehenden Verbindungen blockieren“ für dieses Profil abschalten.`, `The firewall profile ${d.profiles.join(', ')} blocks all incoming connections and ignores allow rules as well. Players from outside cannot reach UDP ${d.port} this way. Turn off "Block all incoming connections" for this profile in the Windows Defender Firewall settings.`],
  JOIN_FIREWALL_DEFAULT_ALLOW: d => [`Das Firewall-Profil ${d.profiles.join(', ')} lässt eingehende Verbindungen standardmäßig zu, und keine Regel blockiert UDP ${d.port}.`, `The firewall profile ${d.profiles.join(', ')} allows incoming connections by default, and no rule blocks UDP ${d.port}.`],
  JOIN_FIREWALL_NO_RULE: d => [`Keine Windows-Firewall-Regel gibt im aktuellen Netzwerkprofil${d.profiles?.length ? ` (${d.profiles.join(', ')})` : ''} eingehendes UDP ${d.port} oder den Core frei. Spieler von außen werden dann blockiert. Regel anlegen, z. B. als Administrator: netsh advfirewall firewall add rule name="CoD4x ${d.port}" dir=in action=allow protocol=UDP localport=${d.port}`, `No Windows firewall rule allows inbound UDP ${d.port} or the core in the current network profile${d.profiles?.length ? ` (${d.profiles.join(', ')})` : ''}. Players from outside are then blocked. Add a rule, for example as administrator: netsh advfirewall firewall add rule name="CoD4x ${d.port}" dir=in action=allow protocol=UDP localport=${d.port}`],
  JOIN_MASTER_NOT_NEEDED: () => ['Bei lokaler Bindung nicht nötig.', 'Not needed with local binding.'],
  JOIN_MASTER_LISTED: d => [`In der Master-Liste gelistet und aktiv (geprüft ${d.checkedAt}): Der Server ist von außen erreichbar.`, `Listed on the master list and alive (checked ${d.checkedAt}): the server is reachable from outside.`],
  JOIN_MASTER_STALE: d => [`Die letzte Master-Listen-Prüfung ${d.checkedAt ? `(${d.checkedAt}) ` : ''}ist älter als 10 Minuten und bestätigt die Erreichbarkeit nicht mehr. „Master-Liste prüfen“ erneut ausführen.`, `The last master list check ${d.checkedAt ? `(${d.checkedAt}) ` : ''}is older than 10 minutes and no longer confirms reachability. Run "Check master list" again.`],
  JOIN_MASTER_NO_TOKEN: () => ['Kein Master-Token: Der Server erscheint nicht in der Serverliste. Spieler können trotzdem per connect <IP>:<Port> beitreten.', 'No master token: the server does not appear in the server list. Players can still join with connect <IP>:<port>.'],
  JOIN_MASTER_NOT_CONFIRMED: d => [`Erreichbarkeit von außen nicht bestätigt (Master-Status ${d.state}). Häufige Ursache: UDP ${d.port} ist im Router nicht an diesen PC weitergeleitet. „Master-Liste prüfen“ zeigt den aktuellen Stand.`, `Reachability from outside is not confirmed (master state ${d.state}). A common cause: UDP ${d.port} is not forwarded to this PC in the router. "Check master list" shows the current state.`],
};
const ICONS = { PASS: '✓', INFO: 'ℹ', WARN: '⚠', FAIL: '✗', SKIP: '–' };
const COLORS = { PASS: 'var(--accent,#4caf50)', INFO: 'var(--blue,#8ab4f8)', WARN: 'var(--warn,#f0b429)', FAIL: 'var(--danger,#ef5350)', SKIP: '#888' };
const LABELS = {
  'server-running': ['Server läuft', 'Server running'], 'server-answers': ['Server antwortet', 'Server answers'], port: ['UDP-Port', 'UDP port'],
  'core-version': ['Core-Version', 'Core version'], 'core-files': ['Core-Dateien', 'Core files'], 'launch-file': ['Startdatei', 'Launch file'],
  network: ['Netzwerk', 'Network'], firewall: ['Firewall', 'Firewall'], master: ['Master-Liste', 'Master list'],
};
const VERDICTS = { OK: ['Keine Ursache gefunden.', 'No cause found.'], WARNING: ['Hinweise gefunden.', 'Warnings found.'], PROBLEM: ['Ursache(n) gefunden.', 'Cause(s) found.'] };

export function describeJoinCheck(entry, de) {
  const text = TEXTS[entry.code];
  return text ? text(entry.detail || {})[de ? 0 : 1] : entry.code;
}

export function JoinDiagnosisReport({ diagnosis, de }) {
  if (!diagnosis) return null;
  return <div>
    <p role={diagnosis.verdict === 'PROBLEM' ? 'alert' : 'status'}><strong>{VERDICTS[diagnosis.verdict]?.[de ? 0 : 1] || diagnosis.verdict}</strong>
      {diagnosis.connect && <> · {de ? 'Beitreten mit' : 'Join with'} <code>connect {diagnosis.connect}</code></>}
      {' · '}{diagnosis.checkedAt}</p>
    <ul style={{ listStyle: 'none', paddingLeft: 0 }}>
      {diagnosis.checks.map(entry => <li key={entry.id} data-status={entry.status} style={{ marginBottom: 6 }}>
        <span aria-hidden="true" style={{ color: COLORS[entry.status], fontWeight: 700, marginRight: 6 }}>{ICONS[entry.status]}</span>
        <strong>{LABELS[entry.id]?.[de ? 0 : 1] || entry.id}</strong>: {describeJoinCheck(entry, de)}
      </li>)}
    </ul>
  </div>;
}

export function InstanceJoinDiagnosis({ instance, request, de }) {
  const [diagnosis, setDiagnosis] = useState(null), [busy, setBusy] = useState(false), [error, setError] = useState(''), [denied, setDenied] = useState(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  async function run() {
    setBusy(true); setError('');
    try {
      const response = await request(`/api/instances/${encodeURIComponent(instance.id)}/join-diagnosis`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      // Read-only roles see the panel but may not run the probes (server.manage, PR #112 review).
      if (response.status === 403) { if (mounted.current) setDenied(true); return; }
      const data = await response.json();
      if (!response.ok) throw new Error(data.code || data.error || `HTTP ${response.status}`);
      if (mounted.current) setDiagnosis(data.diagnosis);
    } catch (failure) { if (mounted.current) setError(failure.message); }
    finally { if (mounted.current) setBusy(false); }
  }
  return <details style={{ marginTop: 12 }}>
    <summary>{de ? 'Beitritts-Diagnose (Spieler kommen nicht rein)' : 'Join diagnosis (players cannot join)'}</summary>
    <p>{de ? 'Prüft Server, Port, Core, Startdatei, Netzwerk, Firewall und Master-Liste und erklärt, warum ein Beitritt scheitern kann. Es wird nichts geändert.' : 'Checks the server, port, core, launch file, network, firewall and master list and explains why joining may fail. Nothing is changed.'}</p>
    {denied && <p role="status">{de ? 'Für die Diagnose fehlt die Berechtigung „Serverinstanzen und Betriebssteuerung verwalten“ (server.manage).' : 'Running the diagnosis needs the permission "Manage server instances and operation" (server.manage).'}</p>}
    <button disabled={busy || denied} onClick={run}>{busy ? (de ? 'Prüfe …' : 'Checking …') : (de ? 'Diagnose starten' : 'Run diagnosis')}</button>
    {error && <p role="alert">{error}</p>}
    <JoinDiagnosisReport diagnosis={diagnosis} de={de}/>
  </details>;
}
