import { z } from 'zod';
import { redactSecretPath } from './redactSecretPath';

/**
 * Browser errors, sent to POST /api/client-errors and stored in app_events as
 * `client_error`. Before this, a crash in someone's browser reached only that
 * browser's console, so nobody ever saw it.
 *
 * Everything here is free text from a browser, so it is capped and scrubbed
 * before it is stored: URLs lose their query string and fragment (reset links
 * carry tokens there), and email addresses and long digit runs are redacted.
 */
export const CLIENT_ERROR_EVENT = 'client_error';
/** An answer with status 500 or higher, or an exception that no route caught. */
export const SERVER_ERROR_EVENT = 'server_error';

export const CLIENT_ERROR_KINDS = ['error', 'unhandledrejection', 'render', 'hydration'] as const;

const MAX_MESSAGE = 500;
const MAX_STACK = 4000;
/** Read no more than this of a text. The body of a request can have 100 KB. */
const MAX_READ = 8000;

const readText = (text: string, max: number): string =>
  scrubClientErrorText(text.slice(0, MAX_READ)).slice(0, max);

export function scrubClientErrorText(text: string): string {
  return (
    redactSecretPath(text)
      .replace(/(https?:\/\/[^\s?#)'"]+)[?#][^\s)'"]*/g, '$1')
      // The lookbehind starts a match only where a run starts, so the scan stays
      // linear (audit run-3 batch 2: 8 s on 100 KB before login).
      .replace(/(?<![^\s@()<>'"])[^\s@()<>'"]+@[^\s@()<>'"]+\.[a-z]{2,}/gi, '[email]')
      .replace(/\d{9,}/g, '[number]')
  );
}

/** The page the error happened on, as a path with no query or fragment. */
export function clientErrorPath(path: string): string {
  return redactSecretPath(path.split(/[?#]/)[0]).slice(0, 300) || '/';
}

export const clientErrorSchema = z.object({
  kind: z.enum(CLIENT_ERROR_KINDS),
  message: z
    .string()
    .trim()
    .min(1)
    .transform((s) => readText(s, MAX_MESSAGE)),
  stack: z
    .string()
    .optional()
    .transform((s) => (s ? readText(s, MAX_STACK) : undefined)),
  path: z.string().transform(clientErrorPath),
  /** The main script of the page. An old one shows a tab from before a release. */
  entry: z
    .string()
    .max(60)
    .regex(/^[\w.-]+$/)
    .optional()
    .catch(undefined),
});

export type ClientErrorReport = z.infer<typeof clientErrorSchema>;
