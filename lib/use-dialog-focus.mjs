import { useEffect, useRef } from 'react';

// Block 24 phase H: an inline dialog takes the focus when it opens, closes on Escape and hands
// the focus back to the control that opened it, so keyboard users are not left on a removed node.
// attachDialogFocus holds the DOM part so it can be tested without a browser.
export function attachDialogFocus(dialog, close) {
  const opener = dialog.ownerDocument?.activeElement;
  const container = dialog.parentElement;
  dialog.focus();
  const onKey = event => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    close();
  };
  dialog.addEventListener('keydown', onKey);
  return () => {
    dialog.removeEventListener('keydown', onKey);
    if (opener && opener !== dialog && opener.isConnected && !opener.disabled && typeof opener.focus === 'function') { opener.focus(); return; }
    // The opener is gone (for example the "Verify host key" button after the key was pinned):
    // keep the keyboard user in the section the dialog was in rather than on <body>.
    for (let node = container; node; node = node.parentElement) {
      if (!node.isConnected) continue;
      if (node.tabIndex < 0 && !node.hasAttribute('tabindex')) node.setAttribute('tabindex', '-1');
      node.focus();
      return;
    }
  };
}

export function useDialogFocus(onClose) {
  const node = useRef(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => node.current ? attachDialogFocus(node.current, () => close.current?.()) : undefined, []);
  return node;
}
