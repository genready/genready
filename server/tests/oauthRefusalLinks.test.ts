import { describe, it, expect, afterEach, vi } from 'vitest';
import { looksLikeWordPressClientId, wordpressAdminUrl } from '../services/oauth/refusalLinks';

describe('wordpressAdminUrl', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('sends a pretty-permalink site to its GenReady page', () => {
    expect(wordpressAdminUrl('https://example.com/wp-json/genready/v1/client')).toBe(
      'https://example.com/wp-admin/admin.php?page=genready',
    );
  });

  it('keeps a subdirectory install on its own path', () => {
    expect(wordpressAdminUrl('https://example.com/blog/wp-json/genready/v1/client')).toBe(
      'https://example.com/blog/wp-admin/admin.php?page=genready',
    );
  });

  it('handles the plain-permalink rest_route form', () => {
    expect(wordpressAdminUrl('https://example.com/index.php?rest_route=/genready/v1/client')).toBe(
      'https://example.com/wp-admin/admin.php?page=genready',
    );
    expect(wordpressAdminUrl('https://example.com/blog/?rest_route=/genready/v1/client')).toBe(
      'https://example.com/blog/wp-admin/admin.php?page=genready',
    );
  });

  it('drops credentials and the port stays with the origin', () => {
    expect(wordpressAdminUrl('https://user:pw@example.com:8443/wp-json/genready/v1/client')).toBe(
      'https://example.com:8443/wp-admin/admin.php?page=genready',
    );
  });

  it('falls back to the origin for any other valid client path', () => {
    expect(wordpressAdminUrl('https://example.com/some/client.json')).toBe(
      'https://example.com/wp-admin/admin.php?page=genready',
    );
  });

  it('never builds a link from an unvalidated client_id', () => {
    expect(wordpressAdminUrl('http://example.com/wp-json/genready/v1/client')).toBeNull();
    expect(wordpressAdminUrl('javascript:alert(1)//wp-json/genready/v1/client')).toBeNull();
    expect(wordpressAdminUrl('not a url')).toBeNull();
    expect(wordpressAdminUrl(undefined)).toBeNull();
    expect(wordpressAdminUrl('http://127.0.0.1:8080/wp-json/genready/v1/client')).toBeNull();
  });

  it('allows http loopback only when loopback clients are allowed', () => {
    vi.stubEnv('OAUTH_ALLOW_LOOPBACK_CLIENTS', '1');
    vi.stubEnv('NODE_ENV', 'development');
    expect(wordpressAdminUrl('http://127.0.0.1:8080/wp-json/genready/v1/client')).toBe(
      'http://127.0.0.1:8080/wp-admin/admin.php?page=genready',
    );
  });
});

describe('looksLikeWordPressClientId', () => {
  it('recognises the plugin client document paths', () => {
    expect(looksLikeWordPressClientId('https://example.com/wp-json/genready/v1/client')).toBe(true);
    expect(
      looksLikeWordPressClientId('https://example.com/index.php?rest_route=/genready/v1/client'),
    ).toBe(true);
  });

  it('does not claim other clients or invalid ids', () => {
    expect(looksLikeWordPressClientId('https://app.example.com/client.json')).toBe(false);
    expect(looksLikeWordPressClientId('http://example.com/wp-json/genready/v1/client')).toBe(false);
    expect(looksLikeWordPressClientId(42)).toBe(false);
  });
});
