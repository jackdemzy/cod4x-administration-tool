import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { existsSync, readFileSync } from 'node:fs';

const source = fileURLToPath(new URL('../', import.meta.url));
async function load() {
  const bundle = await build({
    stdin: { contents: `import React from 'react'; import {renderToStaticMarkup} from 'react-dom/server'; import * as view from './lib/instance-join-diagnosis.jsx'; export const render = (name, props) => renderToStaticMarkup(React.createElement(view[name], props)); export const describe = view.describeJoinCheck;`, resolveDir: source, loader: 'jsx' },
    bundle: true, platform: 'node', format: 'esm', write: false, jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
    banner: { js: `import {createRequire as testCreateRequire} from 'node:module'; const require = testCreateRequire(${JSON.stringify(new URL('../package.json', import.meta.url).href)});` },
  });
  return import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
}
const nativeCompilerAvailable = process.platform === 'win32' || existsSync(new URL('../node_modules/@esbuild/linux-x64/bin/esbuild', import.meta.url));
const skip = nativeCompilerAvailable ? false : 'Shared Windows dependencies do not contain native Linux esbuild; UI renderer verified on Windows separately';
const detail = { status: 'STOPPED', port: 28960, owners: [{ pid: 7, name: 'iw3mp' }], gameClient: true, ownersKnown: true, latencyMs: 2, map: 'mp_backlot', clients: 18, maxClients: 18, version: '21.2', detected: '21.2', label: '21.3', commit: 'abcdef0', missing: ['main/xbase_00.iwd'], rules: 1, state: 'REGISTERING', publicAddress: null, checkedAt: '2026-12-04T20:00:00.000Z', profiles: ['Public'], reason: 'EACCES', files: ['main/xbase_00.iwd'] };

test('every code the backend can return has an English and a German text', { skip }, async () => {
  const { describe } = await load();
  const codes = [...new Set(readFileSync(new URL('../lib/join-diagnosis.mjs', import.meta.url), 'utf8').match(/'JOIN_[A-Z_]+'/g).map(code => code.slice(1, -1)))];
  assert.ok(codes.length >= 30, `found ${codes.length} codes`);
  for (const code of codes) {
    const [en, de] = [describe({ code, detail }, false), describe({ code, detail }, true)];
    assert.notEqual(en, code, `${code} has no text`);
    assert.notEqual(de, en, `${code} has no German text`);
    assert.doesNotMatch(en, /undefined/, code);
  }
});

test('the report names the cause and the connect address; the panel starts closed without fetching', { skip }, async () => {
  const { render } = await load();
  const diagnosis = { verdict: 'PROBLEM', connect: '127.0.0.1:28960', checkedAt: '2026-12-04T20:00:00.000Z', checks: [{ id: 'port', status: 'FAIL', code: 'JOIN_CLIENT_PORT_TAKEN', detail: { port: 28960, owners: [{ pid: 7, name: 'iw3mp' }], gameClient: true } }] };
  const en = render('JoinDiagnosisReport', { diagnosis, de: false });
  assert.match(en, /role="alert"/);
  assert.match(en, /connect 127\.0\.0\.1:28960/);
  assert.match(en, /iw3mp\.exe \(PID 7\)/);
  assert.match(en, /\+set net_port 28970/);
  const clash = render('JoinDiagnosisReport', { diagnosis: { ...diagnosis, checks: [{ ...diagnosis.checks[0], detail: { ...diagnosis.checks[0].detail, port: 28970 } }] }, de: false });
  assert.match(clash, /\+set net_port 28971/, 'the suggested client port is never the server port');
  assert.match(render('JoinDiagnosisReport', { diagnosis, de: true }), /Beitreten mit/);
  const panel = render('InstanceJoinDiagnosis', { instance: { id: 'public-01' }, de: false, request: () => { throw new Error('SSR must not fetch'); } });
  assert.match(panel, /Join diagnosis \(players cannot join\)/);
  assert.match(panel, /Run diagnosis/);
  assert.doesNotMatch(panel, /server\.manage/, 'the permission note only follows a refused run');
});
