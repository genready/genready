/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { selfHostTag } from '../../../server/utils/ownAddress';

const read = async () => (await import('./self-host')).selfHost();

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv('SELF_HOSTED', '1');
  vi.stubEnv('APP_BASE_URL', 'http://localhost:3030');
  vi.stubEnv('VITE_TURNSTILE_SITE_KEY', `site "key" & <more>`);
  vi.stubEnv('TURNSTILE_SECRET_KEY', 'secret');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  document.head.innerHTML = '';
});

describe('selfHost', () => {
  it('is null for a page without the tag, whatever the variables say', async () => {
    expect(await read()).toBeNull();
    expect((await import('@shared/pageMeta')).BASE_URL).toBe('https://genready.ai');
  });

  it('gives the browser what the server renders with', async () => {
    document.head.innerHTML = selfHostTag();
    const inBrowser = await read();
    vi.stubEnv('APP_BASE_URL', 'http://other.example');
    expect(await read()).toBe(inBrowser);
    expect((await import('@shared/pageMeta')).BASE_URL).toBe('http://localhost:3030');

    vi.stubEnv('APP_BASE_URL', 'http://localhost:3030');
    vi.resetModules();
    vi.stubGlobal('document', undefined);
    expect(await read()).toEqual(inBrowser);
    expect(inBrowser).toEqual({
      address: 'http://localhost:3030',
      turnstileSiteKey: `site "key" & <more>`,
    });
  });

  it('is null on the server of the cloud', async () => {
    vi.stubGlobal('document', undefined);
    vi.stubEnv('SELF_HOSTED', '0');
    expect(await read()).toBeNull();
  });
});
