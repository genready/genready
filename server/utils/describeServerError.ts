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
  const quoted = isValueError ? query.replace(/".*"/s, '"…"') : query;
  return scrubClientErrorText(quoted)
    .replace(/(?:\.{3})?".*"(?:\.{3})?(?= is not valid JSON)/s, '"…"')
    .replace(/https?:\/\/[^\s'")<>]+/gi, '[address]')
    .replace(/(\bgetaddrinfo [A-Z_]+) \S+/g, '$1 [address]')
    .replace(/\s+/g, ' ')
    .trim();
}

function textOf(value: unknown): string {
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
    .map((line) => line.trim().slice(0, MAX_STACK_LINE))
    .filter((line) => line.startsWith('at '));
  return lines.slice(0, MAX_STACK_LINES).join('\n') || undefined;
}

/**
 * What we store and email about an error of the server. It has no value of a
 * query, no email address, no token of an invite and no address of a scanned
 * site: rows stay for 12 months. Never throws.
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
