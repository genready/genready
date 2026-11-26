import { describe, it, expect } from 'vitest';
import { analysisErrorMessage } from './analysisErrorMessage';

/** The error shape Node's fetch (undici) throws: the reason is in `cause`. */
function fetchFailed(cause: Error & { code?: string }): TypeError {
  return new TypeError('fetch failed', { cause });
}

function withCode(message: string, code: string): Error & { code: string } {
  return Object.assign(new Error(message), { code });
}

describe('analysisErrorMessage', () => {
  it.each([
    [
      'a site that closes the connection (fetch)',
      fetchFailed(Object.assign(new Error('other side closed'), { name: 'SocketError' })),
      'The website closed the connection',
    ],
    [
      'a refused connection (fetch)',
      fetchFailed(withCode('connect ECONNREFUSED 203.0.113.5:443', 'ECONNREFUSED')),
      'Could not connect to the website',
    ],
    [
      'an unknown domain (fetch)',
      fetchFailed(withCode('getaddrinfo ENOTFOUND nosuch.example', 'ENOTFOUND')),
      'could not be found',
    ],
    ['a reset connection', new Error('socket hang up'), 'The website closed the connection'],
    ['a timeout', new Error('Request timeout after 8000ms'), 'took too long'],
  ])('names the cause for %s', (_label, error, expected) => {
    expect(analysisErrorMessage(error)).toContain(expected);
  });

  it('passes an unsafe redirect message through', () => {
    const error = Object.assign(new Error('Redirect to a private address was blocked.'), {
      name: 'UnsafeRedirectError',
    });
    expect(analysisErrorMessage(error)).toBe('Redirect to a private address was blocked.');
  });

  it('keeps the general message for an error it does not know', () => {
    expect(analysisErrorMessage(new TypeError('Cannot read properties of undefined'))).toBe(
      'An unexpected error occurred while analyzing the website.',
    );
    expect(analysisErrorMessage('not an error')).toBe(
      'An unexpected error occurred while analyzing the website.',
    );
  });
});
