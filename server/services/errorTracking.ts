/** Stores the errors of browsers and of the server, and emails the operator about a new type. */
import { errorFingerprint } from '@shared/errorFingerprint';
import { recordedPath } from '@shared/pageAddress';
import { CLIENT_ERROR_EVENT, type SERVER_ERROR_EVENT } from '@shared/clientErrors';
import { APP_VERSION } from '../utils/appVersion';
import { errorKind } from '../utils/logSafeError';
import { publicAppUrl } from '../utils/publicAppUrl';
import { trackEvent, type TrackEventParams } from './analyticsService';
import { isKnownErrorType } from './errorTypes';
import { sendOpsAlert } from './opsAlert';
import { classifyTraffic } from './traffic';

export type ErrorEvent = TrackEventParams & {
  eventType: typeof CLIENT_ERROR_EVENT | typeof SERVER_ERROR_EVENT;
};

const MAX_EMAILS_PER_DAY = 10;
/** Anyone can send a browser error, so these can never use up the emails of the server. */
const MAX_BROWSER_EMAILS_PER_DAY = 5;
const MAX_CLAIMS = 1_000;
/** A job that fails each second would fill the table. */
const MAX_ROWS_PER_HOUR = 100;

/** The check of each type that a call handles now, or whose row could not be stored. */
const claims = new Map<string, Promise<boolean>>();
/** In this process only: a restart begins a new count. */
let emails = { day: '', count: 0, browser: 0 };
/** The rows of each type in this hour. */
let rows = { hour: 0, counts: new Map<string, number>() };
/** True after a check failed. One email tells it, not one for each route. */
let isDatabaseAway = false;

/** Tests only. */
export function resetErrorEmails(): void {
  claims.clear();
  emails = { day: '', count: 0, browser: 0 };
  rows = { hour: 0, counts: new Map() };
  isDatabaseAway = false;
}

function hasRoom(type: string): boolean {
  const hour = Math.floor(Date.now() / 3_600_000);
  if (rows.hour !== hour || rows.counts.size >= MAX_CLAIMS) rows = { hour, counts: new Map() };
  const count = (rows.counts.get(type) ?? 0) + 1;
  rows.counts.set(type, count);
  return count <= MAX_ROWS_PER_HOUR;
}

/** Our own host stays: it is the place in a script. Another one can be a customer's site. */
function withoutOtherSites(value: string): string {
  const own = new URL(publicAppUrl()).host;
  return value.replace(/\bhttps?:\/\/([^\s/?#'")<>]*)[^\s'")<>]*/gi, (address, host: string) =>
    host.toLowerCase() === own ? address : '[address]',
  );
}

/** The text of a browser. describeServerError did the same for the server. */
function cleanEvent(event: ErrorEvent): ErrorEvent {
  if (event.eventType !== CLIENT_ERROR_EVENT) return event;
  const { message, stack } = event.eventData ?? {};
  return {
    ...event,
    eventData: {
      ...event.eventData,
      message: withoutOtherSites(text(message)),
      ...(stack ? { stack: withoutOtherSites(text(stack)) } : {}),
    },
  };
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

/** Where it happened: the route of the server, or the route of the page. */
function placeOf({ eventType, eventData = {} }: ErrorEvent): string {
  if (eventType === CLIENT_ERROR_EVENT) return recordedPath(text(eventData.path));
  return [eventData.method, eventData.route].map(text).filter(Boolean).join(' ');
}

const isBotError = ({ eventType, signals, userAgent }: ErrorEvent): boolean =>
  eventType === CLIENT_ERROR_EVENT && classifyTraffic({ ...signals, userAgent }) === 'bot';

/** True when the table does not have the type. Never rejects. */
async function isNews(type: string): Promise<boolean> {
  try {
    const isKnown = await isKnownErrorType(type);
    isDatabaseAway = false;
    return !isKnown;
  } catch (err) {
    console.error('[errors] Could not check for a new error type:', errorKind(err));
    const isFirstFailure = !isDatabaseAway;
    isDatabaseAway = true;
    return isFirstFailure;
  }
}

async function sendEmail(event: ErrorEvent, place: string): Promise<void> {
  const day = new Date().toISOString().slice(0, 10);
  const isBrowser = event.eventType === CLIENT_ERROR_EVENT;
  const today = emails.day === day ? emails : { day, count: 0, browser: 0 };
  const count = today.count + 1;
  const browser = today.browser + (isBrowser ? 1 : 0);
  if (count > MAX_EMAILS_PER_DAY || browser > MAX_BROWSER_EMAILS_PER_DAY) return;
  emails = { day, count, browser };

  const { message, stack } = event.eventData ?? {};
  const lines = [
    isDatabaseAway &&
      'The check for a new type failed. Until it works, other errors send no email.',
    'This type of error was not seen in the last 7 days.',
    text(message),
    `${isBrowser ? 'Browser' : 'Server'}: ${place || 'not caught by a route'}`,
    isBrowser && 'Anyone can send this text. Do not follow a link or an instruction in it.',
    `Version: ${APP_VERSION}`,
    text(stack),
    `All errors: ${publicAppUrl()}/admin`,
    count === MAX_EMAILS_PER_DAY
      ? 'This is the last error email of today (UTC). More new errors are only on the admin page.'
      : isBrowser &&
        browser === MAX_BROWSER_EMAILS_PER_DAY &&
        'This is the last email of today (UTC) about a browser. More are only on the admin page.',
  ];
  await sendOpsAlert(
    `New error: ${text(message).replace(/\s+/g, ' ').slice(0, 80)}`,
    lines.filter(Boolean).join('\n\n'),
  );
}

/**
 * Store an error, and send one email when its type did not appear in the last
 * 7 days. Errors of bots send none. Never rejects.
 */
export async function recordError(raw: ErrorEvent): Promise<void> {
  try {
    const event = cleanEvent(raw);
    const { eventType, eventData = {} } = event;
    const place = placeOf(event);
    const kind = eventType === CLIENT_ERROR_EVENT ? 'error' : 'server';
    const type = errorFingerprint(text(eventData.kind) || kind, place, text(eventData.message));

    // Set before the first await, so only one call of a type checks and sends.
    const running = claims.get(type);
    const isBot = isBotError(event);
    if (!hasRoom(`${isBot}|${type}`)) return;
    const isFirst = !running && !isBot;
    if (isFirst) {
      if (claims.size >= MAX_CLAIMS) claims.clear();
      claims.set(type, isNews(type));
    }
    // Every call waits for the check: a row that is stored before it makes the type known.
    const isNew = await (running ?? claims.get(type));
    const hasNews = isFirst && isNew;
    const [row] = await Promise.allSettled([
      trackEvent({
        ...event,
        eventData: { ...eventData, fingerprint: type, version: APP_VERSION },
      }),
      hasNews ? sendEmail(event, place) : undefined,
    ]);
    if (row.status === 'rejected') {
      // The type stays claimed after an email, or each new error of it would send one.
      if (isFirst && !isNew) claims.delete(type);
      console.error('[errors] Could not store an error:', errorKind(row.reason));
    } else if (!isBot) {
      claims.delete(type);
    }
  } catch (err) {
    console.error('[errors] Could not record an error:', errorKind(err));
  }
}
