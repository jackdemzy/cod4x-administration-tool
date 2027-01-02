import { useEffect, useRef, useState } from 'react';

// Native player history and ban list (no B3). Bans are enforced by CONTROL kicking after the join, only while CONTROL runs.
const T = { code: 'var(--card,#101915)', border: 'var(--border,#26382f)', accent: 'var(--accent,#6bc47b)', text: 'var(--text,#e5eee8)', muted: 'var(--muted,#82938a)', danger: 'var(--danger,#d45c5c)' };
// What the simplebanlist plugin got: only bans with a playerid fit (the plugin ignores IP-only bans) and it reads its file at server start.
export function banlistNote(banlist, de, revoked = false) {
  const { instances = 0, unsupported = 0, failed = 0 } = banlist ?? {}, notes = [];
  if (instances && revoked) notes.push(de ? `Auch aus banlist_v2.dat von ${instances} Server(n) entfernt. Ein laufender Server hebt den Ban erst nach dem nächsten Neustart auf.` : `Also removed from banlist_v2.dat of ${instances} server(s). A running server lifts the ban only after its next restart.`);
  else if (instances) notes.push(de ? `Auch in banlist_v2.dat von ${instances} Server(n) eingetragen (gilt nach dem nächsten Serverstart).` : `Also written to banlist_v2.dat of ${instances} server(s) (counts after the next server restart).`);
  if (instances && unsupported && !revoked) notes.push(de ? `${unsupported} Ban(s) ohne Spieler-ID kann das Plugin nicht übernehmen.` : `${unsupported} ban(s) without a player ID cannot be taken over by the plugin.`);
  if (failed) notes.push(de ? `Bei ${failed} Server(n) konnte banlist_v2.dat nicht geändert werden.` : `banlist_v2.dat could not be changed on ${failed} server(s).`);
  return notes.join(' ');
}
export const PLAYER_VIEWS = [['players', 'Spieler', 'Players'], ['bans', 'Banliste', 'Ban list']];
const DURATIONS = [[60, '1 Stunde', '1 hour'], [1440, '1 Tag', '1 day'], [10080, '7 Tage', '7 days'], [43200, '30 Tage', '30 days'], [null, 'Dauerhaft', 'Permanent']];
const when = ms => (ms ? new Date(ms).toISOString().replace('T', ' ').slice(0, 16) : '—');
const ERRORS = { PLAYERS_STORE_UNREADABLE: ['Die Spielerdatei (data/players.json) ist nicht lesbar und bleibt unverändert. Zugriff prüfen und CONTROL neu starten.', 'The player file (data/players.json) cannot be read and stays unchanged. Check access and restart CONTROL.'], PLAYER_INVALID: ['Eingabe ungültig (Grund nur ASCII, ohne ; % / \\ "; max. 126 Zeichen).', 'Invalid input (reason ASCII only, no ; % / \\ ", max 126 characters).'], PLAYER_NOT_FOUND: ['Spieler nicht gefunden.', 'Player not found.'], BAN_NOT_FOUND: ['Ban nicht gefunden oder schon aufgehoben.', 'Ban not found or already revoked.'] };

export function PlayersWorkspace({ de, request, initialPlayers = null, initialBans = null }) {
  const [view, setView] = useState('players');
  const [players, setPlayers] = useState(initialPlayers), [bans, setBans] = useState(initialBans);
  const [search, setSearch] = useState(''), [reason, setReason] = useState(''), [minutes, setMinutes] = useState('null');
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [message, setMessage] = useState('');
  const mounted = useRef(true);
  const say = pair => (de ? pair[0] : pair[1]);
  async function call(route, body) {
    const response = await request(route, body === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await response.json();
    if (!response.ok) throw new Error(data.code || `HTTP ${response.status}`);
    return data;
  }
  const load = async () => {
    const [p, b] = await Promise.all([call(`/api/players?search=${encodeURIComponent(search)}`), call('/api/bans')]);
    if (mounted.current) { setPlayers(p.players); setBans(b.bans); }
  };
  async function run(action) {
    setBusy(true); setError(''); setMessage('');
    try { await action(); } catch (failure) { if (mounted.current) setError(ERRORS[failure.message] ? say(ERRORS[failure.message]) : failure.message); }
    if (mounted.current) setBusy(false);
  }
  useEffect(() => { mounted.current = true; if (!initialPlayers) void run(load); return () => { mounted.current = false; }; }, []);
  const ban = player => run(async () => {
    const { result } = await call('/api/bans', { playerId: player.id, reason, durationMinutes: minutes === 'null' ? null : Number(minutes) });
    setMessage(`${de ? `${player.names.at(-1) || player.id} gebannt.` : `${player.names.at(-1) || player.id} banned.`} ${banlistNote(result.banlist, de)}`.trim());
    await load();
  });
  const revoke = item => run(async () => { const { result } = await call(`/api/bans/${encodeURIComponent(item.id)}/revoke`, {}); setMessage(`${de ? 'Ban aufgehoben.' : 'Ban revoked.'} ${banlistNote(result.banlist, de, true)}`.trim()); await load(); });
  const cell = { padding: '4px 8px', textAlign: 'left', borderBottom: `1px solid ${T.border}` };
  return <section aria-label={say(['Spieler und Bans', 'Players and bans'])}>
    <p role="note" style={{ border: `1px solid ${T.border}`, background: T.code, padding: '8px 10px', borderRadius: 6, color: T.muted, fontSize: 12 }}>
      {de ? 'Hinweis: Bans gelten nur, solange CONTROL läuft und die Instanz läuft. CONTROL kickt gebannte Spieler kurz nach dem Beitritt (alle 5 Sekunden geprüft). Gilt für lokale Instanzen. Ausnahme: Läuft auf einem Server das Plugin simplebanlist (unter Plugins freigegeben), trägt CONTROL die Bans auch in dessen banlist_v2.dat ein; der Server erzwingt sie dann nach dem nächsten Start selbst, auch ohne CONTROL. Nur Bans mit Spieler-ID, keine reinen IP-Bans.'
        : 'Note: bans only work while CONTROL and the instance are running. CONTROL kicks banned players shortly after they join (checked every 5 seconds). Local instances only. Exception: if a server runs the simplebanlist plugin (approved under Plugins), CONTROL also writes bans into its banlist_v2.dat; after the next server start the server enforces them itself, even without CONTROL. Only bans with a player ID, no IP-only bans.'}
    </p>
    <div style={{ display: 'flex', gap: 6, margin: '8px 0' }}>
      <div role="tablist" style={{ display: 'flex', gap: 6 }}>
      {PLAYER_VIEWS.map(([id, german, english]) => <button key={id} type="button" role="tab" aria-selected={view === id} onClick={() => setView(id)} style={{ background: view === id ? T.accent : T.code, color: view === id ? 'var(--on-accent,#07110b)' : T.text, border: `1px solid ${T.border}`, borderRadius: 6, padding: '5px 12px', cursor: 'pointer' }}>{de ? german : english}</button>)}
      </div>
      <button type="button" disabled={busy} onClick={() => run(load)}>{say(['Aktualisieren', 'Refresh'])}</button>
    </div>
    {error && <p role="alert" style={{ color: T.danger }}>{error}</p>}
    {message && <p role="status">{message}</p>}
    {view === 'players' && <>
      <form onSubmit={event => { event.preventDefault(); void run(load); }} style={{ marginBottom: 8 }}>
        <input type="search" aria-label={say(['Suche nach Name, ID oder IP', 'Search by name, ID or IP'])} placeholder={say(['Name, ID oder IP', 'Name, ID or IP'])} value={search} onChange={event => setSearch(event.target.value)} />
        <button type="submit" disabled={busy}>{say(['Suchen', 'Search'])}</button>
      </form>
      <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
        <input aria-label={say(['Bangrund (optional)', 'Ban reason (optional)'])} placeholder={say(['Grund (optional)', 'Reason (optional)'])} maxLength={126} value={reason} onChange={event => setReason(event.target.value)} />
        <select aria-label={say(['Dauer', 'Duration'])} value={minutes} onChange={event => setMinutes(event.target.value)}>{DURATIONS.map(([value, german, english]) => <option key={String(value)} value={String(value)}>{de ? german : english}</option>)}</select>
      </div>
      {players && <><p>{players.total} {say(['Spieler', 'players'])}</p>
        <table style={{ borderCollapse: 'collapse', width: '100%' }}><thead><tr>{[['Name(n)', 'Name(s)'], ['ID', 'ID'], ['IP', 'IP'], ['Zuletzt gesehen', 'Last seen'], ['Sitzungen', 'Sessions'], ['Instanzen', 'Instances'], ['', '']].map((pair, i) => <th key={i} style={cell}>{say(pair)}</th>)}</tr></thead>
          <tbody>{players.players.map(player => <tr key={player.id}>
            <td style={cell}>{player.names.slice(-3).join(', ') || '—'}</td><td style={cell}>{player.key}</td><td style={cell}>{player.addresses.slice(-2).join(', ') || '—'}</td>
            <td style={cell}>{when(player.lastSeen)}</td><td style={cell}>{player.sessions}</td><td style={cell}>{player.instances.join(', ')}</td>
            <td style={cell}><button type="button" disabled={busy} onClick={() => ban(player)}>{say(['Bannen', 'Ban'])}</button></td></tr>)}</tbody></table></>}
    </>}
    {view === 'bans' && bans && <><p>{bans.total} {say(['Bans', 'bans'])}</p>
      <table style={{ borderCollapse: 'collapse', width: '100%' }}><thead><tr>{[['Ziel', 'Target'], ['Grund', 'Reason'], ['Von', 'By'], ['Seit', 'Since'], ['Bis', 'Until'], ['Status', 'Status'], ['', '']].map((pair, i) => <th key={i} style={cell}>{say(pair)}</th>)}</tr></thead>
        <tbody>{bans.bans.map(item => <tr key={item.id}>
          <td style={cell}>{item.name || item.key || item.address}</td><td style={cell}>{item.reason || '—'}</td><td style={cell}>{item.actor || '—'}</td><td style={cell}>{when(item.createdAt)}</td>
          <td style={cell}>{item.expiresAt ? when(item.expiresAt) : say(['dauerhaft', 'permanent'])}</td><td style={cell}>{item.active ? say(['aktiv', 'active']) : item.revokedAt ? say(['aufgehoben', 'revoked']) : say(['abgelaufen', 'expired'])}</td>
          <td style={cell}>{item.active && <button type="button" disabled={busy} onClick={() => revoke(item)}>{say(['Aufheben', 'Revoke'])}</button>}</td></tr>)}</tbody></table></>}
  </section>;
}
