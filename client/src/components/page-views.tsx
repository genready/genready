import { useEffect } from 'react';
import { useLocation } from 'wouter';
import { recordedAddress } from '@shared/pageAddress';

/** What the script of Umami puts on the window. Only genready.ai has the script. */
interface Umami {
  track(change: (payload: Record<string, unknown>) => Record<string, unknown>): unknown;
}

/** Time for the page to set its title. A page that only forwards is not counted. */
const DELAY_MS = 300;

/** The last counted address. It is the referrer of the next one. */
let counted: string | undefined;

function countPageView(): void {
  const { umami } = window as { umami?: Umami };
  if (!umami) return;
  const { href, host, origin } = window.location;
  const url = recordedAddress(href, host);
  const from = counted ?? recordedAddress(document.referrer, host);
  // Umami takes a referrer that is one of our pages without the origin.
  const referrer = from.startsWith(`${origin}/`) ? from.slice(origin.length) : from;
  counted = url;
  umami.track((payload) => ({ ...payload, url, referrer }));
}

/**
 * Counts the page views. The script does not count them itself (data-auto-track
 * in client/index.html): it would send the full address, and an address can
 * hold a token. Without this code, nothing is sent.
 */
export function PageViews() {
  const [location] = useLocation();
  useEffect(() => {
    const timer = setTimeout(countPageView, DELAY_MS);
    return () => clearTimeout(timer);
  }, [location]);
  return null;
}
