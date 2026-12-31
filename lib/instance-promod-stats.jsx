import { useState } from 'react';

// Promod match statistics from the instance's game log (read only).
export function InstancePromodStats({ instance, request, de }) {
  const [data, setData] = useState(null), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const t = (a, b) => (de ? a : b);
  async function load() {
    setBusy(true); setError('');
    try {
      const response = await request(`/api/instances/${encodeURIComponent(instance.id)}/promod-stats`);
      const result = await response.json();
      if (!response.ok) throw new Error(result.code || result.error || `HTTP ${response.status}`);
      setData(result.stats);
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  const columns = [['name', 'Name', 'Name'], ['guid', 'ID', 'ID'], ['accuracy', 'Trefferquote %', 'Accuracy %'], ['damage', 'Schaden', 'Damage'], ['taken', 'Erlitten', 'Taken'], ['friendlyDamage', 'Teamschaden', 'Team damage'], ['plants', 'Bomben gelegt', 'Plants'], ['defuses', 'Entschärft', 'Defuses'], ['captures', 'Flaggen', 'Flags'], ['hqCaptures', 'HQ erobert', 'HQ captures'], ['hqDestroys', 'HQ zerstört', 'HQ destroys']];
  return <details style={{ marginTop: 12 }} onToggle={event => { if (event.currentTarget.open && !data) void load(); }}>
    <summary>{t('Promod-Statistik (aus dem Spiel-Log)', 'Promod statistics (from the game log)')}</summary>
    {error && <p role="alert">{error}</p>}
    <button disabled={busy} onClick={load}>{t('Aktualisieren', 'Refresh')}</button>
    {data && !data.configured && <p>{t('Kein Spiel-Log eingestellt. Setze g_log in der Server-Konfiguration.', 'No game log configured. Set g_log in the server configuration.')}</p>}
    {data?.configured && !data.players.length && <p>{t('Noch keine Promod-Einträge im Log. Nur Promod-Server schreiben diese Zeilen.', 'No Promod entries in the log yet. Only Promod servers write these lines.')}</p>}
    {data?.truncated && <p>{t('Nur der letzte Teil eines großen Logs wurde ausgewertet.', 'Only the last part of a large log was evaluated.')}</p>}
    {data?.players.length > 0 && <div style={{ overflowX: 'auto' }} role="region" aria-label={t('Promod-Statistik', 'Promod statistics')} tabIndex={0}>
      <table><thead><tr>{columns.map(([key, german, english]) => <th key={key}>{t(german, english)}</th>)}</tr></thead>
        <tbody>{data.players.map((player, index) => <tr key={index}>{columns.map(([key]) => <td key={key}>{player[key] ?? '—'}</td>)}</tr>)}</tbody></table>
    </div>}
  </details>;
}
