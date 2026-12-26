/**
 * A path or URL that holds a secret in a path segment is never written to a
 * log or to a database row. Today that is the token of an invite: whoever
 * holds it can sign up as the invited address for 7 days.
 *
 *   /api/ee/invites/<token>[/accept|/signup]   the API
 *   /invite/<token>                            the page in the app
 *
 * The match is case-insensitive (Express routes ignore case) and works inside
 * a full URL or a line of text, so one call covers a request path, a referer
 * header and a log line. The percent-encoded form (`%2Finvite%2F<token>`, as in
 * a `returnTo` value) is masked too. The query string and the rest of the path stay.
 */
// A double or an encoded slash before the token opens no page, but the log has that path too.
const SECRET_PATH = /(\/(?:api\/ee\/invites|invite)(?:\/|%2F)+)[^/?#\s'"()<>]+/gi;
// The same paths inside a query value, such as `returnTo=%2Finvite%2F<token>`.
const SECRET_PATH_ENCODED = /(%2Fapi%2Fee%2Finvites%2F|%2Finvite%2F)[^%/?#&\s'"()<>]+/gi;

export function redactSecretPath(text: string): string {
  return text.replace(SECRET_PATH, '$1:token').replace(SECRET_PATH_ENCODED, '$1:token');
}

const MAX_DEPTH = 4;

/**
 * Redact every string in a value that a writer stores (an event, a log
 * context). Plain objects and arrays are copied, the input is not changed.
 * Anything deeper than 4 levels is left as it is, so a cycle cannot loop.
 */
export function redactSecretPathsDeep<T>(value: T, depth = 0): T {
  if (typeof value === 'string') return redactSecretPath(value) as T;
  if (depth >= MAX_DEPTH || typeof value !== 'object' || value === null) return value;
  if (Array.isArray(value)) {
    return value.map((item) => redactSecretPathsDeep(item, depth + 1)) as T;
  }
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return value;
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    out[key] = redactSecretPathsDeep(item, depth + 1);
  }
  return out as T;
}
