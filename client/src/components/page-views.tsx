import { useEffect } from 'react';
import { useLocation } from 'wouter';
import { recordedAddress } from '@shared/pageAddress';
import { trackEvent } from '@/lib/analytics';
import { isAutomated } from '@/lib/automated';

/** What the script of Umami puts on the window. Only genready.ai has the script. */
interface Umami {
  track(change: (payload: Record<string, unknown>) => Record<string, unknown>): unknown;
}

/** One place that counts page views. Each has its own memory: the script of Umami can be late. */
interface Counter {
  send(address: string, from: string): void;
  /** The last counted address. It is the referrer of the next one. */
  last?: string;
  /** True when the page on the screen is counted. */
  done: boolean;
}

/** Time for the page to set its title. A page that only forwards is not counted. */
const DELAY_MS = 300;

/** The script is async, so a slow one can come after the first page view. */
const hasScript = () => 'umami' in window && Boolean(window.umami);
const scriptTag = () => document.querySelector('script[data-website-id]');

const ownTable: Counter = {
  done: false,
  send(address, from) {
    trackEvent('page_view', {
      path: new URL(address).pathname,
      ...(from ? { referrer: from } : {}),
    });
  },
};

const umami: Counter = {
  done: false,
  send(url, from) {
    const { origin } = window.location;
    // Umami takes a referrer that is one of our pages without the origin.
    const referrer = from.startsWith(`${origin}/`) ? from.slice(origin.length) : from;
    (window as { umami?: Umami }).umami?.track((payload) => ({ ...payload, url, referrer }));
  },
};

function count(counter: Counter): void {
  const { href, host } = window.location;
  const address = recordedAddress(href, host);
  const from = counter.last ?? recordedAddress(document.referrer, host);
  counter.last = address;
  counter.done = true;
  counter.send(address, from);
}

const countInUmami = () => {
  if (hasScript()) count(umami);
};

/**
 * What only a person does. `scroll` is not here: a script and a link to a part
 * of the page move the page too.
 */
const ACTIONS = ['wheel', 'touchmove', 'pointerdown', 'keydown'] as const;

/** Tells our own table that a person uses the page, once for each visitor code (one UTC day). */
function watchVisitor(): () => void {
  let toldOn: string | undefined;
  const onAction = () => {
    const today = new Date().toISOString().slice(0, 10);
    if (toldOn === today) return;
    toldOn = today;
    trackEvent('visitor_active');
  };
  for (const type of ACTIONS) window.addEventListener(type, onAction, { passive: true });
  return () => {
    for (const type of ACTIONS) window.removeEventListener(type, onAction);
  };
}

/** True when the next change of the address belongs to the same visit. */
let sameVisit = false;

/** Call this right before a page replaces its own address: it stays one view. */
export function continuePageView(): void {
  sameVisit = true;
}

/**
 * Counts the page views, in our own table and in Umami. The script of Umami
 * does not count them itself (data-auto-track in client/index.html): it would
 * send the full address, and an address can hold a token. Without this code,
 * nothing is sent. An automated browser is no visitor, so Umami never hears
 * of it. Our own table labels it (server/services/traffic.ts).
 */
export function PageViews() {
  const [location] = useLocation();
  useEffect(watchVisitor, []);
  useEffect(() => {
    const counters = isAutomated() ? [ownTable] : [ownTable, umami];
    const open = counters.filter((counter) => !(sameVisit && counter.done));
    sameVisit = false;
    for (const counter of open) counter.done = false;
    const timer = setTimeout(() => {
      if (open.includes(ownTable)) count(ownTable);
      if (!open.includes(umami)) return;
      if (hasScript()) count(umami);
      else scriptTag()?.addEventListener('load', countInUmami, { once: true });
    }, DELAY_MS);
    return () => {
      clearTimeout(timer);
      scriptTag()?.removeEventListener('load', countInUmami);
    };
  }, [location]);
  return null;
}
