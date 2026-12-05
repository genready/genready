/**
 * Error text that is safe for the log. Database errors carry the query
 * parameters in their message (Drizzle "params: ..."), and API errors can
 * echo the request. So the log gets either the message with every email
 * address taken out, or only the error name and code.
 */
// The lookbehind starts a match only where a run starts, so the scan stays
// linear on long error text (audit run-3 batch 2: 7.7 s on 100 KB).
const EMAIL_RE = /(?<![^\s@<>()"',;:])[^\s@<>()"',;:]+@[^\s@<>()"',;:]+/g;

export function scrubEmails(text: string): string {
  return text.replace(EMAIL_RE, '[email]');
}

/** The error message, with any email address taken out. */
export function errorText(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return scrubEmails(message);
}

/**
 * Only the error name and the code of the error or its cause (a Postgres
 * SQLSTATE such as 23505). No message, so no query parameter reaches the log.
 */
export function errorKind(error: unknown): string {
  if (!(error instanceof Error)) return typeof error;
  const withCode = error as Error & { code?: unknown; cause?: { code?: unknown } };
  const code = withCode.cause?.code ?? withCode.code;
  return typeof code === 'string' || typeof code === 'number'
    ? `${error.name} (${code})`
    : error.name;
}
