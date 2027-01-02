import { useState } from 'react';

// Game chat of one local server to a Discord channel (webhook), filtered by CONTROL.
export function InstanceChatRelay({ instance, request, de }) {
  const [relay, setRelay] = useState(null), [url, setUrl] = useState(''), [words, setWords] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const t = (a, b) => (de ? a : b);
  const route = `/api/instances/${encodeURIComponent(instance.id)}/chat-relay`;
  async function call(body) {
    setBusy(true); setError('');
    try {
      const response = await request(route, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined);
      const result = await response.json();
      if (!response.ok) throw new Error(result.code || `HTTP ${response.status}`);
      setRelay(result.relay); setWords(result.relay.blockedWords.join(', ')); setUrl('');
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  const save = () => call({ enabled: relay.enabled, teamChat: relay.teamChat, blockedWords: words.split(',').map(word => word.trim()).filter(Boolean), ...(url.trim() ? { url: url.trim() } : {}) });
  const row = { display: 'block', margin: '6px 0' };
  return <details style={{ marginTop: 12 }} onToggle={event => { if (event.currentTarget.open && !relay) void call(); }}>
    <summary>{t('Spielchat nach Discord', 'Game chat to Discord')}</summary>
    <p>{t('Nur Spiel → Discord, solange CONTROL läuft. Befehle (!, @, /) und Passwörter werden nie gesendet, Erwähnungen und Links entschärft. Braucht ein Spiel-Log (g_log, g_logsync 1); Promod kann den Chat verzögern.', 'Game → Discord only, while CONTROL runs. Commands (!, @, /) and passwords are never sent, mentions and links are defused. Needs a game log (g_log, g_logsync 1); Promod may delay the chat.')}</p>
    {error && <p role="alert">{error}</p>}
    {relay && <>
      <label style={row}>{t('Webhook-Adresse des Chat-Kanals', 'Webhook URL of the chat channel')} <input type="password" autoComplete="off" value={url} placeholder={relay.url || 'https://discord.com/api/webhooks/…'} onChange={e => setUrl(e.target.value)} /></label>
      <label style={row}><input type="checkbox" checked={relay.enabled} onChange={e => setRelay({ ...relay, enabled: e.target.checked })} /> {t('Weiterleitung an', 'Relay on')}</label>
      <label style={row}><input type="checkbox" checked={relay.teamChat} onChange={e => setRelay({ ...relay, teamChat: e.target.checked })} /> {t('Auch Team-Chat senden', 'Send team chat too')}</label>
      <label style={row}>{t('Sperrwörter (mit Komma getrennt, erscheinen als ***)', 'Blocked words (comma separated, shown as ***)')} <input value={words} onChange={e => setWords(e.target.value)} /></label>
      <button disabled={busy || (!relay.configured && !url.trim())} onClick={save}>{t('Speichern', 'Save')}</button>
      {relay.configured && <button disabled={busy} onClick={() => window.confirm(t('Chat-Webhook entfernen?', 'Remove the chat webhook?')) && call({ url: null })}>{t('Entfernen', 'Remove')}</button>}
      {relay.last && <p>{t('Letzte Sendung', 'Last delivery')}: {new Date(relay.last.at).toLocaleString()} · {relay.last.ok ? 'ok' : relay.last.code}</p>}
    </>}
  </details>;
}
