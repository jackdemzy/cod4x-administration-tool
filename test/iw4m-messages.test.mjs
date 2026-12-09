import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { IW4M_MESSAGES, IW4M_CODES, iw4mMessage } from '../lib/iw4m-messages.mjs';

// The code list of the plan's Global Constraints is the contract.
const plan = fs.readFileSync(new URL('../docs/superpowers/plans/2026-12-09-iw4madmin-integration.md', import.meta.url), 'utf8');
const codesLine = plan.split('\n').find(line => line.startsWith('- **Codes**'));

test('every planned code has non-empty en and de messages', () => {
  const planned = [...codesLine.matchAll(/`([A-Z0-9_]+)`/g)].map(match => match[1]);
  assert.ok(planned.length >= 29, `found ${planned.length} codes in the plan`);
  for (const code of planned) {
    assert.ok(IW4M_MESSAGES[code], `${code} has no message`);
    assert.ok(iw4mMessage(code, 'en').trim(), `${code} en`);
    assert.ok(iw4mMessage(code, 'de').trim(), `${code} de`);
    assert.notEqual(iw4mMessage(code, 'en'), iw4mMessage(code, 'de'), `${code} is translated`);
  }
  assert.deepEqual([...IW4M_CODES].sort(), [...new Set(planned)].sort());
});

test('English is the default language; unknown codes echo the code', () => {
  assert.equal(iw4mMessage('IW4M_NOT_RUNNING'), 'IW4MAdmin is not running.');
  assert.equal(iw4mMessage('IW4M_NOT_RUNNING', 'de'), 'IW4MAdmin läuft nicht.');
  assert.equal(iw4mMessage('SOMETHING_ELSE', 'de'), 'SOMETHING_ELSE');
  for (const inherited of ['toString', '__proto__', 'constructor', 'hasOwnProperty']) assert.equal(iw4mMessage(inherited, 'en'), inherited);
});
