import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';

// The packaged app showed Electron's default menu (File, Edit, View, Window); its View menu
// opened the developer tools and reloaded the page.
const require = createRequire(import.meta.url);
const { devToolsAllowed, appMenuTemplate } = require('../lib/electron-app-menu.cjs');

const roles = items => items.flatMap(item => [item.role, ...(item.submenu ? roles(item.submenu) : [])]).filter(Boolean);

test('packaged app: no menu bar on Windows and Linux', () => {
  assert.equal(appMenuTemplate('win32', true), null);
  assert.equal(appMenuTemplate('linux', true), null);
});

test('packaged app on macOS: only app and Edit menu, no reload or developer tools', () => {
  const all = roles(appMenuTemplate('darwin', true));
  for (const role of ['copy', 'paste', 'cut', 'selectAll', 'undo', 'quit']) assert.ok(all.includes(role), role);
  for (const role of ['reload', 'forceReload', 'toggleDevTools', 'viewMenu', 'windowMenu', 'fileMenu']) assert.ok(!all.includes(role), role);
});

test('development runs keep the default menu and the developer tools', () => {
  for (const platform of ['win32', 'linux', 'darwin']) assert.equal(appMenuTemplate(platform, false), undefined, platform);
  assert.equal(devToolsAllowed(false), true);
  assert.equal(devToolsAllowed(true), false);
  assert.equal(devToolsAllowed(undefined), true);
});

test('electron-main applies the menu rule before the window and turns the developer tools off when packaged', async () => {
  const main = await fs.readFile(new URL('../electron-main.cjs', import.meta.url), 'utf8');
  assert.match(main, /devTools:devToolsAllowed\(app\.isPackaged\)/);
  assert.match(main, /appMenuTemplate\(process\.platform,app\.isPackaged\)/);
  assert.match(main, /Menu\.setApplicationMenu\(/);
  const call = main.indexOf('applyAppMenu();');
  const window = main.indexOf('await createWindow();');
  assert.ok(call >= 0, 'the start path applies the menu rule');
  assert.ok(window >= 0, 'the start path creates the window');
  assert.ok(call < window, 'menu set before the first window');
});
