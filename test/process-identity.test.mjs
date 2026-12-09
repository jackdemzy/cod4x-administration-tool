import test from 'node:test';
import assert from 'node:assert/strict';
import { linuxProcessIdentity, windowsProcessIdentity, identityMatches } from '../lib/process-identity.mjs';
import * as b3Runtime from '../lib/b3-runtime.mjs';

test('b3-runtime re-exports the shared identity functions unchanged', () => {
  assert.equal(b3Runtime.identityMatches, identityMatches);
  assert.equal(b3Runtime.linuxProcessIdentity, linuxProcessIdentity);
  assert.equal(b3Runtime.windowsProcessIdentity, windowsProcessIdentity);
});

test('identity rules are strict on Linux and Windows', () => {
  const expected = { argv: ['/usr/bin/dotnet', 'Lib/IW4MAdmin.dll', '--no-confirm'], startTime: 's1' };
  assert.equal(identityMatches({ alive: true, argv: expected.argv, uid: 1000, startTime: 's1' }, expected, 'linux', 1000), true);
  assert.equal(identityMatches({ alive: true, argv: expected.argv, uid: 1001, startTime: 's1' }, expected, 'linux', 1000), false);
  assert.equal(identityMatches({ alive: true, argv: expected.argv, uid: 1000, startTime: 's2' }, expected, 'linux', 1000), false);
  assert.equal(identityMatches({ alive: true, argv: [...expected.argv, '--extra'], uid: 1000, startTime: 's1' }, expected, 'linux', 1000), false);
  assert.equal(identityMatches({ alive: false }, expected, 'linux', 1000), false);
  assert.equal(identityMatches({ alive: true, commandLine: '"C:\\Program Files\\dotnet\\dotnet.exe" Lib/IW4MAdmin.dll --no-confirm', startTime: 's1' }, { argv: ['C:\\Program Files\\dotnet\\dotnet.exe', 'Lib/IW4MAdmin.dll', '--no-confirm'], startTime: 's1' }, 'win32'), true);
  assert.equal(identityMatches({ alive: true, commandLine: 'dotnet Other.dll', startTime: 's1' }, { argv: ['dotnet', 'Lib/IW4MAdmin.dll'], startTime: 's1' }, 'win32'), false);
});

test('linuxProcessIdentity reads argv, uid and start time from /proc', async () => {
  const files = {
    '/proc/42/cmdline': Buffer.from('dotnet\0Lib/IW4MAdmin.dll\0--no-confirm\0'),
    '/proc/42/status': 'Name:\tdotnet\nUid:\t1000\t1000\t1000\t1000\n',
    '/proc/42/stat': `42 (dot net) S ${Array.from({ length: 18 }, (_, i) => i + 1).join(' ')} 777 rest`
  };
  const readFile = async file => { if (!(file in files)) { const error = new Error('missing'); error.code = 'ENOENT'; throw error; } return files[file]; };
  assert.deepEqual(await linuxProcessIdentity(42, { readFile }), { alive: true, argv: ['dotnet', 'Lib/IW4MAdmin.dll', '--no-confirm'], uid: 1000, startTime: '777' });
  assert.deepEqual(await linuxProcessIdentity(43, { readFile }), { alive: false });
});

test('windowsProcessIdentity parses PowerShell output and fails closed', async () => {
  const found = await windowsProcessIdentity(7, { execFileAsync: async () => ({ stdout: '{"found":true,"commandLine":"dotnet Lib/IW4MAdmin.dll","createdAt":"2026-12-09T00:00:00.0000000Z"}' }) });
  assert.deepEqual(found, { alive: true, commandLine: 'dotnet Lib/IW4MAdmin.dll', startTime: '2026-12-09T00:00:00.0000000Z' });
  assert.deepEqual(await windowsProcessIdentity(7, { execFileAsync: async () => ({ stdout: '{"found":false}' }) }), { alive: false });
  assert.deepEqual(await windowsProcessIdentity(7, { execFileAsync: async () => { throw new Error('boom'); } }), { alive: null, error: 'PROCESS_INSPECTION_FAILED' });
});
