'use strict';

// The packaged app shows no File/Edit/View/Window menu: its View menu offered the developer tools
// and page reload to anyone at the keyboard. Development runs (electron . from the source tree)
// keep Electron's default menu. Pure functions so the rules are tested without Electron.

// True when the window may open the developer tools: only in development runs.
function devToolsAllowed(isPackaged) {
  return isPackaged !== true;
}

// The application menu template for the platform, or null for no menu at all.
// undefined means "leave Electron's default menu" (development runs).
// macOS has no per-window menu bar, and its copy/paste shortcuts work only through menu roles,
// so the packaged app keeps a minimal app and Edit menu there, without reload or developer tools.
function appMenuTemplate(platform, isPackaged) {
  if (isPackaged !== true) return undefined;
  if (platform !== 'darwin') return null;
  return [
    { role: 'appMenu', submenu: [{ role: 'about' }, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' }] },
    { role: 'editMenu', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
  ];
}

// Without a View menu the zoom shortcuts are gone too: the new zoom level for a key press, or null.
// Ctrl (Cmd on macOS) with + or =, - and 0; AltGr arrives as Ctrl+Alt and is left alone.
function zoomLevelFor(input, level, platform) {
  if (input.type !== 'keyDown' || input.alt || !(platform === 'darwin' ? input.meta : input.control)) return null;
  if (input.key === '0') return 0;
  const step = { '+': 0.5, '=': 0.5, '-': -0.5 }[input.key];
  return step ? Math.min(4, Math.max(-3, level + step)) : null; // about 58 % to 207 %
}

module.exports = { devToolsAllowed, appMenuTemplate, zoomLevelFor };
