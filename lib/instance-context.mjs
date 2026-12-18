import { useSyncExternalStore } from 'react';

// One selected server instance for every page that has an instance picker.
// shortcut: persisted in localStorage only; a per-user server-side value, if wanted, comes later.
export const INSTANCE_STORAGE_KEY = 'cod4x.ui.instance';
const listeners = new Set();
let current = '';
try { current = globalThis.localStorage?.getItem(INSTANCE_STORAGE_KEY) || ''; } catch { /* storage blocked */ }

export function getSelectedInstance() { return current; }
export function setSelectedInstance(id) {
  const next = String(id || '');
  if (next === current) return;
  current = next;
  try { globalThis.localStorage?.setItem(INSTANCE_STORAGE_KEY, next); } catch { /* storage blocked */ }
  listeners.forEach(listener => listener());
}
const subscribe = listener => { listeners.add(listener); return () => listeners.delete(listener); };
export function useSelectedInstance() {
  return [useSyncExternalStore(subscribe, getSelectedInstance, () => ''), setSelectedInstance];
}
