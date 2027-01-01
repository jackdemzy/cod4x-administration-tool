import test from 'node:test';
import assert from 'node:assert/strict';
import { confirmLeave } from '../lib/unsaved.mjs';

test('leaving asks only while an editor is marked unsaved', () => {
  let marked = false, asked = 0;
  globalThis.document = { querySelector: selector => (marked && selector === '[data-unsaved]' ? {} : null) };
  globalThis.window = { confirm: () => { asked += 1; return false; } };
  try {
    assert.equal(confirmLeave(false), true);
    assert.equal(asked, 0);
    marked = true;
    assert.equal(confirmLeave(false), false);
    assert.equal(asked, 1);
  } finally { delete globalThis.document; delete globalThis.window; }
});
