import { useEffect, useRef } from 'react';
import { stripCallbackParams } from '@/lib/search-console';

/**
 * Reads the parameters that an OAuth callback adds to the address, once per mount. `handle` shows
 * the result and returns true when the parameters were for it. They are then removed from the
 * address, so a reload does not repeat the message. `keys` defaults to the Search Console ones.
 */
export function useCallbackParams(
  handle: (params: URLSearchParams) => boolean,
  keys?: readonly string[],
): void {
  const done = useRef(false);
  useEffect(() => {
    if (done.current) return;
    done.current = true;
    const { pathname, search, hash } = window.location;
    if (!handle(new URLSearchParams(search))) return;
    window.history.replaceState(
      window.history.state,
      '',
      `${pathname}${stripCallbackParams(search, keys)}${hash}`,
    );
  }, [handle, keys]);
}
