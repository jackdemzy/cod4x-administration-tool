import { useEffect, useRef } from 'react';

// Block 24 phase H: an inline dialog takes the focus when it opens, closes on Escape and hands
// the focus back to the control that opened it, so keyboard users are not left on a removed node.
export function useDialogFocus(onClose) {
  const node = useRef(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const dialog = node.current;
    if (!dialog) return undefined;
    const opener = dialog.ownerDocument.activeElement;
    dialog.focus();
    const onKey = event => {
      if (event.key !== 'Escape' || event.defaultPrevented || !close.current) return;
      close.current();
    };
    dialog.addEventListener('keydown', onKey);
    return () => {
      dialog.removeEventListener('keydown', onKey);
      if (opener && opener.isConnected && !opener.disabled && typeof opener.focus === 'function') opener.focus();
    };
  }, []);
  return node;
}
