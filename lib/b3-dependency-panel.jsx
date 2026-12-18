import { useEffect, useRef, useState } from 'react';
import { B3Section } from './b3-section.jsx';
import { PathPicker } from './path-picker.jsx';

const STATUS_TEXT = {
  OK: ['erfüllt', 'satisfied'], MISSING: ['fehlt', 'missing'], INCOMPATIBLE: ['inkompatibel', 'incompatible'],
  OPTIONAL_MISSING: ['optional, fehlt', 'optional, missing'], UNAUDITED: ['weicht vom geprüften Stand ab', 'differs from audited source'],
  NOT_CHECKED: ['hier nicht geprüft', 'not checked here'], UNVERIFIED: ['nur nativ prüfbar', 'native test required'],
};
// Debug pass 4.18.31 (B6): codes in the Found/detail column and save errors were shown raw.
export const B3_DEPENDENCY_MESSAGES = {
  B3_PYTHON_PATH_INVALID: ['Ungültiger Python-Pfad: absoluter Pfad auf python, python2, python2.7 (bzw. .exe).', 'Invalid Python path: an absolute path to python, python2 or python2.7 (or .exe).'],
  B3_PYTHON_NOT_FOUND: ['Unter diesem Pfad liegt keine Python-Datei.', 'There is no Python file at this path.'],
  B3_PYTHON_PROBE_FAILED: ['Der Interpreter ließ sich nicht prüfen (startet nicht oder ist kein Python 2.7).', 'The interpreter could not be probed (does not start or is not Python 2.7).'],
  B3_PYTHON_PROBE_INVALID: ['Der Interpreter gab keine verwertbare Antwort.', 'The interpreter gave no usable answer.'],
  B3_PYTHON_NOT_CONFIGURED: ['Python 2.7 ist noch nicht eingerichtet.', 'Python 2.7 is not configured yet.'],
  B3_SOURCE_PATH_INVALID: ['Ungültiger eBc-B3-Pfad (absoluter Pfad ohne Steuerzeichen).', 'Invalid eBc-B3 path (absolute path without control characters).'],
  B3_SOURCE_NOT_FOUND: ['Das eBc-B3-Verzeichnis existiert nicht oder ist kein Ordner.', 'The eBc-B3 directory does not exist or is not a folder.'],
  B3_SOURCE_NOT_CONFIGURED: ['Der eBc-B3-Pfad ist noch nicht eingerichtet.', 'The eBc-B3 path is not configured yet.'],
  B3_PATH_WRITABLE_BY_OTHERS: ['Andere Benutzer dürfen in diesen Pfad schreiben. Rechte einschränken.', 'Other users may write to this path. Restrict its permissions.'],
  B3_ENVIRONMENT_INVALID: ['Ungültige B3-Einstellungen.', 'Invalid B3 settings.'],
  CHECKED_PER_INSTANCE: ['wird je Server unter „B3-Datenbank“ geprüft', 'checked per server under “B3 database”'],
  SET_UP_AT_B3_START: ['wird je Server beim B3-Start eingerichtet', 'set up per server when B3 starts'],
  OPERATOR_DECISION: ['nicht von CONTROL geprüft, eigene Entscheidung', 'not checked by CONTROL, your own decision'],
};
export const b3DependencyMessage = (code, de) => (B3_DEPENDENCY_MESSAGES[code] ? B3_DEPENDENCY_MESSAGES[code][de ? 0 : 1] : code);
const OVERALL_TEXT = {
  BLOCKED: ['Blockiert – B3 kann so nicht gestartet werden.', 'Blocked – B3 cannot be started like this.'],
  UNAUDITED: ['Quellstand weicht vom Audit ab – vor Nutzung erneut prüfen.', 'Source differs from the audit – review before use.'],
  READY_FOR_RUNTIME_TEST: ['Abhängigkeiten erfüllt – bereit für den Runtime-Test (Block 12).', 'Dependencies satisfied – ready for the runtime test (block 12).'],
};

export function B3DependencyTable({ dependencies, de }) {
  if (!dependencies) return null;
  const text = (table, key) => (table[key] || [key, key])[de ? 0 : 1];
  return <>
    <p role={dependencies.overall === 'BLOCKED' ? 'alert' : 'status'}><strong>{dependencies.overall}</strong> – {text(OVERALL_TEXT, dependencies.overall)}</p>
    {dependencies.python && <p>Python: {dependencies.python.version} ({dependencies.python.bits} bit)</p>}
    <table>
      <thead><tr><th>{de ? 'Komponente' : 'Component'}</th><th>{de ? 'Anforderung' : 'Requirement'}</th><th>{de ? 'Pflicht' : 'Required'}</th><th>{de ? 'Gefunden' : 'Found'}</th><th>Status</th></tr></thead>
      <tbody>{dependencies.results.map(item => <tr key={item.id}>
        <td>{item.component}</td><td>{item.requirement}</td><td>{item.required ? (de ? 'ja' : 'yes') : (de ? 'optional' : 'optional')}</td>
        <td>{item.found || '–'}</td><td>{item.status} – {text(STATUS_TEXT, item.status)}{item.detail && <> ({b3DependencyMessage(item.detail, de)})</>}</td>
      </tr>)}</tbody>
    </table>
    {dependencies.blockedSql?.length > 0 && <p>{de ? 'Nie automatisch ausgeführt (destruktives SQL)' : 'Never run automatically (destructive SQL)'}: {dependencies.blockedSql.join(', ')}</p>}
    <p>{de ? 'Geprüfter Quellstand' : 'Audited source'}: {dependencies.source.repository} @ {dependencies.source.commit.slice(0, 12)} (B3 {dependencies.source.b3Version})</p>
  </>;
}

export function B3DependencyPanel({ request, de, embedded = false }) {
  const [environment, setEnvironment] = useState(null), [pythonPath, setPythonPath] = useState(''), [b3Path, setB3Path] = useState('');
  const [dependencies, setDependencies] = useState(null), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [readOnly, setReadOnly] = useState(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  async function call(route, body) {
    const response = await request(route, body === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await response.json();
    if (!response.ok) throw new Error(data.code || data.error || `HTTP ${response.status}`);
    return data;
  }
  async function run(task) {
    setBusy(true); setError('');
    try { await task(); } catch (failure) { if (mounted.current) setError(failure.message); }
    finally { if (mounted.current) setBusy(false); }
  }
  const readEnvironment = async () => {
    const { environment: value } = await call('/api/b3/environment');
    if (!mounted.current) return;
    setEnvironment(value); setPythonPath(value.pythonPath || ''); setB3Path(value.b3Path || '');
  };
  const load = () => run(readEnvironment);
  // On the B3 page the settings load on their own, but only for a role that may read them (config.manage);
  // other roles see a note instead of a permission error they did not cause.
  const autoLoad = () => run(async () => {
    const me = await call('/api/rbac/me');
    if (!me.permissions?.includes('config.manage')) { if (mounted.current) setReadOnly(true); return; }
    await readEnvironment();
  });
  const save = () => run(async () => {
    const { environment: value } = await call('/api/b3/environment', { pythonPath: pythonPath.trim() || null, b3Path: b3Path.trim() || null });
    if (mounted.current) setEnvironment(value);
  });
  const check = () => run(async () => {
    const { dependencies: value } = await call('/api/b3/dependencies/check', {});
    if (mounted.current) setDependencies(value);
  });
  return <B3Section embedded={embedded} title={de ? 'B3 (eBc-B3) – Abhängigkeiten' : 'B3 (eBc-B3) – dependencies'} onOpen={embedded ? () => { void autoLoad(); } : undefined}>
    <p>{de ? 'eBc-B3 läuft als separater Prozess und benötigt Python 2.7, python-dateutil, einen MySQL-Treiber (PyMySQL) und MySQL/MariaDB. CONTROL startet B3 hier nicht, sondern prüft nur den Interpreter (feste Import-Probe) und liest die B3-Dateien statisch. Audit: docs/EBC-B3-AUDIT.md.' : 'eBc-B3 runs as a separate process and needs Python 2.7, python-dateutil, a MySQL driver (PyMySQL) and MySQL/MariaDB. CONTROL does not start B3 here; it only probes the interpreter (fixed import probe) and reads the B3 files statically. Audit: docs/EBC-B3-AUDIT.md.'}</p>
    {readOnly && <p role="note">{de ? 'Die B3-Abhängigkeiten kann nur eine Rolle mit Konfigurationsrecht (config.manage) ansehen und ändern.' : 'Only a role with the configuration permission (config.manage) can view and change the B3 dependencies.'}</p>}
    {!readOnly && <button disabled={busy} onClick={load}>{de ? 'Einstellungen laden' : 'Load settings'}</button>}
    {environment && <>
      <div><div>{de ? 'Python-2.7-Interpreter' : 'Python 2.7 interpreter'}</div><PathPicker request={request} de={de} kind="file" label={de ? 'Python-2.7-Interpreter' : 'Python 2.7 interpreter'} value={pythonPath} onChange={setPythonPath} disabled={busy}/></div>
      <div><div>{de ? 'eBc-B3-Verzeichnis (enthält b3_run.py)' : 'eBc-B3 directory (contains b3_run.py)'}</div><PathPicker request={request} de={de} kind="dir" label={de ? 'eBc-B3-Verzeichnis' : 'eBc-B3 directory'} value={b3Path} onChange={setB3Path} disabled={busy}/></div>
      <button disabled={busy} onClick={save}>{de ? 'Speichern' : 'Save'}</button>
      <button disabled={busy} onClick={check}>{de ? 'Abhängigkeiten prüfen' : 'Check dependencies'}</button>
    </>}
    {error && <p role="alert">{b3DependencyMessage(error, de)}</p>}
    <B3DependencyTable dependencies={dependencies} de={de}/>
  </B3Section>;
}
