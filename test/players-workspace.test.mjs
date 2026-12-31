import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { existsSync, readFileSync } from 'node:fs';
import { MENU_LABELS, MENU_GUIDE } from '../lib/overview-guide.mjs';

const source = fileURLToPath(new URL('../', import.meta.url));
async function load(entry) {
  const bundle = await build({
    stdin: { contents: `import React from 'react'; import {renderToStaticMarkup} from 'react-dom/server'; import * as view from '${entry}'; export * from '${entry}'; export const render = (name, props) => renderToStaticMarkup(React.createElement(view[name], props));`, resolveDir: source, loader: 'jsx' },
    bundle: true, platform: 'node', format: 'esm', write: false, jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
    banner: { js: `import {createRequire as testCreateRequire} from 'node:module'; const require = testCreateRequire(${JSON.stringify(new URL('../package.json', import.meta.url).href)});` },
  });
  return import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
}
const skip = process.platform === 'win32' || existsSync(new URL('../node_modules/@esbuild/linux-x64/bin/esbuild', import.meta.url)) ? false : 'native esbuild missing';
const request = async () => ({ ok: true, json: async () => ({}) });
const players = { total: 1, players: [{ id: 'abc', key: '…4567', names: ['Alpha'], addresses: ['1.2.3.x'], instances: ['public-01'], sessions: 2, firstSeen: 1, lastSeen: Date.parse('2026-12-26T12:00:00Z') }] };
const bans = { total: 1, bans: [{ id: 'b1', key: '…4567', name: 'Alpha', reason: 'cheating', actor: 'admin', createdAt: 1, expiresAt: null, revokedAt: null, active: true }] };

test('players page: notice that bans need CONTROL running, search, ban form and table (EN and DE)', { skip }, async () => {
  const { render } = await load('./lib/players-workspace.jsx');
  const en = render('PlayersWorkspace', { de: false, request, initialPlayers: players, initialBans: bans });
  assert.match(en, /bans only work while CONTROL and the instance are running/);
  assert.match(en, /Search by name, ID or IP/);
  assert.match(en, /Ban reason \(optional\)/);
  assert.match(en, /<td[^>]*>Alpha<\/td>/);
  assert.match(en, /1\.2\.3\.x/);
  assert.match(en, /role="tab"[^>]*aria-selected="true"[^>]*>Players</);
  const de = render('PlayersWorkspace', { de: true, request, initialPlayers: players, initialBans: bans });
  assert.match(de, /Bans gelten nur, solange CONTROL läuft/);
  assert.match(de, /Banliste/);
  // simplebanlist does write bans into the game server, so the note must not deny it.
  assert.doesNotMatch(de, /nicht im Spielserver eingetragen/); assert.doesNotMatch(en, /not written into the game server/);
});

test('menu: players item is labelled and explained', () => {
  assert.deepEqual(MENU_LABELS.players, ['Spieler & Bans', 'Players & bans']);
  assert.ok(MENU_GUIDE.some(([id, de, en]) => id === 'players' && /nur, solange CONTROL läuft/.test(de) && /only work while CONTROL runs/.test(en)));
});

test('ban note tells when the simplebanlist file was written and what the plugin cannot take', { skip }, async () => {
  const { banlistNote } = await load('./lib/players-workspace.jsx');
  assert.equal(banlistNote({ instances: 0 }, false), '');
  assert.match(banlistNote({ instances: 2, written: 3, unsupported: 0 }, false), /2 server\(s\).*next server restart/);
  assert.match(banlistNote({ instances: 1, unsupported: 2 }, true), /2 Ban\(s\) ohne Spieler-ID/);
  assert.match(banlistNote({ instances: 1 }, false, true), /removed.*only after its next restart/);
  assert.match(banlistNote({ instances: 0, failed: 1 }, true), /Bei 1 Server\(n\) konnte banlist_v2.dat nicht/);
});

// PC test of 4.23.3: the page read `banlist` one level too high, so the note never showed.
test('players page in a browser: ban and unban show what happened to the plugin file', { skip }, async t => {
  const server = readFileSync(new URL('../installer-server.mjs', import.meta.url), 'utf8');
  assert.match(server, /"\/api\/bans",.*\(\{ result: await playerService\.ban\(/); // the answer shape used below
  assert.match(server, /"\/api\/bans\/:id\/revoke",.*\(\{ result: await playerService\.revoke\(/);
  const { launchBrowser } = await import('./support/ui-browser.mjs');
  const browser = await launchBrowser();
  if (!browser) return t.skip('no Chromium available (set COD4X_TEST_CHROMIUM)');
  t.after(() => browser.close());
  const bundle = await build({
    stdin: { contents: `import React from 'react'; import { createRoot } from 'react-dom/client'; import { PlayersWorkspace } from './lib/players-workspace.jsx';
      const players = ${JSON.stringify(players)}, bans = ${JSON.stringify(bans)};
      const request = async (route, options) => ({ ok: true, status: 200, json: async () => options
        ? { ok: true, correlationId: 'c', result: { ban: bans.bans[0], enforcement: 'while-control-runs', banlist: window.banlist } }
        : route.startsWith('/api/players') ? { ok: true, correlationId: 'c', players } : { ok: true, correlationId: 'c', bans } });
      createRoot(document.getElementById('root')).render(React.createElement(PlayersWorkspace, { de: true, request }));`, resolveDir: source, loader: 'jsx' },
    bundle: true, format: 'iife', write: false, jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
  });
  const page = await browser.newPage();
  await page.setContent('<div id="root"></div>');
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  const shown = async (button, banlist) => {
    await page.evaluate(value => { window.banlist = value; }, banlist);
    await page.getByRole('button', { name: button, exact: true }).click();
    const text = await page.getByRole('status').textContent({ timeout: 10000 });
    await page.locator('button:disabled').first().waitFor({ state: 'detached', timeout: 10000 });
    return text;
  };
  const written = { instances: 1, written: 1, unsupported: 0, failed: 0 };
  assert.match(await shown('Bannen', written), /^Alpha gebannt\. Auch in banlist_v2\.dat von 1 Server\(n\) eingetragen \(gilt nach dem nächsten Serverstart\)\.$/);
  assert.match(await shown('Bannen', { instances: 0, written: 0, unsupported: 0, failed: 1 }), /Bei 1 Server\(n\) konnte banlist_v2\.dat nicht geändert werden/);
  await page.getByRole('tab', { name: 'Banliste' }).click();
  assert.match(await shown('Aufheben', written), /^Ban aufgehoben\. .*erst nach dem nächsten Neustart auf\.$/);
});
