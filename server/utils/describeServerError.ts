import { ZodError } from 'zod';
import { scrubClientErrorText } from '@shared/clientErrors';

export interface ErrorDescription {
  message: string;
  stack?: string;
}

const MAX_MESSAGE = 500;
/** Of the error itself when it has a cause. A long query would push the cause out. */
const MAX_WITH_CAUSE = 280;
const MAX_STACK_LINES = 15;
const MAX_STACK_LINE = 300;
/** Read no more than this of a message. */
const MAX_READ = 5_000;

/** Not file://, which is a place in our code. */
const ADDRESS = /\b(?:https?|wss?|postgres(?:ql)?|mysql|rediss?|ftp):\/\/[^\s'")<>]+/gi;
/** What Node names after a failed connection: `connect ECONNREFUSED ::1:5432`. */
const NETWORK_ADDRESS = /\b(getaddrinfo|connect|query[A-Za-z]*) (E[A-Z_]+) \S+/g;
const IP_ADDRESS = /\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b/g;
/**
 * A host without its scheme. Not a file name, and not a part of our code, such
 * as `res.foo is not a function` or `page.goto: Timeout`.
 */
const HOST =
  /(?<![\w.@-])(?!(?:page|browser|browserType|locator|frame)\.\w+:)(?:[A-Za-z\d-]+\.)+(?!(?:[cm]?[jt]sx?|json|html|css|map|sql|txt|xml|pdf|png|jpe?g|svg|node|env)\b)[a-z]{2,}(?!\w|\.\w| is not (?:a|an|iterable|defined)\b)\.?(?::\d+)?(?:\/[^\s'"),]*)?/g;
const SECRET =
  /\bBearer [^\s"']+|\beyJ[\w-]*\.[\w.-]+|\b(?:sk-|(?:sk|pk|rk|whsec|gr|re)_)(?=[\w-]*\d)[\w-]{8,}/g;
/** The answer of another service, at the end of a message. */
const ANSWER_BODY = /\bBody: .*/s;

type ErrorLike = { name?: unknown; message: string; code?: unknown; cause?: unknown };

function isErrorLike(value: unknown): value is ErrorLike {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { message?: unknown }).message === 'string'
  );
}

/** Takes out what a person or a customer's site put into the text. */
function withoutValues(text: string, code: unknown): string {
  // Drizzle puts the values of a query behind this word.
  const [query] = text.slice(0, MAX_READ).split(/\s*\bparams:/, 1);
  // Postgres quotes the value that it cannot read (class 22). Other classes quote names of tables.
  const isValueError = typeof code === 'string' && code.startsWith('22');
  // The end of a long value, with its quote, is cut off.
  const value = text.length > MAX_READ ? /".*/s : /".*"/s;
  const quoted = isValueError ? query.replace(value, '"…"') : query;
  const clean = scrubClientErrorText(
    quoted
      .replace(ANSWER_BODY, 'Body: …')
      .replace(/(?:\.{3})?".*"(?:\.{3})?(?= is not valid JSON)/s, '"…"')
      .replace(SECRET, '[secret]')
      .replace(ADDRESS, '[address]')
      .replace(NETWORK_ADDRESS, '$1 $2 [address]')
      .replace(IP_ADDRESS, '[address]'),
  );
  // Class 42 names our own columns: `users.email does not exist`.
  const isSchemaError = typeof code === 'string' && code.startsWith('42');
  return (isSchemaError ? clean : clean.replace(HOST, '[address]')).replace(/\s+/g, ' ').trim();
}

/** The places and the codes of a failed zod check. Its message repeats the input. */
function failedChecks(value: unknown): string | undefined {
  if (!(value instanceof ZodError)) return undefined;
  const checks = value.issues.map(({ path, code }) =>
    path.length > 0 ? `${path.join('.')}: ${code}` : code,
  );
  return `ZodError: ${checks.join(', ')}`;
}

function textOf(value: unknown): string {
  const checks = failedChecks(value);
  if (checks) return checks;
  if (isErrorLike(value)) {
    const { name, message, code } = value;
    const text = withoutValues(message, code) || (typeof code === 'string' ? code : '');
    const type = typeof name === 'string' && name ? name : 'Error';
    return text ? `${type}: ${text}` : type;
  }
  if (typeof value === 'string' && value.trim()) return withoutValues(value, undefined);
  return `Thrown ${value === null ? 'null' : typeof value}`;
}

/** Only the lines with a place in the code. The lines before them repeat the message. */
function stackLines(err: Error): string | undefined {
  if (typeof err.stack !== 'string') return undefined;
  const end = err.stack.indexOf(err.message);
  const lines = (end < 0 ? err.stack : err.stack.slice(end + err.message.length))
    .split('\n')
    .map((line) => line.trim().slice(0, MAX_STACK_LINE).replace(ADDRESS, '[address]'))
    .filter((line) => line.startsWith('at '));
  return lines.slice(0, MAX_STACK_LINES).join('\n') || undefined;
}

/**
 * What we store and email about an error of the server. It has no value of a
 * query, no email address, no secret and no address of a scanned site: rows
 * stay for 12 months. Never throws.
 */
export function describeServerError(err: unknown): ErrorDescription {
  try {
    const cause = isErrorLike(err) && err.cause != null ? textOf(err.cause) : '';
    const own = textOf(err);
    const message = cause ? `${own.slice(0, MAX_WITH_CAUSE)} (cause: ${cause})` : own;
    const stack = err instanceof Error ? stackLines(err) : undefined;
    return { message: message.slice(0, MAX_MESSAGE), ...(stack ? { stack } : {}) };
  } catch {
    return { message: 'An error that cannot be read' };
  }
}
