import { readFileSync } from 'node:fs';
import path from 'node:path';
import { JSDOM } from 'jsdom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  checkAddress,
  isHttpsApp,
  ownAddress,
  secureCookies,
  selfHostTag,
  shellWithOwnAddress,
} from './ownAddress';

const selfHost = (address?: string) => {
  vi.stubEnv('SELF_HOSTED', '1');
  vi.stubEnv('APP_BASE_URL', address);
};

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('checkAddress', () => {
  it.each([
    [undefined, 'http://localhost:3030'],
    ['', 'http://localhost:3030'],
    ['  ', 'http://localhost:3030'],
    ['http://localhost:3030', 'http://localhost:3030'],
    ['http://localhost:3030//', 'http://localhost:3030'],
    [' HTTPS://GenReady.Example.com:443/ ', 'https://genready.example.com'],
    ['http://192.168.1.20:3030', 'http://192.168.1.20:3030'],
    ['http://[::1]:3030/', 'http://[::1]:3030'],
    ['http://my_server', 'http://my_server'],
  ])('makes %j to %s', (value, address) => {
    expect(checkAddress(value)).toBe(address);
  });

  it.each([
    ['localhost:3030', /must start with http/],
    ['genready.example.com', /must start with http/],
    ['ftp://example.com', /must start with http/],
    ['javascript:alert(1)', /must start with http/],
    ['https://', /is not an address/],
    ['http://exa mple.com', /is not an address/],
    ['http://a"b.example', /is not an address/],
    ['https://example.com/genready', /must be only/],
    ['https://example.com/?a=1', /must be only/],
    ['https://example.com/#a', /must be only/],
    ['https://name:hunter2@example.com', /must be only/],
    ['https://genready.ai', /address of GenReady Cloud/],
    ['https://www.genready.ai/', /address of GenReady Cloud/],
  ])('stops for %j with a sentence that does not repeat it', (value, sentence) => {
    expect(() => checkAddress(value)).toThrow(sentence);
    expect(() => checkAddress(value)).not.toThrow(/hunter2/);
  });
});

describe('ownAddress', () => {
  it('is genready.ai in the cloud, whatever APP_BASE_URL says', () => {
    vi.stubEnv('SELF_HOSTED', '0');
    vi.stubEnv('APP_BASE_URL', 'http://localhost:5000');
    expect(ownAddress()).toBe('https://genready.ai');
    expect(isHttpsApp()).toBe(true);
  });

  it('is APP_BASE_URL in a self-hosted copy, without a slash at the end', () => {
    selfHost('https://genready.example.com/');
    expect(ownAddress()).toBe('https://genready.example.com');
    expect(isHttpsApp()).toBe(true);
    selfHost(undefined);
    expect(ownAddress()).toBe('http://localhost:3030');
    expect(isHttpsApp()).toBe(false);
  });
});

describe('secureCookies', () => {
  it.each([
    ['0', 'production', undefined, true],
    ['0', 'production', 'http://localhost:3030', true],
    ['0', 'development', undefined, false],
    ['1', 'production', 'http://localhost:3030', false],
    ['1', 'production', undefined, false],
    ['1', 'production', 'https://genready.example.com', true],
    ['1', 'development', 'https://genready.example.com', false],
  ])('SELF_HOSTED=%s, %s, %s: %s', (mode, nodeEnv, address, secure) => {
    vi.stubEnv('SELF_HOSTED', mode);
    vi.stubEnv('NODE_ENV', nodeEnv);
    vi.stubEnv('APP_BASE_URL', address);
    expect(secureCookies()).toBe(secure);
  });
});

describe('the page', () => {
  const SHELL =
    '<head><link rel="canonical" href="https://genready.ai" /><meta property="og:url" content="https://genready.ai" /></head>';

  it('does not change in the cloud, also with the keys of Turnstile', () => {
    vi.stubEnv('VITE_TURNSTILE_SITE_KEY', 'site');
    vi.stubEnv('TURNSTILE_SECRET_KEY', 'secret');
    expect(selfHostTag()).toBe('');
    expect(shellWithOwnAddress(SHELL)).toBe(SHELL);
  });

  // The development server makes its page with this function (server/vite.ts).
  it.each([
    [undefined, 'development', false],
    ['1', 'development', false],
    ['1', 'production', false],
    [undefined, 'production', true],
  ])('with SELF_HOSTED=%s and %s has our statistics: %s', (mode, nodeEnv, has) => {
    vi.stubEnv('SELF_HOSTED', mode);
    vi.stubEnv('NODE_ENV', nodeEnv);
    vi.stubEnv('APP_BASE_URL', 'http://localhost:3030');
    const file = path.resolve(import.meta.dirname, '../../client/index.html');
    const page = shellWithOwnAddress(readFileSync(file, 'utf8'));
    expect(page.includes('analytics.hdrobots.com')).toBe(has);
    expect(page).toContain('src="/src/entry-client.tsx"');
  });

  it('tells the browser of a self-hosted copy its address', () => {
    selfHost('http://localhost:3030');
    const tag =
      '<meta name="genready-self-host" content="{&quot;address&quot;:&quot;http://localhost:3030&quot;,&quot;turnstileSiteKey&quot;:null}">';
    expect(selfHostTag()).toBe(tag);
    expect(shellWithOwnAddress(SHELL)).toBe(
      `<head><link rel="canonical" href="http://localhost:3030" /><meta property="og:url" content="http://localhost:3030" /><meta name="robots" content="noindex, nofollow">${tag}</head>`,
    );
  });

  it('has the site key only with both keys, and never the secret', () => {
    selfHost('http://localhost:3030');
    vi.stubEnv('VITE_TURNSTILE_SITE_KEY', 'site');
    expect(selfHostTag()).toContain('&quot;turnstileSiteKey&quot;:null');
    vi.stubEnv('TURNSTILE_SECRET_KEY', 'hidden-value');
    expect(selfHostTag()).toContain('&quot;turnstileSiteKey&quot;:&quot;site&quot;');
    expect(selfHostTag()).not.toContain('hidden-value');
  });

  it('cannot be broken by a strange key', () => {
    selfHost('http://localhost:3030');
    vi.stubEnv('VITE_TURNSTILE_SITE_KEY', `"><script>x</script>$&$'`);
    vi.stubEnv('TURNSTILE_SECRET_KEY', 'secret');
    const page = shellWithOwnAddress(SHELL);
    expect(page).not.toContain('<script>');
    const { document } = new JSDOM(page).window;
    const content = document.querySelector('meta[name="genready-self-host"]');
    expect(JSON.parse(content?.getAttribute('content') ?? '')).toEqual({
      address: 'http://localhost:3030',
      turnstileSiteKey: `"><script>x</script>$&$'`,
    });
  });
});
