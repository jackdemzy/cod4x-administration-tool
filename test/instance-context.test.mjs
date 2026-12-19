import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.localStorage = { store: {}, getItem(k) { return this.store[k] ?? null; }, setItem(k, v) { this.store[k] = v; } };
const { getSelectedInstance, setSelectedInstance, INSTANCE_STORAGE_KEY } = await import('../lib/instance-context.mjs');

test('selected instance is shared and persisted', () => {
  assert.equal(getSelectedInstance(), '');
  setSelectedInstance('public-01');
  assert.equal(getSelectedInstance(), 'public-01');
  assert.equal(globalThis.localStorage.getItem(INSTANCE_STORAGE_KEY), 'public-01');
  setSelectedInstance(null);
  assert.equal(getSelectedInstance(), '');
});
