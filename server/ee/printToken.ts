import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { deriveSubKey } from '../auth';

/**
 * The print token of a client report. The report PDF is rendered by a headless
 * browser that has no login. This token is the one thing it holds: it names
 * one owner and one client and it ends after 120 seconds.
 *
 * Where it may appear: in the Cookie header of the headless browser, set by
 * renderPdf through `extraCookies`, and in the memory of the server. It is
 * never put in a URL, a response body or a log line, and never in a cache key.
 *
 * It is signed with a key that is derived from the JWT secret for this one
 * purpose, so it is useless as a session token and no session token is useful
 * here.
 */
export const PRINT_TOKEN_TTL_MS = 120_000;

const KEY_LABEL = 'client-report-print';
const MAX_TOKEN_CHARS = 1_000;

const payloadSchema = z.object({
  o: z.string().min(1).max(100),
  c: z.string().min(1).max(100),
  e: z.number().int(),
});

const sign = (key: Buffer, part: string): Buffer => createHmac('sha256', key).update(part).digest();

const defaultKey = (): Buffer => deriveSubKey(KEY_LABEL);

/** "<payload>.<mac>", both base64url. */
export function signPrintToken(
  p: { ownerId: string; clientId: string },
  now: Date,
  key: Buffer = defaultKey(),
): string {
  const payload = Buffer.from(
    JSON.stringify({ o: p.ownerId, c: p.clientId, e: now.getTime() + PRINT_TOKEN_TTL_MS }),
  ).toString('base64url');
  return `${payload}.${sign(key, payload).toString('base64url')}`;
}

/**
 * The owner of the token and the time it was signed, when it is genuine, for
 * this client and not ended. Null for anything else, with no reason: the route
 * answers one 404. The print data uses `issuedAt` as its time, so it agrees
 * with the PDF cache version that the PDF request read at that time, also when
 * a day ends between the two.
 */
export function verifyPrintToken(
  token: string,
  clientId: string,
  now: Date,
  key: Buffer = defaultKey(),
): { ownerId: string; issuedAt: Date } | null {
  if (typeof token !== 'string' || token.length > MAX_TOKEN_CHARS) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, mac] = parts;

  const expected = sign(key, payload);
  const given = Buffer.from(mac, 'base64url');
  // Only the one canonical text of a MAC: the last character of a base64url MAC has bits that decoding drops.
  if (given.toString('base64url') !== mac) return null;
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;

  let parsed;
  try {
    parsed = payloadSchema.safeParse(
      JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')),
    );
  } catch {
    return null;
  }
  if (!parsed.success) return null;
  const { o, c, e } = parsed.data;
  const at = now.getTime();
  // Also refuse a token from the future: a clock that went back must not extend it.
  if (c !== clientId || at > e || at < e - PRINT_TOKEN_TTL_MS) return null;
  return { ownerId: o, issuedAt: new Date(e - PRINT_TOKEN_TTL_MS) };
}
