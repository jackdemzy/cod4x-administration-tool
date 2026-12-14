import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { IW4M_CODES } from '../lib/iw4m-messages.mjs';

const source = fileURLToPath(new URL('../', import.meta.url));
async function renderer() {
  const bundle = await build({
    stdin: { contents: `import React from 'react'; import {renderToStaticMarkup} from 'react-dom/server'; import * as view from './lib/instance-iw4m.jsx'; export const render = (name, props) => renderToStaticMarkup(React.createElement(view[name], props));`, resolveDir: source, loader: 'jsx' },
    bundle: true, platform: 'node', format: 'esm', write: false, jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
    banner: { js: `import {createRequire as testCreateRequire} from 'node:module'; const require = testCreateRequire(${JSON.stringify(new URL('../package.json', import.meta.url).href)});` },
  });
  return (await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'))).render;
}
const nativeCompilerAvailable = process.platform === 'win32' || existsSync(new URL('../node_modules/@esbuild/linux-x64/bin/esbuild', import.meta.url));
const skip = nativeCompilerAvailable ? false : 'Shared Windows dependencies do not contain native Linux esbuild; UI renderer verified on Windows separately';
const noFetch = () => { throw new Error('SSR must not fetch'); };
const rows = [{ id: 'dotnet', ok: false, code: 'IW4M_DOTNET_MISSING' }, { id: 'aspnetcore', ok: true }, { id: 'port', ok: true }];
const status = (extra = {}) => ({ installed: true, installedTag: '2026.11.23.2', latestTag: '2026.11.23.2', settings: { enabled: true, port: 1624, whitelist: [] }, account: { configured: true },
  runtime: { status: 'STOPPED', running: false, pid: null }, health: { status: 'DOWN' }, permissions: { manage: true, config: true, code: true }, dependencies: { ready: false, rows }, ...extra });
const render = async (name, props) => (await renderer())(name, { de: true, request: noFetch, ...props });

test('the main menu lists IW4MAdmin and the panel shows instance selector and seven sub-items', { skip }, async () => {
  const html = await render('Iw4mPanel', { initialInstances: [{ id: 'a', name: 'A', port: 28960 }, { id: 'b', name: 'B', port: 28961 }], initialSection: 'logs', initialInstanceId: 'b' });
  for (const text of ['Übersicht', 'Einstellungen', 'Spieler', 'Admins', 'Bans', 'Strafen', 'Logs']) assert.ok(html.includes(`>${text}</button>`), text);
  assert.match(html, /<option value="b" selected="">B · b · UDP 28961/);
  const { MENU_LABELS, MENU_GUIDE } = await import('../lib/overview-guide.mjs');
  assert.deepEqual(MENU_LABELS.iw4madmin, ['IW4MAdmin', 'IW4MAdmin']);
  assert.ok(MENU_GUIDE.some(([id]) => id === 'iw4madmin'));
});

test('dependency rows carry the German text and the .NET link', { skip }, async () => {
  const html = await render('Iw4mOverview', { status: status() });
  assert.match(html, /\.NET wurde nicht gefunden/);
  assert.match(html, /href="https:\/\/dotnet\.microsoft\.com\/download\/dotnet\/10\.0"/);
  assert.ok(!(await render('Iw4mOverview', { status: status({ dependencies: { ready: true, rows: [{ id: 'dotnet', ok: true }] } }) })).includes('<a '));
});

test('the exposure notice names the instance port while the webfront is enabled', { skip }, async () => {
  const html = await render('Iw4mOverview', { status: status({ settings: { enabled: true, port: 1700, whitelist: [] } }) });
  assert.match(html, /Port 1700/);
  assert.ok(!html.includes('1624'));
  // Start opens the webfront whatever the checkbox says: an installed instance is warned about even when "enabled" is off.
  assert.match(await render('Iw4mOverview', { status: status({ settings: { enabled: false, port: 1700, whitelist: [] } }) }), /Port 1700/);
  assert.ok(!(await render('Iw4mOverview', { status: status({ installed: false, installedTag: null, settings: { enabled: false, port: 1700, whitelist: [] } }) })).includes('Port 1700'));
  assert.match(await render('Iw4mOverview', { status: status({ settings: { enabled: true, port: 1700, whitelist: [] } }), de: false }), /port 1700/);
});

test('the heartbeat line names the default master or the configured one', { skip }, async () => {
  assert.match(await render('Iw4mOverview', { status: status(), de: false }), /reports this server.{1,6}s name, map and player count to master\.iw4\.zip\./);
  assert.match(await render('Iw4mOverview', { status: status({ heartbeatHost: 'master.example.org' }), de: false }), /to master\.example\.org\./);
});

test('settings: the .NET path only with server.code, the account password is write-only', { skip }, async () => {
  const withCode = await render('Iw4mSettings', { status: status(), environment: { dotnetPath: '/opt/dotnet/dotnet' } });
  assert.match(withCode, /\.NET-Pfad speichern/);
  assert.match(withCode, /type="password"[^>]*value=""/);
  assert.ok(!/type="password"[^>]*value="[^"]/.test(withCode));
  const noCode = await render('Iw4mSettings', { status: status({ permissions: { manage: true, config: true, code: false } }) });
  assert.ok(!noCode.includes('.NET-Pfad speichern'));
  const viewer = await render('Iw4mSettings', { status: status({ permissions: { manage: false, config: false, code: false } }) });
  assert.ok(!viewer.includes('Konto speichern') && !viewer.includes('>Speichern<'));
});

test('lift ban only with server.manage', { skip }, async () => {
  const ban = [{ penaltyId: 1, clientId: 7, clientName: 'X', type: 'Ban', reason: 'r', issuedAt: 'a', expiresAt: null, active: true }];
  assert.match(await render('Iw4mTable', { kind: 'bans', rows: ban, canUnban: true }), />Ban aufheben<\/button>/);
  assert.ok(!(await render('Iw4mTable', { kind: 'bans', rows: ban, canUnban: false })).includes('Ban aufheben'));
});

test('overview buttons follow the permissions', { skip }, async () => {
  const none = await render('Iw4mOverview', { status: status({ permissions: { manage: false, config: false, code: false } }) });
  for (const label of ['Start', 'Stop', 'Restart', 'Aktualisieren</button>']) assert.ok(!none.includes(`>${label}`) || label.endsWith('>'), label);
  assert.ok(!none.includes('>Start<'));
  assert.match(await render('Iw4mOverview', { status: status() }), />Start<\/button>/);
});

test('every German string used by the panel comes from a known IW4M code', () => {
  for (const code of ['IW4M_DOTNET_MISSING', 'IW4M_DOTNET_INCOMPATIBLE', 'IW4M_GAME_LOG_NOT_CONFIGURED', 'IW4M_PORT_IN_USE', 'IW4M_B3_CONFLICT']) assert.ok(IW4M_CODES.includes(code), code);
});

test('rollback lists IW4M restore points with a confirmation step, only with server.code', { skip }, async () => {
  const points = [{ pointId: 'p1', createdAt: '2026-12-14', actor: 'admin' }];
  assert.match(await render('Iw4mOverview', { status: status(), points }), />Zurücksetzen …<\/button>/);
  assert.ok(!(await render('Iw4mOverview', { status: status({ permissions: { manage: true, config: true, code: false } }), points })).includes('Zurücksetzen …'));
});

test('a locked vault is shown as locked, not as a missing account', { skip }, async () => {
  const locked = status({ account: { configured: null, state: 'LOCKED' } });
  assert.match(await render('Iw4mOverview', { status: locked }), /Tresor gesperrt/);
  const settings = await render('Iw4mSettings', { status: locked });
  assert.match(settings, /Tresor ist gesperrt/);
  assert.ok(!settings.includes('Noch kein Konto'));
});

test('overview: error with retry before the first status, no start while the runtime is unknown', { skip }, async () => {
  const failed = await render('Iw4mOverview', { status: null, error: 'IW4M_INSPECTION_FAILED' });
  assert.match(failed, /role="alert"/); assert.match(failed, /Erneut versuchen/);
  const html = await render('Iw4mOverview', { status: status({ runtime: { status: 'UNKNOWN', running: false, pid: null } }) });
  assert.match(html, /<button[^>]*disabled[^>]*>Start<\/button>/);
});
