import { useRef } from 'react';

/**
 * For the content of a dialog that opens without a <DialogTrigger>. Radix gives
 * the focus back only to a trigger, so without this the focus is lost on close.
 */
export function useFocusReturn() {
  const opener = useRef<Element | null>(null);
  return {
    // Radix calls this before it moves the focus into the dialog.
    onOpenAutoFocus: () => {
      opener.current = document.activeElement;
    },
    onCloseAutoFocus: (event: Event) => {
      event.preventDefault();
      if (opener.current instanceof HTMLElement) opener.current.focus();
    },
  };
}
