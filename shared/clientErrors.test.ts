import { describe, it, expect } from 'vitest';
import { clientErrorPath, scrubClientErrorText } from './clientErrors';

describe('scrubClientErrorText', () => {
  it('drops query strings and fragments from URLs', () => {
    expect(scrubClientErrorText('at https://genready.ai/reset?token=abc#t (x.js:1)')).toBe(
      'at https://genready.ai/reset (x.js:1)',
    );
  });

  it('redacts email addresses and long numbers', () => {
    expect(scrubClientErrorText('user a.b@c.io card 4111111111111111')).toBe(
      'user [email] card [number]',
    );
  });

  it('keeps ordinary message text', () => {
    expect(scrubClientErrorText("Cannot read properties of undefined (reading 'id')")).toBe(
      "Cannot read properties of undefined (reading 'id')",
    );
  });
});

describe('clientErrorPath', () => {
  it('keeps only the path', () => {
    expect(clientErrorPath('/report/1?x=1#y')).toBe('/report/1');
    expect(clientErrorPath('')).toBe('/');
  });
});
