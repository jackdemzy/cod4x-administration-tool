// An editor with unsaved input renders an element with data-unsaved; whatever would unmount it asks first.
// shortcut: covers the file, code and plugin editors and schedules; small settings forms are not marked.
export function confirmLeave(de) {
  return !document.querySelector('[data-unsaved]')
    || window.confirm(de ? 'Ungespeicherte Eingaben gehen verloren. Trotzdem wechseln?' : 'Unsaved input will be lost. Leave anyway?');
}
