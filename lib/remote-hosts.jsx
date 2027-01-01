import { useCallback, useEffect, useRef, useState } from 'react';
import { DEFAULT_COD4X_VERSION } from './component-versions.mjs';
import { useDialogFocus } from './use-dialog-focus.mjs';
import { InstanceRconConsole } from './instance-rcon-console.jsx';
import { InstanceOnlinePlayers } from './instance-online-players.jsx';
import { InstanceCredentialEditor } from './instance-credential-editor.jsx';
import { InstanceB3Database } from './instance-b3-database.jsx';
import { InstanceB3Admin } from './instance-b3-admin.jsx';

// Panel for SSH hosts and the servers on them (Block 18). Rules of this file:
//  - there is no password login anywhere; the only secret fields are the private key (multi-line, uncontrolled) and,
//    for an encrypted key, its passphrase; both are cleared the moment the form is submitted and never kept in state
//  - a host key is trusted only after the operator ticked "I compared this fingerprint" for that exact value
//  - a changed host key is a stop message without a trust button
//  - server error text is never shown, only a fixed message and the code
const CODE = /^(?:REMOTE|VAULT|CREDENTIAL|INSTANCE|RECOVERY)_[A-Z0-9_]+$/;
const HEX64 = /^[0-9a-f]{64}$/;
const text = (de, german, english) => (de ? german : english);
const openSsh = base64 => `SHA256:${String(base64 || '').replace(/=+$/, '')}`;

const MESSAGES = {
  // Debug pass 4.18.31 (B6): these codes were shown raw.
  REMOTE_HOST_INVALID: ['Host-Angaben ungültig: ID (beginnt mit a-z, dann a-z, 0-9, -), Name, Hostname, Port 1–65535 und einen Benutzer außer root prüfen.', 'Invalid host details: check ID (starts with a-z, then a-z, 0-9, -), label, host name, port 1–65535 and a user other than root.'],
  REMOTE_INSTANCE_INVALID: ['Server-Angaben ungültig: ID, absoluter Pfad ohne „+“, „..“ oder Steuerzeichen, Core-Version und Ports prüfen.', 'Invalid server details: check ID, an absolute path without “+”, “..” or control characters, core version and ports.'],
  REMOTE_CREDENTIAL_MISSING: ['Für diesen Host ist im Tresor kein SSH-Schlüssel gespeichert.', 'No SSH key is stored in the vault for this host.'],
  REMOTE_HOST_KEY_UNVERIFIED: ['Der Host-Schlüssel ist noch nicht bestätigt.', 'The host key has not been confirmed yet.'],
  REMOTE_HOST_KEY_MISMATCH: ['Der Schlüssel des Servers stimmt nicht mit dem bestätigten Wert überein. Nichts wurde gespeichert.', 'The server key does not match the confirmed value. Nothing was saved.'],
  REMOTE_AUTH_FAILED: ['Anmeldung mit dem SSH-Schlüssel abgelehnt.', 'The server rejected the SSH key.'],
  REMOTE_CONNECT_FAILED: ['Keine Verbindung zum Server.', 'Could not connect to the server.'],
  REMOTE_TIMEOUT: ['Zeitüberschreitung.', 'Timed out.'],
  REMOTE_ROOT_BLOCKED: ['Verbindungen als root sind gesperrt.', 'Connections as root are blocked.'],
  REMOTE_ROOT_UNSAFE: ['Der Instanz-Ordner gehört nicht dem SSH-Benutzer oder andere dürfen darin schreiben.', 'The instance folder is not owned by the SSH user or others may write in it.'],
  VAULT_LOCKED: ['Der Zugangsdaten-Tresor ist gesperrt. Bitte zuerst entsperren.', 'The credential vault is locked. Unlock it first.'],
  REMOTE_RCON_UNSUPPORTED: ['RCON ist für Remote-Server nicht verfügbar.', 'RCON is not available for remote servers.'],
  REMOTE_B3_UNSUPPORTED: ['B3 ist für Remote-Server nicht verfügbar.', 'B3 is not available for remote servers.'],
  REMOTE_OPERATION_BUSY: ['Für diesen Server läuft bereits ein Vorgang.', 'An operation is already running for this server.'],
  REMOTE_CORE_INVALID: ['Die Core-Datei fehlt, heißt nicht „cod4x18_dedrun“ oder ihr SHA-256 stimmt nicht.', 'The core file is missing, is not named “cod4x18_dedrun” or its SHA-256 does not match.'],
  REMOTE_CORE_OUTSIDE_IMPORT: ['Die Core-Datei liegt nicht im Import-Ordner von CONTROL.', 'The core file is not inside the import folder of CONTROL.'],
  REMOTE_INSTANCE_RUNNING: ['Der Server läuft. Bitte zuerst stoppen.', 'The server is running. Stop it first.'],
  REMOTE_RECOVERY_BLOCKED: ['Der Zustand auf dem Server ist unklar. Es wurde nichts gestoppt oder entfernt.', 'The state on the server is unclear. Nothing was stopped or removed.'],
  INSTANCE_PROCESS_IDENTITY_BLOCKED: ['Auf dem Server gehört ein Prozess oder Container mit diesem Namen nicht zu dieser Instanz. Er wurde nicht angefasst.', 'A process or container with this name on the server does not belong to this instance. It was not touched.'],
  // Block 19: Docker
  REMOTE_DOCKER_UNAVAILABLE: ['Docker ist auf diesem Host für den SSH-Benutzer nicht erreichbar.', 'Docker cannot be reached by the SSH user on this host.'],
  REMOTE_DOCKER_NOT_CONFIRMED: ['Docker ist für diesen Host noch nicht bestätigt.', 'Docker has not been confirmed for this host yet.'],
  REMOTE_DOCKER_CONFIRMATION_REQUIRED: ['Für die docker-Gruppe muss das Bestätigungswort genau eingegeben werden.', 'For the docker group the confirmation word must be typed exactly.'],
  REMOTE_DOCKER_MODE_CHANGED: ['Der Host erreicht Docker jetzt anders als bestätigt (rootless oder docker-Gruppe). Bitte neu bestätigen.', 'The host now reaches Docker in another way than confirmed (rootless or docker group). Confirm it again.'],
  REMOTE_DOCKER_IMAGE_MISSING: ['Das Laufzeit-Image fehlt auf dem Host oder ist veraltet. Bitte das Image bauen.', 'The runtime image is missing on the host or outdated. Build the image.'],
  REMOTE_DOCKER_BUILD_FAILED: ['Das Image konnte nicht gebaut werden. Der Host braucht dafür Zugriff auf Docker Hub und die Debian-Paketquellen.', 'The image could not be built. The host needs access to Docker Hub and the Debian package mirrors for it.'],
  REMOTE_DOCKER_START_FAILED: ['Docker hat den Container nicht gestartet.', 'Docker did not start the container.'],
  REMOTE_DOCKER_CONTAINER_EXISTS: ['Ein laufender Container dieser Instanz ist CONTROL nicht bekannt. Er wurde nicht angefasst.', 'A running container of this instance is unknown to CONTROL. It was not touched.'],
  REMOTE_DOCKER_REMOVE_FAILED: ['Der gestoppte Container konnte nicht entfernt werden.', 'The stopped container could not be removed.'],
  REMOTE_DOCKER_NOT_INSTALLED: ['Auf diesem Host ist kein docker-Programm vorhanden. Es wurde nichts verändert.', 'There is no docker program on this host. Nothing was changed.'],
  REMOTE_DOCKER_IMAGE_MISMATCH: ['Der Container läuft nicht mit dem Image, das CONTROL gestartet hat. Er wurde nicht übernommen.', 'The container does not run the image CONTROL started. It was not adopted.'],
  REMOTE_DOCKER_INSPECT_FAILED: ['Docker hat keine verwertbare Antwort gegeben. Es wurde nichts verändert.', 'Docker gave no usable answer. Nothing was changed.'],
  REMOTE_DOCKER_PATH_UNSUPPORTED: ['Ein Pfad mit Komma oder Anführungszeichen kann nicht in einen Container eingebunden werden.', 'A path with a comma or a double quote cannot be mounted into a container.'],
  // Block 21
  RECOVERY_REQUIRED: ['Ein Core-Update ist gescheitert und konnte nicht zurückgerollt werden. Bitte „Core zurücksetzen“ ausführen; bis dahin startet der Server nicht.', 'A core update failed and could not be rolled back. Run “Reset core”; until then the server does not start.'],
  REMOTE_BACKUP_INVALID: ['Die Sicherung oder der aufbewahrte Core (.previous) passt nicht zu einer geprüften Sicherung. Es wurde nichts verändert.', 'The backup or the kept core (.previous) does not match a verified backup. Nothing was changed.'],
  REMOTE_DEPLOYMENT_CHANGE_FAILED: ['Die Betriebsart konnte nicht umgestellt werden. Die Instanz ist unverändert.', 'The deployment could not be changed. The instance is unchanged.'],
};

export function RemoteError({ de, code, presentedSha256, pinnedSha256, output }) {
  const safe = CODE.test(code || '') ? code : 'REMOTE_OPERATION_FAILED';
  if (safe === 'REMOTE_HOST_KEY_CHANGED') {
    return <div role="alert">
      <strong>{text(de, 'Verbindung gestoppt: Der Host-Schlüssel hat sich geändert.', 'Connection stopped: the host key has changed.')}</strong>
      <p>{text(de, 'Es wurde nichts gesendet. Das kann eine Neuinstallation des Servers sein, aber auch ein Angriff. Prüfe den Wert über einen zweiten Weg. Zum Ändern den Host entfernen und neu anlegen.', 'Nothing was sent. This can be a reinstalled server, but also an attack. Check the value through a second channel. To change it, remove the host and add it again.')}</p>
      {HEX64.test(pinnedSha256 || '') && <p>{text(de, 'Bestätigt: ', 'Pinned: ')}<code>{pinnedSha256}</code></p>}
      {HEX64.test(presentedSha256 || '') && <p>{text(de, 'Vom Server gezeigt: ', 'Presented by the server: ')}<code>{presentedSha256}</code></p>}
      <code>{safe}</code>
    </div>;
  }
  const message = MESSAGES[safe];
  const shown = ['REMOTE_DOCKER_BUILD_FAILED', 'REMOTE_START_FAILED'].includes(safe) && typeof output === 'string' && output ? output.slice(-4096) : null;
  return <div role="alert"><p>{message ? text(de, message[0], message[1]) : text(de, 'Vorgang fehlgeschlagen.', 'Operation failed.')} <code>{safe}</code></p>
    {shown && <><p>{text(de, 'Letzte Ausgabe von Docker:', 'Last output of Docker:')}</p><pre>{shown}</pre></>}</div>;
}

export function HostKeyDialog({ de, host, fingerprint, confirmed, onConfirm, onTrust, onCancel }) {
  const dialog = useDialogFocus(onCancel);
  return <div ref={dialog} tabIndex={-1} role="dialog" aria-label={text(de, 'Host-Schlüssel prüfen', 'Verify host key')} className="rl-dialog">
    <strong>{text(de, 'Host-Schlüssel von ', 'Host key of ')}{host.host || host.id}</strong>
    <p>{text(de, 'Beim ersten Kontakt wird nichts angemeldet und nichts gesendet. Vergleiche den Fingerabdruck mit dem Server (z. B. mit „ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub“ dort).', 'On first contact nothing is sent and nobody is logged in. Compare the fingerprint with the server (for example with “ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub” there).')}</p>
    <p>SHA-256 (hex): <code>{fingerprint.sha256Hex}</code></p>
    <p>OpenSSH: <code>{openSsh(fingerprint.sha256Base64)}</code></p>
    <label><input type="checkbox" checked={Boolean(confirmed)} onChange={event => onConfirm(event.target.checked)} /> {text(de, 'Ich habe diesen Fingerabdruck mit dem Server verglichen', 'I compared this fingerprint with the server')}</label>
    <div className="rl-actions">
      <button type="button" className="rl-primary" disabled={!confirmed} onClick={onTrust}>{text(de, 'Diesem Schlüssel vertrauen', 'Trust this key')}</button>
      <button type="button" onClick={onCancel}>{text(de, 'Abbrechen', 'Cancel')}</button>
    </div>
  </div>;
}

export function HostCredentialForm({ de, host, status, busy, onSave, onRemove }) {
  const key = useRef(null), passphrase = useRef(null);
  const clear = () => { if (key.current) key.current.value = ''; if (passphrase.current) passphrase.current.value = ''; };
  useEffect(() => clear, []);
  const configured = status?.ssh?.configured;
  const known = Boolean(status);
  function submit(event) {
    event.preventDefault();
    const privateKey = key.current?.value || '', pass = passphrase.current?.value || '';
    clear();
    onSave({ privateKey, ...(pass ? { passphrase: pass } : {}) });
  }
  return <form onSubmit={submit} className="rl-subcard">
    <label className="rl-field"><span>{text(de, 'SSH-Schlüssel (privat, OpenSSH oder PEM)', 'SSH private key (OpenSSH or PEM)')}</span>
      <textarea ref={key} rows={6} cols={64} spellCheck={false} autoComplete="off" required disabled={busy || !known} /></label>
    <label className="rl-field"><span>{text(de, 'Schlüssel-Passphrase (nur bei verschlüsseltem Schlüssel)', 'Key passphrase (only if the key is encrypted)')}</span><input ref={passphrase} type="password" autoComplete="off" maxLength={256} disabled={busy || !known} /></label>
    <span className="rl-tag"> {!known ? text(de, 'Status unbekannt', 'Status unknown') : configured ? text(de, 'Gespeichert', 'Stored') : text(de, 'Nicht eingerichtet', 'Not configured')}</span>
    <div className="rl-actions">
      <button type="submit" className="rl-primary" disabled={busy || !known}>{text(de, 'Verschlüsselt speichern', 'Save encrypted')}</button>
      <button type="button" disabled={busy || !known || configured !== true} onClick={() => window.confirm(text(de, 'Gespeicherten SSH-Schlüssel entfernen? Er kann nicht wiederhergestellt werden.', 'Remove the stored SSH key? It cannot be recovered.')) && onRemove()}>{text(de, 'Entfernen', 'Remove')}</button>
    </div>
  </form>;
}

// Block 19: how one host reaches Docker. `status` is the answer of GET /api/remote-hosts/<id>/docker.
// The docker group is root on the host: that is confirmed per host by typing the word, never by a tick.
export const DOCKER_CONFIRM_WORD = 'DOCKER_ROOT_EQUIVALENT';
const IMAGE_STATE = { PRESENT: ['Image bereit', 'Image ready'], MISSING: ['Image fehlt', 'Image missing'], OUTDATED: ['Image veraltet', 'Image outdated'] };
export function DockerHostLine({ de, status, busy, onConfirm, onBuild, onWithdraw = () => {} }) {
  const [word, setWord] = useState('');
  if (!status) return null;
  if (status.mode === 'NO_DOCKER') return <p>{text(de, 'Docker ist auf diesem Host für den SSH-Benutzer nicht verfügbar.', 'Docker is not available to the SSH user on this host.')}</p>;
  const rootful = status.mode === 'ROOTFUL';
  const image = IMAGE_STATE[status.image];
  return <div className="rl-docker">
    <span>Docker {status.version} — {rootful ? text(de, 'über die docker-Gruppe', 'through the docker group') : 'rootless'} — {status.confirmed ? text(de, 'bestätigt', 'confirmed') : text(de, 'nicht bestätigt', 'not confirmed')}{image ? <> — {text(de, image[0], image[1])}</> : null}</span>
    {rootful
      ? <p role={status.confirmed ? 'note' : 'alert'}>{text(de, 'Achtung: Die Mitgliedschaft in der docker-Gruppe ist auf diesem Host root-gleich. Wer diesen SSH-Schlüssel hat, kann über Docker alles auf dem Host lesen und ändern. Rootless Docker vermeidet das.', 'Warning: membership in the docker group is equivalent to root on this host. Whoever holds this SSH key can read and change everything on the host through Docker. Rootless Docker avoids this.')}</p>
      : <p role="note">{text(de, 'Hinweis: Mit rootless Docker sieht der Server je nach Netzwerk-Treiber nicht die echte Absender-Adresse der Spieler. IP-Bans und die Anzeige der Spieler-Adressen sind dann unzuverlässig.', 'Note: with rootless Docker the server may not see the real source address of players, depending on the network driver. IP bans and the shown player addresses are unreliable then.')}</p>}
    {!status.confirmed && <div>
      {rootful && <label>{text(de, 'Zum Bestätigen eintippen: ', 'Type to confirm: ')}<code>{DOCKER_CONFIRM_WORD}</code> <input type="text" value={word} onChange={event => setWord(event.target.value)} autoComplete="off" spellCheck={false} disabled={busy} /></label>}
      <button type="button" disabled={busy || (rootful && word !== DOCKER_CONFIRM_WORD)} onClick={() => { const typed = rootful ? word : null; setWord(''); onConfirm(typed); }}>{text(de, 'Docker für diesen Host bestätigen', 'Confirm Docker for this host')}</button>
    </div>}
    <button type="button" disabled={busy || !status.confirmed} onClick={() => onBuild()}>{text(de, 'Image bauen', 'Build image')}</button>
    {status.confirmed && <button type="button" disabled={busy} onClick={() => onWithdraw()}>{text(de, 'Bestätigung zurückziehen', 'Withdraw confirmation')}</button>}
  </div>;
}

const ACTIONS = [['start', 'Start', 'Start'], ['stop', 'Stop', 'Stop'], ['restart', 'Neustart', 'Restart']];
const SWITCHABLE = ['STOPPED', 'FAILED']; // the server refuses anything else; without a saved state nothing ran yet
export function RemoteInstanceRow({ de, entry, busy, onAction }) {
  const { instance, runtime } = entry;
  const docker = instance.deployment === 'docker';
  const stopped = !entry.error && (!runtime?.status || SWITCHABLE.includes(runtime.status)) && !runtime?.recoveryBlocked;
  return <li className="rl-instance">
    <strong>{instance.name}</strong> <code>{instance.id}</code> @ <code>{instance.hostId}</code>:{instance.port} — <span>{entry.error || runtime?.status || 'UNKNOWN'}</span>{runtime?.pid ? <span> (PID {runtime.pid})</span> : null}{runtime?.containerId ? <span> (Container {String(runtime.containerId).slice(0, 12)})</span> : null} <span>[{docker ? 'Docker' : text(de, 'nativ', 'native')}]</span>{runtime?.recoveryBlocked ? <span> ⚠ {text(de, 'Wiederherstellung nötig', 'recovery needed')}</span> : null}
    <div className="rl-actions">
      {ACTIONS.map(([id, german, english]) => <button key={id} type="button" disabled={busy} onClick={() => onAction(id, instance)}>{text(de, german, english)}</button>)}
      <button type="button" disabled={busy} onClick={() => onAction('logs', instance)}>Logs</button>
      <button type="button" disabled={busy} onClick={() => onAction('health', instance)}>Health</button>
      <button type="button" disabled={busy} onClick={() => onAction('config', instance)}>Config</button>
      <button type="button" disabled={busy} onClick={() => onAction('backup', instance)}>Backup</button>
      <button type="button" disabled={busy} onClick={() => onAction('backups', instance)}>{text(de, 'Backups', 'Restore list')}</button>
      <button type="button" disabled={busy || !stopped} onClick={() => onAction('core-rollback', instance)}>{text(de, 'Core zurücksetzen', 'Reset core')}</button>
      {runtime?.recoveryBlocked && <button type="button" disabled={busy} onClick={() => onAction('recover', instance)}>{text(de, 'Zustand klären (Recover)', 'Recover')}</button>}
      <button type="button" disabled={busy || !stopped} onClick={() => onAction(docker ? 'deployment-native' : 'deployment-docker', instance)}>{docker ? text(de, 'Auf nativ umstellen', 'Switch to native') : text(de, 'Auf Docker umstellen', 'Switch to Docker')}</button>
    </div>
    {docker && <p role="note">{text(de, 'Container: Von Docker veröffentlichte Ports umgehen ufw. Ist der Server öffentlich, schützt ufw diesen Port nicht; nutze die Firewall des Anbieters oder Regeln in der Kette DOCKER-USER. Der Container lauscht nur über IPv4.', 'Container: ports published by Docker bypass ufw. If the server is public, ufw does not protect this port; use the firewall of the provider or rules in the DOCKER-USER chain. The container listens on IPv4 only.')}</p>}
  </li>;
}

// Block 18b: everything of one remote server that goes through /api/remote-instances/<id>: the RCON and B3
// database passwords, the console and online players (running server only), B3 through its database.
export function RemoteInstanceTools({ de, entry, request }) {
  const { instance, runtime } = entry;
  const basePath = `/api/remote-instances/${encodeURIComponent(instance.id)}`;
  const view = { ...instance, runtime: runtime || { status: 'UNKNOWN' } };
  const running = runtime?.status === 'RUNNING' && Boolean(runtime.pid || runtime.containerId);
  return <div>
    <InstanceCredentialEditor instance={view} request={request} de={de} kinds={['rcon', 'b3db']} basePath={basePath} remote />
    {running ? <>
      <InstanceRconConsole instance={view} request={request} de={de} basePath={basePath} remote />
      <InstanceOnlinePlayers instance={view} request={request} de={de} basePath={basePath} />
    </> : <p>{text(de, 'Server starten, um RCON zu nutzen.', 'Start the server to use RCON.')}</p>}
    <InstanceB3Database instance={view} request={request} de={de} basePath={basePath} remote />
    <InstanceB3Admin instance={view} request={request} de={de} basePath={basePath} remote />
  </div>;
}

const EMPTY_HOST = { id: '', label: '', host: '', port: '22', username: '' };
const EMPTY_INSTALL = { id: '', name: '', hostId: '', port: '28960', remoteRoot: '', basePath: '', corePath: '', coreVersion: DEFAULT_COD4X_VERSION, expectedCoreSha256: '', deployment: 'native' };

export function RemoteHostsPanel({ de, request }) {
  const [hosts, setHosts] = useState([]), [instances, setInstances] = useState([]);
  const [busy, setBusy] = useState(false), [error, setError] = useState(null), [message, setMessage] = useState('');
  const [dialog, setDialog] = useState(null), [confirmed, setConfirmed] = useState(false);
  const [credentials, setCredentials] = useState({}), [output, setOutput] = useState(null), [docker, setDocker] = useState({}), [coreImportRoot, setCoreImportRoot] = useState(null);
  const [hostForm, setHostForm] = useState(EMPTY_HOST), [installForm, setInstallForm] = useState(EMPTY_INSTALL);
  const [configEdit, setConfigEdit] = useState(null);
  const mounted = useRef(true), working = useRef(false);
  useEffect(() => () => { mounted.current = false; }, []);

  const call = useCallback(async (route, method = 'GET', body) => {
    const response = await request(route, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.ok === false) throw Object.assign(new Error('remote call failed'), { code: data.code, presentedSha256: data.presentedSha256, pinnedSha256: data.pinnedSha256, output: data.output });
    return data;
  }, [request]);

  async function run(task) {
    if (working.current) return;
    working.current = true; setBusy(true); setError(null); setMessage('');
    try { await task(); }
    catch (failure) { if (mounted.current) setError({ code: failure.code, presentedSha256: failure.presentedSha256, pinnedSha256: failure.pinnedSha256, output: failure.output }); }
    finally { working.current = false; if (mounted.current) setBusy(false); }
  }
  const refresh = () => run(async () => {
    const [h, i] = await Promise.all([call('/api/remote-hosts'), call('/api/remote-instances')]);
    if (!mounted.current) return;
    setHosts(h.hosts || []); setInstances(i.instances || []); setCoreImportRoot(typeof i.coreImportRoot === 'string' ? i.coreImportRoot : null);
  });

  const addHost = event => { event.preventDefault(); run(async () => {
    await call('/api/remote-hosts', 'POST', { ...hostForm, port: Number(hostForm.port) });
    setHostForm(EMPTY_HOST); setMessage(text(de, 'Host angelegt. Als Nächstes den Host-Schlüssel prüfen.', 'Host added. Next, verify the host key.'));
    const h = await call('/api/remote-hosts'); setHosts(h.hosts || []);
  }); };
  const probe = host => run(async () => {
    const { fingerprint } = await call(`/api/remote-hosts/${encodeURIComponent(host.id)}/hostkey/probe`, 'POST', {});
    setConfirmed(false); setDialog({ host, fingerprint });
  });
  const trust = () => run(async () => {
    // exactly the value that was shown and ticked, never a fresh one
    await call(`/api/remote-hosts/${encodeURIComponent(dialog.host.id)}/hostkey/trust`, 'POST', { expectedSha256: dialog.fingerprint.sha256Hex });
    setDialog(null); setConfirmed(false); setMessage(text(de, 'Host-Schlüssel bestätigt.', 'Host key confirmed.'));
    const h = await call('/api/remote-hosts'); setHosts(h.hosts || []);
  });
  const removeHost = host => run(async () => { await call(`/api/remote-hosts/${encodeURIComponent(host.id)}`, 'DELETE'); setHosts((await call('/api/remote-hosts')).hosts || []); });
  const loadCredentials = host => run(async () => { const data = await call(`/api/remote-hosts/${encodeURIComponent(host.id)}/credentials`); setCredentials(old => ({ ...old, [host.id]: data.credentials })); });
  const saveKey = (host, body) => run(async () => {
    const status = credentials[host.id];
    await call(`/api/remote-hosts/${encodeURIComponent(host.id)}/credentials/ssh`, 'POST', { expectedSha256: status.sha256, ...body });
    setMessage(text(de, 'Schlüssel verschlüsselt gespeichert.', 'Key saved encrypted.'));
    const data = await call(`/api/remote-hosts/${encodeURIComponent(host.id)}/credentials`); setCredentials(old => ({ ...old, [host.id]: data.credentials }));
  });
  const removeKey = host => run(async () => {
    await call(`/api/remote-hosts/${encodeURIComponent(host.id)}/credentials/ssh/remove`, 'POST', { expectedSha256: credentials[host.id].sha256 });
    const data = await call(`/api/remote-hosts/${encodeURIComponent(host.id)}/credentials`); setCredentials(old => ({ ...old, [host.id]: data.credentials }));
  });
  const dockerRoute = host => `/api/remote-hosts/${encodeURIComponent(host.id)}/docker`;
  const showDocker = async host => { const data = await call(dockerRoute(host)); setDocker(old => ({ ...old, [host.id]: data.docker })); };
  const loadDocker = host => run(() => showDocker(host));
  const confirmDocker = (host, confirm) => run(async () => {
    await call(`${dockerRoute(host)}/confirm`, 'POST', { confirm });
    setMessage(text(de, 'Docker für diesen Host bestätigt.', 'Docker confirmed for this host.'));
    setHosts((await call('/api/remote-hosts')).hosts || []); await showDocker(host);
  });
  const withdrawDocker = host => run(async () => {
    await call(`${dockerRoute(host)}/confirm`, 'DELETE');
    setMessage(text(de, 'Docker-Bestätigung für diesen Host zurückgezogen. Docker-Server auf diesem Host starten erst nach einer neuen Bestätigung wieder.', 'Docker confirmation for this host withdrawn. Docker servers on this host start again only after a new confirmation.'));
    setHosts((await call('/api/remote-hosts')).hosts || []); await showDocker(host);
  });
  const buildImage = host => run(async () => {
    setMessage(text(de, 'Image wird gebaut. Das kann einige Minuten dauern.', 'Building the image. This can take a few minutes.'));
    await call(`${dockerRoute(host)}/image`, 'POST', {});
    setMessage(text(de, 'Image gebaut.', 'Image built.')); await showDocker(host);
  });
  const install = event => { event.preventDefault(); run(async () => {
    await call('/api/remote-instances', 'POST', { ...installForm, port: Number(installForm.port) });
    setInstallForm(EMPTY_INSTALL); setMessage(text(de, 'Server installiert.', 'Server installed.'));
    setInstances((await call('/api/remote-instances')).instances || []);
  }); };
  const instanceAction = (action, instance) => run(async () => {
    const base = `/api/remote-instances/${encodeURIComponent(instance.id)}`;
    setOutput(null); setConfigEdit(null);
    if (action === 'deployment-docker' || action === 'deployment-native') {
      await call(`${base}/deployment`, 'POST', { deployment: action.slice('deployment-'.length) });
      setMessage(text(de, 'Betriebsart umgestellt. Der Server ist gestoppt und startet beim nächsten Start in der neuen Betriebsart.', 'Deployment changed. The server is stopped and uses the new deployment at the next start.'));
      setInstances((await call('/api/remote-instances')).instances || []);
    } else if (action === 'core-rollback') {
      if (!window.confirm(text(de, 'Den aufbewahrten vorherigen Core wieder einsetzen? Der Server muss gestoppt sein.', 'Put the kept previous core back? The server must be stopped.'))) return;
      const { core } = await call(`${base}/core/rollback`, 'POST', {});
      setMessage(text(de, `Core zurückgesetzt auf Version ${core.version}.`, `Core reset to version ${core.version}.`));
      setInstances((await call('/api/remote-instances')).instances || []);
    } else if (['start', 'stop', 'restart', 'recover'].includes(action)) {
      await call(`${base}/${action}`, 'POST', {});
      setInstances((await call('/api/remote-instances')).instances || []);
    } else if (action === 'logs') setOutput({ kind: 'logs', instance, data: (await call(`${base}/logs`)).logs });
    else if (action === 'health') setOutput({ kind: 'health', instance, data: (await call(`${base}/health`)).health });
    else if (action === 'config') { const configuration = (await call(`${base}/config`)).configuration; setConfigEdit({ instance, text: configuration.text, saved: configuration.text, sha256: configuration.sha256 }); }
    else if (action === 'backup') { const backup = (await call(`${base}/backups`, 'POST', {})).backup; setMessage(text(de, 'Backup erstellt: ', 'Backup created: ') + backup.backupId); }
    else if (action === 'backups') setOutput({ kind: 'backups', instance, data: (await call(`${base}/backups`)).backups });
  });
  const restore = (instance, backupId) => run(async () => {
    await call(`/api/remote-instances/${encodeURIComponent(instance.id)}/backups/${encodeURIComponent(backupId)}/restore`, 'POST', {});
    setMessage(text(de, 'Backup wiederhergestellt (server.cfg).', 'Backup restored (server.cfg).'));
  });
  const saveConfig = () => run(async () => {
    const saved = (await call(`/api/remote-instances/${encodeURIComponent(configEdit.instance.id)}/config`, 'PUT', { text: configEdit.text, expectedSha256: configEdit.sha256 })).configuration;
    setConfigEdit(old => ({ ...old, saved: configEdit.text, sha256: saved.sha256 })); setMessage(text(de, 'Konfiguration gespeichert.', 'Configuration saved.'));
  });

  // 4.18.31: same look as the other pages: cards, field grid and buttons through the classes of
  // .remote-linux in src/styles.css. Texts, fields and actions are unchanged.
  return <section className="rl-panel">
    <div className="rl-card">
      <div className="rl-card-title">{text(de, 'Verbindung', 'Connection')}</div>
      <p role="note" className="rl-note">{text(de, 'B3 startet CONTROL für Remote-Server nicht: B3 läuft auf dem Server, CONTROL verwaltet nur seine Datenbank. RCON läuft über SSH (auf dem Server wird python3 gebraucht).', 'CONTROL does not start B3 for remote servers: B3 runs on the server, CONTROL only manages its database. RCON runs over SSH (python3 is needed on the server).')}</p>
      <p className="rl-text">{text(de, 'Die Verbindung läuft über SSH mit Schlüssel. Es gibt keinen Passwort-Login und keinen Agenten. Der SSH-Schlüssel liegt nur im verschlüsselten Tresor.', 'The connection uses SSH with a key. There is no password login and no agent. The key lives only in the encrypted vault.')}</p>
      <div className="rl-actions"><button type="button" className="rl-primary" disabled={busy} onClick={refresh}>{text(de, 'Laden / aktualisieren', 'Load / refresh')}</button></div>
      {error && <div role="alert" className="rl-error"><RemoteError de={de} {...error} /></div>}
      {message && <p role="status" className="rl-status">{message}</p>}
    </div>

    <div className="rl-card">
      <div className="rl-card-title">{text(de, 'Hosts', 'Hosts')}</div>
      <form onSubmit={addHost}>
        <div className="rl-grid">
          {[['id', 'ID', 'ID'], ['label', 'Bezeichnung', 'Label'], ['host', 'Host / IP', 'Host / IP'], ['port', 'Port', 'Port'], ['username', 'Benutzer (nicht root)', 'User (not root)']].map(([field, german, english]) =>
            <label key={field} className="rl-field"><span>{text(de, german, english)}</span><input type="text" value={hostForm[field]} onChange={event => setHostForm({ ...hostForm, [field]: event.target.value })} required disabled={busy} autoComplete="off" /></label>)}
        </div>
        <div className="rl-actions"><button type="submit" className="rl-primary" disabled={busy}>{text(de, 'Host anlegen', 'Add host')}</button></div>
      </form>
      {dialog && <HostKeyDialog de={de} host={dialog.host} fingerprint={dialog.fingerprint} confirmed={confirmed} onConfirm={setConfirmed} onTrust={trust} onCancel={() => { setDialog(null); setConfirmed(false); }} />}
      {hosts.length === 0 ? <p className="rl-empty">{text(de, 'Noch keine Hosts geladen.', 'No hosts loaded yet.')}</p> : <ul className="rl-list">{hosts.map(host => <li key={host.id} className="rl-item">
        <div className="rl-item-head"><strong>{host.label}</strong> <code>{host.username}@{host.host}:{host.port}</code> {host.hostKeySha256 ? <span className="rl-tag rl-ok">{text(de, 'Schlüssel bestätigt', 'key pinned')} <code>{host.hostKeySha256.slice(0, 16)}…</code></span> : <span className="rl-tag rl-warn">{text(de, 'Schlüssel nicht bestätigt', 'key not confirmed')}</span>}</div>
        <div className="rl-actions">
          {!host.hostKeySha256 && <button type="button" disabled={busy} onClick={() => probe(host)}>{text(de, 'Host-Schlüssel prüfen', 'Verify host key')}</button>}
          <button type="button" disabled={busy} onClick={() => loadCredentials(host)}>{text(de, 'SSH-Schlüssel-Status', 'SSH key status')}</button>
          <button type="button" disabled={busy} onClick={() => loadDocker(host)}>{text(de, 'Docker-Status', 'Docker status')}</button>
          <button type="button" className="rl-danger" disabled={busy} onClick={() => window.confirm(text(de, `Host ${host.id} entfernen?`, `Remove host ${host.id}?`)) && removeHost(host)}>{text(de, 'Host entfernen', 'Remove host')}</button>
        </div>
        {credentials[host.id] && <HostCredentialForm de={de} host={host} status={credentials[host.id]} busy={busy} onSave={body => saveKey(host, body)} onRemove={() => removeKey(host)} />}
        <DockerHostLine de={de} status={docker[host.id]} busy={busy} onConfirm={word => confirmDocker(host, word)} onBuild={() => buildImage(host)} onWithdraw={() => withdrawDocker(host)} />
      </li>)}</ul>}
    </div>

    <div className="rl-card">
      <div className="rl-card-title">{text(de, 'Server auf Hosts', 'Servers on hosts')}</div>
      {instances.length === 0 ? <p className="rl-empty">{text(de, 'Noch keine Server geladen.', 'No servers loaded yet.')}</p> : <ul className="rl-list">{instances.map(entry => <li key={entry.instance.id} className="rl-item" style={{ listStyle: 'none' }}><ul className="rl-list"><RemoteInstanceRow de={de} entry={entry} busy={busy} onAction={instanceAction} /></ul><RemoteInstanceTools de={de} entry={entry} request={request} /></li>)}</ul>}
      {output?.kind === 'logs' && <div className="rl-output"><h5>Logs {output.instance.id}</h5><pre>{output.data.stdout}</pre><pre>{output.data.stderr}</pre><pre>{output.data.console}</pre></div>}
      {output?.kind === 'health' && <div className="rl-output"><h5>Health {output.instance.id}</h5><pre>{JSON.stringify(output.data, null, 2)}</pre></div>}
      {output?.kind === 'backups' && <div className="rl-output"><h5>Backups {output.instance.id}</h5><ul className="rl-list">{output.data.map(backup => <li key={backup.backupId} className="rl-row"><code>{backup.backupId}</code> {backup.invalid ? text(de, '(ungültig)', '(invalid)') : backup.createdAt} {backup.action ? <span>[{backup.action}]</span> : null} <button type="button" disabled={busy || backup.invalid} onClick={() => restore(output.instance, backup.backupId)}>{text(de, 'Wiederherstellen', 'Restore')}</button></li>)}</ul></div>}
      {configEdit && <div className="rl-output" data-unsaved={configEdit.text !== configEdit.saved || undefined}><h5>server.cfg {configEdit.instance.id}</h5>
        <textarea rows={14} cols={72} spellCheck={false} value={configEdit.text} onChange={event => setConfigEdit({ ...configEdit, text: event.target.value })} disabled={busy} />
        <div className="rl-actions"><button type="button" className="rl-primary" disabled={busy} onClick={saveConfig}>{text(de, 'Speichern (Server muss gestoppt sein)', 'Save (server must be stopped)')}</button></div></div>}
    </div>

    <div className="rl-card">
      <div className="rl-card-title">{text(de, 'Server installieren', 'Install a server')}</div>
      <p className="rl-text">{text(de, 'Das BaseGame muss auf dem Server schon vorhanden sein (nur gelesen). Hochgeladen werden nur der CoD4x-Linux-Core (Datei „cod4x18_dedrun“ auf diesem PC, SHA-256 bestätigen) und das Instanzverzeichnis.', 'The base game must already exist on the server (read only). Only the CoD4x Linux core (file “cod4x18_dedrun” on this PC, confirm its SHA-256) and the instance directory are uploaded.')}</p>
      <p className="rl-text">{text(de, 'Die Core-Datei wird nur aus dem Import-Ordner von CONTROL gelesen. Lege „cod4x18_dedrun“ dort ab (Unterordner sind erlaubt, z. B. „21.3/cod4x18_dedrun“) und gib den Namen relativ zu diesem Ordner an.', 'The core file is read from the import folder of CONTROL only. Put “cod4x18_dedrun” there (subfolders are allowed, for example “21.3/cod4x18_dedrun”) and give its name relative to that folder.')} {coreImportRoot ? <code>{coreImportRoot}</code> : text(de, '(Ordner wird nach „Laden / aktualisieren“ angezeigt)', '(the folder is shown after “Load / refresh”)')}</p>
      <form onSubmit={install}>
        <div className="rl-grid">
          {[['id', 'ID', 'ID'], ['name', 'Name', 'Name'], ['hostId', 'Host-ID', 'Host ID'], ['port', 'Server-Port', 'Server port'], ['remoteRoot', 'Zielverzeichnis (Server)', 'Target directory (server)'], ['basePath', 'BaseGame-Pfad (Server)', 'Base game path (server)'], ['corePath', 'Core-Datei: Name oder Pfad im Import-Ordner', 'Core file name or path inside the import folder'], ['coreVersion', 'Core-Version', 'Core version'], ['expectedCoreSha256', 'Core SHA-256', 'Core SHA-256']].map(([field, german, english]) =>
            <label key={field} className="rl-field"><span>{text(de, german, english)}</span><input type="text" value={installForm[field]} onChange={event => setInstallForm({ ...installForm, [field]: event.target.value })} required disabled={busy} autoComplete="off" /></label>)}
          <label className="rl-field"><span>{text(de, 'Betriebsart', 'Deployment')}</span><select value={installForm.deployment} onChange={event => setInstallForm({ ...installForm, deployment: event.target.value })} disabled={busy}>
            <option value="native">{text(de, 'Nativ (Prozess auf dem Host)', 'Native (process on the host)')}</option>
            <option value="docker">{text(de, 'Docker (Container auf dem Host)', 'Docker (container on the host)')}</option>
          </select></label>
        </div>
        <p className="rl-note">{text(de, 'Docker braucht einen Host, auf dem Docker bestätigt und das Image gebaut wurde (Schaltfläche „Docker-Status“ beim Host).', 'Docker needs a host where Docker was confirmed and the image was built (button “Docker status” at the host).')}</p>
        <div className="rl-actions"><button type="submit" className="rl-primary" disabled={busy}>{text(de, 'Installieren', 'Install')}</button></div>
      </form>
    </div>
  </section>;
}
