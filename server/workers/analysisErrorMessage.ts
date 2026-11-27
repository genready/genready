/**
 * The error's message with the messages and codes of its causes. Node's fetch
 * throws "fetch failed" and puts the reason ("other side closed", ENOTFOUND)
 * in `cause`, so the message alone never named it.
 */
function errorText(error: Error): string {
  const parts: string[] = [];
  let e: unknown = error;
  for (let depth = 0; e instanceof Error && depth < 5; depth++) {
    parts.push(e.message, String((e as { code?: unknown }).code ?? ''));
    e = e.cause;
  }
  return parts.join(' ');
}

/** The message a failed analysis shows the user, from the error that ended it. */
export function analysisErrorMessage(error: unknown): string {
  let errorMessage = 'An unexpected error occurred while analyzing the website.';

  if (error instanceof Error) {
    const text = errorText(error);
    if (error.name === 'UnsafeRedirectError') {
      errorMessage = error.message;
    } else if (/ECONNRESET|socket hang up|other side closed|terminated/i.test(text)) {
      // A site that resets the connection on our user agent is refusing us,
      // not being slow, so don't tell the user to wait and retry.
      errorMessage =
        'The website closed the connection before sending the page. It may block automated requests like ours.';
    } else if (text.includes('timeout')) {
      errorMessage = 'The website took too long to respond. Please try again later.';
    } else if (text.includes('ECONNREFUSED') || text.includes('connect')) {
      errorMessage =
        'Could not connect to the website. The site may be down or blocking our requests.';
    } else if (text.includes('ENOTFOUND')) {
      errorMessage = 'The website domain could not be found. Please check the URL is correct.';
    }
  }

  return errorMessage;
}
