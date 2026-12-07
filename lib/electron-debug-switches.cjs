'use strict';

// Native security check 2026-12-07 (low finding 1): started with --remote-debugging-port the packaged
// app opened a Chrome DevTools endpoint on 127.0.0.1, and whoever can reach it steers the window and
// its signed-in session. The RunAsNode, NODE_OPTIONS and --inspect fuses are already off (issue #67);
// Chromium's own debugging switches have no fuse, so the packaged app refuses to run with them.
// Pure function so the rules are tested without Electron.

const FORBIDDEN_DEBUG_SWITCHES = Object.freeze([
  'remote-debugging-port', 'remote-debugging-pipe', 'remote-debugging-address', 'remote-debugging-io-pipes', 'remote-allow-origins',
  'inspect', 'inspect-brk', 'inspect-port', 'inspect-publish-uid', 'debug', 'debug-brk', 'js-flags',
]);

// Chromium reads "--name", "-name" and (Windows only) "/name", with an optional "=value"; switch names
// are case-insensitive on Windows; everything after a bare "--" is an argument, not a switch.
function forbiddenDebugSwitches(argv, platform = process.platform) {
  const found = [];
  for (const raw of Array.isArray(argv) ? argv.slice(1) : []) {
    const value = String(raw);
    if (value === '--') break;
    const match = /^(?:--|-)([^=]+)/.exec(value) || (platform === 'win32' ? /^\/([^=]+)/.exec(value) : null);
    if (!match) continue;
    const name = platform === 'win32' ? match[1].toLowerCase() : match[1];
    if (FORBIDDEN_DEBUG_SWITCHES.includes(name) && !found.includes(name)) found.push(name);
  }
  return found;
}

module.exports = { FORBIDDEN_DEBUG_SWITCHES, forbiddenDebugSwitches };
