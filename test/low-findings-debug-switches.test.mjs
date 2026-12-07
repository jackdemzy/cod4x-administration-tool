import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';

// Native security check 2026-12-07, low finding 1: the packaged app opened a Chrome DevTools endpoint
// on 127.0.0.1 when started with --remote-debugging-port. The packaged app now exits at once.
const require = createRequire(import.meta.url);
const { forbiddenDebugSwitches, FORBIDDEN_DEBUG_SWITCHES } = require('../lib/electron-debug-switches.cjs');

test('remote debugging and inspector switches are found in every spelling Chromium accepts', () => {
  const exe = 'COD4X CONTROL.exe';
  assert.deepEqual(forbiddenDebugSwitches([exe, '--remote-debugging-port=9222'], 'win32'), ['remote-debugging-port']);
  assert.deepEqual(forbiddenDebugSwitches([exe, '--remote-debugging-port', '9222'], 'linux'), ['remote-debugging-port']);
  assert.deepEqual(forbiddenDebugSwitches([exe, '--REMOTE-DEBUGGING-PORT=0'], 'win32'), ['remote-debugging-port'], 'Windows switch names are case-insensitive');
  assert.deepEqual(forbiddenDebugSwitches([exe, '/remote-debugging-port=0'], 'win32'), ['remote-debugging-port'], 'Windows also accepts a slash');
  assert.deepEqual(forbiddenDebugSwitches([exe, '-remote-debugging-pipe'], 'linux'), ['remote-debugging-pipe']);
  assert.deepEqual(forbiddenDebugSwitches([exe, '--inspect-brk=9229', '--js-flags=--expose-gc'], 'linux'), ['inspect-brk', 'js-flags']);
  assert.deepEqual(forbiddenDebugSwitches([exe, '--remote-allow-origins=*'], 'linux'), ['remote-allow-origins']);
});

test('ordinary arguments and arguments after "--" are not switches', () => {
  assert.deepEqual(forbiddenDebugSwitches(['app', '--user-data-dir=C:\\x', '--cod4x-backend-only'], 'win32'), []);
  assert.deepEqual(forbiddenDebugSwitches(['app', '--', '--remote-debugging-port=1'], 'linux'), []);
  assert.deepEqual(forbiddenDebugSwitches(['app', '/remote-debugging-port=1'], 'linux'), [], 'a slash is a path on Linux');
  assert.deepEqual(forbiddenDebugSwitches(undefined, 'linux'), []);
});

test('the list covers the DevTools, Node inspector and V8 flag switches', () => {
  for (const name of ['remote-debugging-port', 'remote-debugging-pipe', 'remote-debugging-address', 'remote-allow-origins', 'inspect', 'inspect-brk', 'inspect-port', 'debug', 'debug-brk', 'js-flags']) assert.ok(FORBIDDEN_DEBUG_SWITCHES.includes(name), name);
});

test('electron-main exits before anything else when a packaged app sees such a switch', async () => {
  const main = await fs.readFile(new URL('../electron-main.cjs', import.meta.url), 'utf8');
  const check = main.indexOf('refuseDebugSwitches(');
  assert.ok(check > 0, 'the check is called');
  assert.ok(check < main.indexOf('requestSingleInstanceLock'), 'before the single instance lock');
  assert.ok(check < main.indexOf('app.whenReady'), 'before the app is ready');
  assert.match(main, /app\.isPackaged/);
  assert.match(main, /app\.commandLine\.hasSwitch/);
  assert.match(main, /app\.exit\(/);
});
