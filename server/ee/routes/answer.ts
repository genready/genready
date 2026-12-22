import type { Response } from 'express';
import { agencyErrorAnswer } from '../errors';

/**
 * Answer an error of an agency route. An agency rule gets its status, code and
 * text. Any other error is a 500 with a fixed text. The log line holds the
 * action and the error class: no message, because the message of a database
 * error can hold an email address or a token.
 */
export function answerError(res: Response, what: string, err: unknown): void {
  const known = agencyErrorAnswer(err);
  if (known) {
    res.status(known.status).json({ code: known.code, message: known.message });
    return;
  }
  const kind = err instanceof Error ? err.name : 'unknown';
  console.error(`[ee] ${what} failed (${kind})`);
  if (res.headersSent) return;
  res.status(500).json({ code: 'INTERNAL_ERROR', message: 'Something went wrong. Try again.' });
}

/** The 404 of an id that is not a UUID or that matches no row. */
export function notFound(res: Response, code: string, message: string): void {
  res.status(404).json({ code, message });
}
