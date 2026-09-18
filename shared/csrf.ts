/**
 * The failure contract for a rejected CSRF token, shared by the server that
 * emits it and the client that reacts to it.
 *
 * The client retries a request once on a CSRF rejection, because its cached
 * token is bound to a sessionId and goes stale when the session rotates. That
 * retry has to recognise the rejection precisely. Keying it off the
 * `csrf-csrf` library's default message text would make our behaviour depend
 * on a string we do not own: a library minor version could change the wording
 * and silently disable the retry, with the status-only route test and the
 * mocked client test both still passing. So the middleware answers with this
 * code and both sides agree on it here.
 */
export const CSRF_ERROR_CODE = 'CSRF_INVALID';

/** User-facing message paired with CSRF_ERROR_CODE. */
export const CSRF_ERROR_MESSAGE = 'Invalid CSRF token';
