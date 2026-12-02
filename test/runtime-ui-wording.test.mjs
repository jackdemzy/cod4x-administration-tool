import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const source = await fs.readFile(new URL('../cod4x-control-improved.jsx', import.meta.url), 'utf8');

// Supplementary source checks: native behavior is covered by separate gates.
test('both Core-search labels refer to dedicated cores, never the client', () => {
  assert.doesNotMatch(source, /Auto-search for iw3mp\.exe/);
  assert.match(source, /Search for dedicated server cores/);
});

test('home help distinguishes instance data from Core working directory', () => {
  assert.doesNotMatch(source, /Arbeitsverzeichnis des Servers;|Server working directory;/);
  assert.match(source, /Instance data directory \(fs_homepath\); the OS working directory is the Core directory/);
});

test('instance note scopes local starts without stale or global gate claims', () => {
  assert.doesNotMatch(source, /Noch kein bestätigtes natives Zwei-Server-Gate|Native two-server gate is not yet confirmed/);
  assert.match(source, /Local starts bind to 127\.0\.0\.1; passing isolated tests does not constitute a full release approval/);
});

test('issue #102: Start and Restart ask first when the vault is locked; any doubt lets the start go ahead', () => {
  const helper = source.slice(source.indexOf('async function lockedVaultConfirmed'), source.indexOf('async function launch('));
  assert.match(helper, /apiFetch\(apiUrl\("\/api\/credentials\/vault"\)\)/);
  assert.match(helper, /if\(!r\.ok\)return true;/);
  assert.match(helper, /if\(!vault\?\.initialized\|\|!vault\.locked\)return true;/);
  assert.match(helper, /window\.confirm\(/);
  assert.match(helper, /catch\{return true\}/);
  assert.match(helper, /The vault is locked\. A stored RCON password and master token will not be passed to this run/);
  assert.match(helper, /Der Tresor ist gesperrt\./);
  assert.match(source, /onClick=\{\(\)=>launch\(instance\.id,"start"\)\}>Start<\/button>/);
  assert.match(source, /onClick=\{\(\)=>launch\(instance\.id,"restart"\)\}>Restart<\/button>/);
  // Codex #105: single flight while the vault state is read (double click), busy cleared on Cancel.
  assert.match(source, /async function launch\(instanceId,kind\)\{if\(launching\.current\|\|busy\)return;launching\.current=true;setBusy\(true\);/);
  assert.match(source, /else setBusy\(false\)\}finally\{launching\.current=false\}/);
  assert.doesNotMatch(source, /request\(`\/api\/instances\/\$\{instance\.id\}\/(?:start|restart)`/);
});
