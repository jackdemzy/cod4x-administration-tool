import test from 'node:test';
import assert from 'node:assert/strict';
import { attachDialogFocus } from '../lib/use-dialog-focus.mjs';

// Block 24 phase H: the DOM part of useDialogFocus (the browser test in a11y.test.mjs covers the hook).
function fakeDom() {
  const doc = { activeElement: null };
  const element = (name, extra = {}) => ({ name, isConnected: true, disabled: false, ownerDocument: doc, listeners: new Map(), focus() { doc.activeElement = this; },
    addEventListener(type, fn) { this.listeners.set(type, fn); }, removeEventListener(type, fn) { if (this.listeners.get(type) === fn) this.listeners.delete(type); }, ...extra });
  return { doc, element };
}

test('dialog focus: takes the focus, closes on Escape only, gives the focus back', () => {
  const { doc, element } = fakeDom();
  const opener = element('opener'), dialog = element('dialog');
  opener.focus();
  let closed = 0;
  const detach = attachDialogFocus(dialog, () => { closed++; });
  assert.equal(doc.activeElement, dialog);
  dialog.listeners.get('keydown')({ key: 'Enter', defaultPrevented: false });
  dialog.listeners.get('keydown')({ key: 'Escape', defaultPrevented: true });
  assert.equal(closed, 0, 'other keys and handled Escape do not close');
  dialog.listeners.get('keydown')({ key: 'Escape', defaultPrevented: false });
  assert.equal(closed, 1);
  detach();
  assert.equal(dialog.listeners.size, 0, 'listener removed');
  assert.equal(doc.activeElement, opener, 'focus back on the opener');
});

test('dialog focus: no focus return to a removed or disabled opener', () => {
  for (const state of [{ isConnected: false }, { disabled: true }]) {
    const { doc, element } = fakeDom();
    const opener = element('opener'), dialog = element('dialog');
    opener.focus();
    const detach = attachDialogFocus(dialog, () => {});
    Object.assign(opener, state);
    detach();
    assert.equal(doc.activeElement, dialog, JSON.stringify(state));
  }
});
