import { describe, it, expect, afterEach } from 'vitest';
import { publicAppUrl } from './publicAppUrl';

afterEach(() => {
  delete process.env.PUBLIC_APP_URL;
});

describe('publicAppUrl', () => {
  it('is the variable when set', () => {
    process.env.PUBLIC_APP_URL = 'http://localhost:5000';
    expect(publicAppUrl()).toBe('http://localhost:5000');
  });

  it('is production when unset', () => {
    expect(publicAppUrl()).toBe('https://genready.ai');
  });

  // .env.example ships `PUBLIC_APP_URL=`: an empty value must not make relative links.
  it('is production when set but empty', () => {
    process.env.PUBLIC_APP_URL = '';
    expect(publicAppUrl()).toBe('https://genready.ai');
  });
});
