import { describe, it, expect, afterEach, vi } from 'vitest';
import {
  assertLoopbackFlagSafe,
  enforceLoopbackFlagSafety,
  isWordPressClient,
  sameOrigin,
  siteHostOf,
} from '../services/oauth/wordpressClient';
import {
  fetchClientMetadata,
  isValidClientIdUrl,
  parseClientMetadata,
} from '../services/oauth/clientMetadata';
import { resolveRequestedScopes } from '@shared/oauthScopes';

const CID = 'https://example.com/wp-json/genready/v1/client';

describe('WordPress OAuth client', () => {
  it('recognises the plugin by software_id', () => {
    const parsed = parseClientMetadata(
      {
        client_id: CID,
        client_name: 'GenReady for WordPress',
        redirect_uris: ['https://example.com/wp-admin/admin.php?page=genready&genready_cb=1'],
        software_id: 'genready-wordpress',
        software_version: '1.0.0',
      },
      CID,
    );
    expect(parsed.ok && isWordPressClient(parsed.metadata)).toBe(true);
    expect(parsed.ok && parsed.metadata.softwareVersion).toBe('1.0.0');
  });
  it('compares origins, not paths', () => {
    expect(sameOrigin(CID, 'https://example.com/wp-admin/admin.php?page=genready')).toBe(true);
    expect(sameOrigin(CID, 'https://evil.com/wp-admin/')).toBe(false);
    expect(sameOrigin(CID, 'http://example.com/wp-admin/')).toBe(false);
  });
  it('takes the site from the client_id, never from client_name', () => {
    expect(siteHostOf(CID)).toBe('example.com');
  });
  it('does not let other clients ask for domain:write', () => {
    expect(resolveRequestedScopes('domain:write')).toEqual([]);
    expect(resolveRequestedScopes(undefined)).not.toContain('domain:write');
  });
  it('refuses the loopback flag in production', () => {
    expect(() =>
      assertLoopbackFlagSafe({ NODE_ENV: 'production', OAUTH_ALLOW_LOOPBACK_CLIENTS: '1' } as any),
    ).toThrow(/OAUTH_ALLOW_LOOPBACK_CLIENTS/);
    expect(() =>
      assertLoopbackFlagSafe({ NODE_ENV: 'development', OAUTH_ALLOW_LOOPBACK_CLIENTS: '1' } as any),
    ).not.toThrow();
  });
  it('exits with code 1 and logs when the flag is set in production', () => {
    const exit = vi.fn();
    const log = vi.fn();
    enforceLoopbackFlagSafety(
      { NODE_ENV: 'production', OAUTH_ALLOW_LOOPBACK_CLIENTS: '1' } as any,
      exit,
      log,
    );
    expect(exit).toHaveBeenCalledWith(1);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('OAUTH_ALLOW_LOOPBACK_CLIENTS'));
  });
  it('does nothing outside production or without the flag', () => {
    const exit = vi.fn();
    const log = vi.fn();
    enforceLoopbackFlagSafety(
      { NODE_ENV: 'development', OAUTH_ALLOW_LOOPBACK_CLIENTS: '1' } as any,
      exit,
      log,
    );
    enforceLoopbackFlagSafety({ NODE_ENV: 'production' } as any, exit, log);
    expect(exit).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });
});

describe('loopback clients (development only)', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('refuses http clients by default and in production', () => {
    expect(isValidClientIdUrl('http://127.0.0.1:8080/wp-json/genready/v1/client')).toBe(false);
    vi.stubEnv('OAUTH_ALLOW_LOOPBACK_CLIENTS', '1');
    vi.stubEnv('NODE_ENV', 'production');
    expect(isValidClientIdUrl('http://127.0.0.1:8080/wp-json/genready/v1/client')).toBe(false);
    expect(isValidClientIdUrl('http://localhost/wp-json/genready/v1/client')).toBe(false);
  });

  it('accepts http loopback clients only with the flag outside production', () => {
    vi.stubEnv('OAUTH_ALLOW_LOOPBACK_CLIENTS', '1');
    vi.stubEnv('NODE_ENV', 'development');
    expect(isValidClientIdUrl('http://127.0.0.1:8080/wp-json/genready/v1/client')).toBe(true);
    expect(isValidClientIdUrl('http://localhost/wp-json/genready/v1/client')).toBe(true);
    // The flag never opens plain http for a real host.
    expect(isValidClientIdUrl('http://example.com/wp-json/genready/v1/client')).toBe(false);
  });

  it('fetches a loopback client document with the plain fetch when allowed', async () => {
    vi.stubEnv('OAUTH_ALLOW_LOOPBACK_CLIENTS', '1');
    vi.stubEnv('NODE_ENV', 'development');
    const id = 'http://127.0.0.1:8081/wp-json/genready/v1/client';
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          client_id: id,
          client_name: 'GenReady for WordPress',
          redirect_uris: ['http://127.0.0.1:8081/wp-admin/admin.php?page=genready'],
          software_id: 'genready-wordpress',
        }),
        { status: 200 },
      ),
    );
    const result = await fetchClientMetadata(id);
    expect(result.ok && isWordPressClient(result.metadata)).toBe(true);
    expect(fetchMock).toHaveBeenCalledOnce();
    fetchMock.mockRestore();
  });
});
