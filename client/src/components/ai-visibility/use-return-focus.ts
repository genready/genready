import { useLayoutEffect, useRef } from 'react';
import { HEADING_ID } from './ui';

/**
 * For a dialog that mounts when it opens. Radix gives the focus back only to a
 * DialogTrigger, and these dialogs have none. Pass the result to
 * `onCloseAutoFocus`: the focus goes to the button that opened the dialog, or
 * to the heading of the section when that button is gone.
 */
export function useReturnFocus(): (event: Event) => void {
  const opener = useRef<Element | null>(null);
  // A layout effect runs before the effects that move the focus into the dialog.
  // Only the first run counts: Strict Mode runs it again after the move.
  useLayoutEffect(() => {
    opener.current ??= document.activeElement;
  }, []);
  return (event) => {
    event.preventDefault();
    const target = opener.current?.isConnected
      ? opener.current
      : document.getElementById(HEADING_ID);
    if (target instanceof HTMLElement) target.focus();
  };
}
