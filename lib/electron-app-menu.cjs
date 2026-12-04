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

module.exports = { devToolsAllowed, appMenuTemplate };
