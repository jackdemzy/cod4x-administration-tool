import { useEffect, useRef, useState } from 'react';
import { sharedCredentialWarning } from './credential-warnings.mjs';

// Only invalidation callbacks live here, never credentials or passphrases.
const editors = new Set();
const KINDS = ['rcon', 'master', 'join', 'b3db'];
// Plugin access is an address plus a key, stored as one value.
const PAIR_KINDS = ['sourcebans', 'neho'];
const ERROR_CODES = new Set(['VAULT_LOCKED', 'VAULT_CONFLICT', 'VAULT_EXISTS', 'VAULT_OPERATION_BUSY', 'VAULT_UNLOCK_FAILED',
  'VAULT_PASSPHRASE_INVALID', 'VAULT_PASSPHRASE_MISMATCH', 'VAULT_PASSPHRASE_UNCHANGED', 'CREDENTIAL_INVALID', 'INSTANCE_RUNTIME_BUSY', 'INSTANCE_OPERATION_BUSY']);

// Block 18b: kinds and basePath for remote servers (rcon and b3db under /api/remote-instances/<id>).
export function InstanceCredentialEditor({ instance, request, de, kinds = KINDS, basePath = null, remote = false, title = null }) {
  const [credentials, setCredentials] = useState(null), [busy, setBusy] = useState(false);
  const [error, setError] = useState(''), [message, setMessage] = useState('');
  const mounted = useRef(true), operation = useRef(false), passphrase = useRef(null), confirmation = useRef(null);
  // Issue #67 (A2-7): fields of the passphrase change (uncontrolled, cleared on submit like the others).
  const rekeyCurrent = useRef(null), rekeyNew = useRef(null), rekeyRepeat = useRef(null);
  const secrets = useRef({}), invalidation = useRef(null);
  const revision = useRef(0);
  const active = Boolean(instance.runtime?.pid || instance.runtime?.recoveryBlocked || ['STARTING', 'RUNNING', 'STOPPING'].includes(instance.runtime?.status));
  const unlocked = credentials?.initialized === true && credentials.locked === false;
  const labels = { rcon: 'RCON', master: de ? 'Master-Token' : 'Master token', join: de ? 'Join-Passwort' : 'Join password', b3db: de ? 'B3-Datenbank-Passwort' : 'B3 database password',
    sourcebans: de ? 'SourceBans-Schlüssel' : 'SourceBans key', neho: de ? 'Screenshot-Upload-Schlüssel' : 'Screenshot upload key' };
  const urlLabels = { sourcebans: de ? 'SourceBans-Adresse' : 'SourceBans address', neho: de ? 'Screenshot-Upload-Adresse' : 'Screenshot upload address' };
  const pairOnly = kinds.every(kind => PAIR_KINDS.includes(kind));
  function clearInputs() {
    if (passphrase.current) passphrase.current.value = '';
    if (confirmation.current) confirmation.current.value = '';
    for (const input of [rekeyCurrent, rekeyNew, rekeyRepeat]) if (input.current) input.current.value = '';
    for (const input of Object.values(secrets.current)) if (input) input.value = '';
  }
  useEffect(() => {
    mounted.current = true;
    ++revision.current;
    clearInputs(); setCredentials(null);
    const invalidate = () => {
      ++revision.current;
      clearInputs(); setCredentials(null); setError('');
      setMessage(de ? 'Tresor wurde geändert. Status bitte neu laden.' : 'Vault changed. Please refresh the status.');
    };
    invalidation.current = invalidate; editors.add(invalidate);
    return () => { mounted.current = false; ++revision.current; clearInputs(); editors.delete(invalidate); };
  }, [de, instance.id, instance.createdAt]);
  async function call(route, body) {
    const response = await request(route, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined });
    const data = await response.json();
    if (!response.ok) throw Object.assign(new Error('Credential operation failed'), { code: ERROR_CODES.has(data.code) ? data.code : 'CREDENTIAL_OPERATION_FAILED' });
    return data;
  }
  const route = `${basePath || `/api/instances/${encodeURIComponent(instance.id)}`}/credentials`;
  async function action(kind, credentialKind) {
    if (operation.current) return;
    operation.current = true; setBusy(true); setError(''); setMessage('');
    const generation = revision.current;
    // Uncontrolled password inputs are cleared immediately on submission. No
    // secret is placed in React state, localStorage, diagnostics or a message.
    let value = kind === 'initialize' || kind === 'unlock' ? passphrase.current?.value : kind === 'rekey' ? rekeyCurrent.current?.value : secrets.current[credentialKind]?.value;
    let newValue = kind === 'rekey' ? rekeyNew.current?.value : null;
    // Debug phase (4.18.31): the vault passphrase cannot be recovered, so a new vault asks for it twice.
    const confirmed = kind === 'initialize' ? value === confirmation.current?.value : kind === 'rekey' ? newValue === rekeyRepeat.current?.value : true;
    if (kind === 'save' && PAIR_KINDS.includes(credentialKind)) value = JSON.stringify({ url: secrets.current[`${credentialKind}Url`]?.value, key: value });
    clearInputs();
    try {
      if (!confirmed) throw Object.assign(new Error('Passphrases differ'), { code: 'VAULT_PASSPHRASE_MISMATCH' });
      if (kind !== 'load') {
        if (['initialize', 'unlock'].includes(kind)) await call(`/api/credentials/vault/${kind}`, { passphrase: value });
        // A new vault is unlocked with the same passphrase right away instead of asking for it a third time.
        if (kind === 'initialize') await call('/api/credentials/vault/unlock', { passphrase: value });
        else if (kind === 'lock') await call('/api/credentials/vault/lock', {});
        else if (kind === 'rekey') {
          if (!unlocked || !credentials.sha256) throw Object.assign(new Error('Credential operation blocked'), { code: 'VAULT_LOCKED' });
          await call('/api/credentials/vault/passphrase', { passphrase: value, newPassphrase: newValue, expectedSha256: credentials.sha256 });
        }
        // Audit 4.18.31 debug pass (B1): an unlock is complete here; it used to fall into the save
        // branch below, which refused with VAULT_LOCKED although the vault had just been unlocked.
        else if (kind !== 'unlock') {
          if (!unlocked || (active && credentialKind !== 'b3db') || !credentials.sha256) throw Object.assign(new Error('Credential operation blocked'), { code: unlocked ? 'INSTANCE_RUNTIME_BUSY' : 'VAULT_LOCKED' });
          const body = { expectedSha256: credentials.sha256 };
          if (kind === 'save') body.value = value;
          await call(`${route}/${credentialKind}${kind === 'remove' ? '/remove' : ''}`, body);
          delete body.value;
        }
        value = null; newValue = null;
        for (const editor of editors) if (editor !== invalidation.current) editor();
      }
      const current = (await call(route)).credentials;
      if (!mounted.current || generation !== revision.current) return;
      setCredentials(current);
      if ((kind === 'save' || kind === 'remove') && credentialKind === 'b3db') setMessage(de ? 'Verschlüsselt gespeichert. Die B3-Datenbank bitte erneut testen.' : 'Encrypted and saved. Please test the B3 database again.');
      else if (kind === 'save' || kind === 'remove') setMessage(de ? 'Verschlüsselt gespeichert und geprüft. Noch nicht im Server aktiv.' : 'Encrypted, saved and verified. Not active in the server yet.');
      else if (kind === 'initialize') setMessage(de ? 'Tresor angelegt und entsperrt.' : 'Vault created and unlocked.');
      else if (kind === 'unlock') setMessage(de ? 'Tresor entsperrt.' : 'Vault unlocked.');
      else if (kind === 'lock') setMessage(de ? 'Tresor gesperrt.' : 'Vault locked.');
      else if (kind === 'rekey') setMessage(de ? 'Entsperrpasswort geändert. Der Tresor ist neu verschlüsselt, alte Sicherungen sind gelöscht.' : 'Unlock passphrase changed. The vault is re-encrypted and old backups are deleted.');
    } catch (failure) {
      if (mounted.current) {
        const code = ERROR_CODES.has(failure.code) ? failure.code : 'CREDENTIAL_OPERATION_FAILED';
        // Debug pass (B4): a refused passphrase changed nothing, so the status stays and the field stays usable.
        const unchanged = ['VAULT_PASSPHRASE_MISMATCH', 'VAULT_UNLOCK_FAILED', 'VAULT_PASSPHRASE_INVALID', 'VAULT_PASSPHRASE_UNCHANGED'].includes(code);
        if (!unchanged) setCredentials(null); // nothing was sent: the status is still right
        setError(code === 'VAULT_PASSPHRASE_MISMATCH' ? (kind === 'rekey' ? (de ? 'Die beiden neuen Passwörter stimmen nicht überein. Nichts wurde geändert.' : 'The two new passphrases do not match. Nothing was changed.') : (de ? 'Die beiden Passwörter stimmen nicht überein. Nichts wurde angelegt.' : 'The two passphrases do not match. Nothing was created.'))
          : code === 'VAULT_UNLOCK_FAILED' ? (kind === 'rekey' ? (de ? 'Das aktuelle Entsperrpasswort ist falsch. Nichts wurde geändert.' : 'The current unlock passphrase is wrong. Nothing was changed.') : (de ? 'Falsches Entsperrpasswort. Der Tresor bleibt gesperrt.' : 'Wrong unlock passphrase. The vault stays locked.'))
          : code === 'VAULT_PASSPHRASE_UNCHANGED' ? (de ? 'Das neue Entsperrpasswort ist dasselbe wie das aktuelle.' : 'The new unlock passphrase is the same as the current one.')
          : code === 'VAULT_PASSPHRASE_INVALID' ? (de ? 'Das Entsperrpasswort muss 12 bis 1024 Zeichen lang sein.' : 'The unlock passphrase must be 12 to 1024 characters long.')
          : (de ? 'Vorgang nicht bestätigt. Status neu laden. ' : 'Operation not confirmed. Refresh status. ') + code);
      }
    } finally {
      value = null; newValue = null; clearInputs(); operation.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  function submit(event, kind, credentialKind) { event.preventDefault(); void action(kind, credentialKind); }
  // The status is loaded when the section is opened, so it never starts at "Status unknown".
  return <details style={{ marginTop: 12 }} onToggle={event => { if (event.currentTarget.open && !credentials && !operation.current) void action('load'); }}>
    <summary>{title || (de ? 'Zugangsdaten – verschlüsselter Tresor' : 'Credentials – encrypted vault')}</summary>
    {pairOnly ? <p>{de ? 'Diese Plugins laden nur mit Adresse und Schlüssel. Beides wird verschlüsselt gespeichert und beim nächsten Start übergeben, wenn das Plugin aktiviert und der Tresor entsperrt ist.' : 'These plugins only load with an address and a key. Both are stored encrypted and passed on at the next start when the plugin is enabled and the vault is unlocked.'}</p> : remote ? <p>{de ? 'Das RCON-Passwort geht beim nächsten Start als private Datei auf den Server (nur für den Server-Benutzer lesbar, Tresor muss entsperrt sein) und wird gelöscht, sobald der Core sie gelesen hat. Nur bei gestopptem Server ändern. Das B3-Datenbank-Passwort nutzt die B3-Verwaltung für die Datenbank auf dem Server.' : 'At the next start the RCON password goes to the server as a private file (readable only by the server user, the vault must be unlocked) and is deleted once the core has read it. Change it only with the server stopped. The B3 database password is used by B3 administration for the database on the server.'}</p> : <p>{de ? 'RCON-Passwort, Master-Token und Join-Passwort werden beim nächsten Start kurzlebig an den Dedicated Core übergeben (Tresor muss entsperrt sein). Der Master-Token ist optional und blockiert den Start nie. Mit gespeichertem Join-Passwort startet der Server nur bei entsperrtem Tresor, damit er nie versehentlich offen ist. „Gespeichert“ bedeutet nicht verbunden oder registriert.' : 'The RCON password, master token and join password are passed briefly to the Dedicated Core on the next start (vault must be unlocked). The master token is optional and never blocks the start. With a stored join password the server only starts while the vault is unlocked, so it is never open by accident. “Stored” does not mean connected or registered.'}</p>}
    <button disabled={busy} onClick={() => action('load')}>{de ? 'Status laden / aktualisieren' : 'Load / refresh status'}</button>
    {error && <p role="alert">{error}</p>}
    {message && <p role="status">{message}</p>}
    <p>{!credentials ? (de ? 'Status unbekannt – zuerst laden.' : 'Status unknown – load first.') : !credentials.initialized ? (de ? 'Tresor noch nicht eingerichtet.' : 'Vault not initialized.') : credentials.locked ? (de ? 'Tresor gesperrt.' : 'Vault locked.') : (de ? 'Tresor entsperrt.' : 'Vault unlocked.')}</p>
    <form onSubmit={event => submit(event, credentials?.initialized === false ? 'initialize' : 'unlock')}>
      <label>{de ? 'Separates Entsperrpasswort' : 'Separate unlock passphrase'} <input ref={passphrase} type="password" autoComplete="new-password" minLength={12} maxLength={1024} required disabled={busy || !credentials || unlocked} /></label>
      {credentials?.initialized === false && <label> {de ? 'Passwort wiederholen' : 'Repeat passphrase'} <input ref={confirmation} type="password" autoComplete="new-password" minLength={12} maxLength={1024} required disabled={busy} /></label>}
      <button disabled={busy || !credentials || unlocked} type="submit">{credentials?.initialized === false ? (de ? 'Tresor einrichten' : 'Initialize vault') : (de ? 'Entsperren' : 'Unlock')}</button>
    </form>
    <p>{de ? 'Das Entsperrpasswort wird nicht gespeichert. Nach einem Backend-Neustart erneut entsperren. Ohne dieses Passwort ist keine Entschlüsselung möglich.' : 'The unlock passphrase is not saved. Unlock again after a backend restart. Without this passphrase the vault cannot be decrypted.'}</p>
    <button disabled={busy || !unlocked} onClick={() => action('lock')}>{de ? 'Tresor sperren' : 'Lock vault'}</button>
    {unlocked && <details style={{ marginTop: 8 }}>
      <summary>{de ? 'Entsperrpasswort ändern' : 'Change unlock passphrase'}</summary>
      <p>{de ? 'Verschlüsselt den Tresor neu. Alle Tresor-Sicherungen mit dem alten Passwort werden gelöscht, damit entfernte Zugangsdaten nicht darin überleben.' : 'Re-encrypts the vault. All vault backups under the old passphrase are deleted, so removed credentials do not survive in them.'}</p>
      <form onSubmit={event => submit(event, 'rekey')}>
        <label>{de ? 'Aktuelles Entsperrpasswort' : 'Current unlock passphrase'} <input ref={rekeyCurrent} type="password" autoComplete="current-password" minLength={12} maxLength={1024} required disabled={busy} /></label>
        <label> {de ? 'Neues Entsperrpasswort' : 'New unlock passphrase'} <input ref={rekeyNew} type="password" autoComplete="new-password" minLength={12} maxLength={1024} required disabled={busy} /></label>
        <label> {de ? 'Neues Passwort wiederholen' : 'Repeat new passphrase'} <input ref={rekeyRepeat} type="password" autoComplete="new-password" minLength={12} maxLength={1024} required disabled={busy} /></label>
        <button type="submit" disabled={busy}>{de ? 'Passwort ändern' : 'Change passphrase'}</button>
      </form>
    </details>}
    {active && remote && <p>{de ? 'Das RCON-Passwort nur bei gestopptem Server ändern. Das B3-Datenbank-Passwort kann bei laufendem Server geändert werden.' : 'Change the RCON password only with the server stopped. The B3 database password can be changed while the server runs.'}</p>}
    {active && !remote && <p>{de ? 'RCON-Passwort, Master-Token und Join-Passwort nur bei vollständig gestopptem Server ändern. Das B3-Datenbank-Passwort kann bei laufendem Server geändert werden.' : 'Change the RCON password, master token and join password only with the server fully stopped. The B3 database password can be changed while the server runs.'}</p>}
    {kinds.map(kind => { const warning = sharedCredentialWarning(kind, credentials?.[kind]?.sharedWith, de); return <form key={kind} onSubmit={event => submit(event, 'save', kind)} style={{ marginTop: 10 }}>
      {PAIR_KINDS.includes(kind) && <label>{urlLabels[kind]} <input ref={input => { secrets.current[`${kind}Url`] = input; }} type="url" pattern="https?://.+" maxLength={256} required disabled={busy || !unlocked || active} /></label>}
      <label>{labels[kind]} <input ref={input => { secrets.current[kind] = input; }} type="password" autoComplete="new-password" minLength={kind === 'master' ? 32 : PAIR_KINDS.includes(kind) ? 1 : 8} maxLength={kind === 'master' ? 32 : kind === 'join' ? 64 : 128} required disabled={busy || !unlocked || (active && kind !== 'b3db')} /></label>
      <span> {credentials?.[kind]?.configured === true ? (de ? 'Gespeichert' : 'Stored') : credentials?.[kind]?.configured === false ? (de ? 'Nicht eingerichtet' : 'Not configured') : (de ? 'Unbekannt' : 'Unknown')}</span>
      <button type="submit" disabled={busy || !unlocked || (active && kind !== 'b3db')}>{de ? 'Verschlüsselt speichern' : 'Save encrypted'}</button>
      <button type="button" disabled={busy || !unlocked || (active && kind !== 'b3db') || credentials?.[kind]?.configured !== true} onClick={() => window.confirm(de ? `${labels[kind]} aus dem Tresor entfernen? Der Wert kann nicht wiederhergestellt werden.` : `Remove ${labels[kind]} from the vault? The value cannot be recovered.`) && action('remove', kind)}>{de ? 'Entfernen' : 'Remove'}</button>
      {warning && <p role="status">{warning}</p>}
    </form>; })}
  </details>;
}
