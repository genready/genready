import { describe, it, expect } from 'vitest';
import {
  deriveChallenge,
  isValidCodeChallenge,
  isValidCodeVerifier,
  verifyCodeChallenge,
} from '../services/oauth/pkce';
import {
  cacheLifetimeMs,
  isValidClientIdUrl,
  parseClientMetadata,
  redirectUriAllowed,
} from '../services/oauth/clientMetadata';
import {
  ALL_OAUTH_SCOPES,
  DEFAULT_OAUTH_SCOPES,
  filterGrantableScopes,
  resolveRequestedScopes,
  unknownScopes,
} from '@shared/oauthScopes';

const VERIFIER = 'a'.repeat(43);

describe('PKCE', () => {
  it('accepts a verifier of a legal length and rejects one that is too short', () => {
    expect(isValidCodeVerifier(VERIFIER)).toBe(true);
    expect(isValidCodeVerifier('a'.repeat(42))).toBe(false);
    expect(isValidCodeVerifier('a'.repeat(129))).toBe(false);
  });

  it('rejects a verifier containing characters outside the unreserved set', () => {
    expect(isValidCodeVerifier(`${'a'.repeat(42)}/`)).toBe(false);
    expect(isValidCodeVerifier(`${'a'.repeat(42)}+`)).toBe(false);
  });

  it('derives a 43-character base64url challenge with no padding', () => {
    const challenge = deriveChallenge(VERIFIER);
    expect(challenge).toHaveLength(43);
    expect(challenge).not.toContain('=');
    expect(isValidCodeChallenge(challenge)).toBe(true);
  });

  it('matches a verifier against its own challenge', () => {
    expect(verifyCodeChallenge(VERIFIER, deriveChallenge(VERIFIER))).toBe(true);
  });

  it('refuses a verifier that does not produce the recorded challenge', () => {
    // This is the whole point: a stolen code is useless without the verifier.
    expect(verifyCodeChallenge('b'.repeat(43), deriveChallenge(VERIFIER))).toBe(false);
  });

  it('refuses malformed input rather than throwing', () => {
    for (const bad of [undefined, null, 42, '', 'short', {}]) {
      expect(verifyCodeChallenge(bad, deriveChallenge(VERIFIER))).toBe(false);
      expect(verifyCodeChallenge(VERIFIER, bad)).toBe(false);
    }
  });

  it('never treats the plain method as a match', () => {
    // If `plain` were accepted anywhere, passing the verifier as the challenge
    // would succeed. It must not.
    expect(verifyCodeChallenge(VERIFIER, VERIFIER)).toBe(false);
  });
});

describe('client_id URLs', () => {
  it('requires https and a path', () => {
    expect(isValidClientIdUrl('https://app.example.com/client.json')).toBe(true);
    expect(isValidClientIdUrl('https://app.example.com')).toBe(false);
    expect(isValidClientIdUrl('https://app.example.com/')).toBe(false);
    expect(isValidClientIdUrl('http://app.example.com/client.json')).toBe(false);
  });

  it('rejects anything that is not a URL at all', () => {
    for (const bad of ['app.example.com/client.json', '', 'javascript:alert(1)', null, 42]) {
      expect(isValidClientIdUrl(bad)).toBe(false);
    }
  });

  it('rejects a fragment, which has no business in an identifier', () => {
    expect(isValidClientIdUrl('https://app.example.com/client.json#x')).toBe(false);
  });
});

describe('client metadata documents', () => {
  const CLIENT_ID = 'https://app.example.com/client.json';
  const doc = (over: Record<string, unknown> = {}) => ({
    client_id: CLIENT_ID,
    client_name: 'Example MCP Client',
    redirect_uris: ['https://app.example.com/callback'],
    ...over,
  });

  it('accepts a well-formed document', () => {
    const result = parseClientMetadata(doc(), CLIENT_ID);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.metadata.clientName).toBe('Example MCP Client');
      expect(result.metadata.redirectUris).toEqual(['https://app.example.com/callback']);
    }
  });

  it('refuses a document claiming to be a different client', () => {
    // Otherwise anyone could host a document impersonating somebody else.
    const result = parseClientMetadata(
      doc({ client_id: 'https://evil.example/other.json' }),
      CLIENT_ID,
    );
    expect(result).toMatchObject({ ok: false });
  });

  it('requires a name and at least one redirect uri', () => {
    expect(parseClientMetadata(doc({ client_name: '  ' }), CLIENT_ID)).toMatchObject({ ok: false });
    expect(parseClientMetadata(doc({ redirect_uris: [] }), CLIENT_ID)).toMatchObject({ ok: false });
    expect(parseClientMetadata(doc({ redirect_uris: 'nope' }), CLIENT_ID)).toMatchObject({
      ok: false,
    });
  });

  it('refuses anything that is not an object', () => {
    for (const bad of [null, 'string', 42, []]) {
      expect(parseClientMetadata(bad, CLIENT_ID)).toMatchObject({ ok: false });
    }
  });

  it('bounds a client name, since it is rendered on our consent page', () => {
    const result = parseClientMetadata(doc({ client_name: 'x'.repeat(500) }), CLIENT_ID);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.metadata.clientName.length).toBeLessThanOrEqual(120);
  });
});

describe('redirect_uri validation', () => {
  const allowed = ['https://app.example.com/callback', 'http://127.0.0.1:3000/callback'];

  it('accepts an exact match', () => {
    expect(redirectUriAllowed('https://app.example.com/callback', allowed)).toBe(true);
  });

  it('refuses a uri the client never declared', () => {
    // An open redirect here hands the authorization code to an attacker.
    expect(redirectUriAllowed('https://evil.example/callback', allowed)).toBe(false);
  });

  it('refuses a near-miss on the path', () => {
    expect(redirectUriAllowed('https://app.example.com/callback2', allowed)).toBe(false);
  });

  it('lets a native client use whatever loopback port it was given', () => {
    expect(redirectUriAllowed('http://127.0.0.1:51234/callback', allowed)).toBe(true);
  });

  it('does not extend the port allowance beyond loopback', () => {
    expect(redirectUriAllowed('https://app.example.com:8443/callback', allowed)).toBe(false);
  });

  it('refuses plain http anywhere but loopback', () => {
    expect(redirectUriAllowed('http://app.example.com/callback', allowed)).toBe(false);
  });

  it('refuses a fragment', () => {
    expect(redirectUriAllowed('https://app.example.com/callback#x', allowed)).toBe(false);
  });
});

describe('cache lifetime', () => {
  it('honours a max-age the client sent', () => {
    expect(cacheLifetimeMs('max-age=600')).toBe(600_000);
  });

  it('clamps a silly max-age at both ends', () => {
    expect(cacheLifetimeMs('max-age=1')).toBe(60_000);
    expect(cacheLifetimeMs('max-age=99999999')).toBe(24 * 60 * 60 * 1000);
  });

  it('falls back when there is no usable header', () => {
    expect(cacheLifetimeMs(null)).toBeGreaterThan(0);
    expect(cacheLifetimeMs('no-store')).toBeGreaterThan(0);
  });
});

describe('OAuth scopes', () => {
  it('only names scopes the API actually has', () => {
    expect(unknownScopes()).toEqual([]);
  });

  it('starts a connection with the whole-site scope, because clients never step up', () => {
    // Claude and other directory clients do not ask for more scopes later, so
    // the scope has to be there on connect. The spend is bounded by a page cap.
    expect(DEFAULT_OAUTH_SCOPES).toContain('analyze');
    expect(DEFAULT_OAUTH_SCOPES).toContain('site:analyze');
    expect(ALL_OAUTH_SCOPES).toContain('site:analyze');
  });

  it('defaults to the initial grant when a client asks for nothing', () => {
    expect(resolveRequestedScopes(undefined)).toEqual([...DEFAULT_OAUTH_SCOPES]);
    expect(resolveRequestedScopes('')).toEqual([...DEFAULT_OAUTH_SCOPES]);
  });

  it('grants what was asked for when it is grantable', () => {
    expect(resolveRequestedScopes('analyze site:analyze')).toEqual(['analyze', 'site:analyze']);
  });

  it('narrows rather than failing when a client asks for something unknown', () => {
    expect(resolveRequestedScopes('analyze admin:everything')).toEqual(['analyze']);
    expect(filterGrantableScopes(['nope'])).toEqual([]);
  });

  it('does not grant the same scope twice', () => {
    expect(filterGrantableScopes(['analyze', 'analyze'])).toEqual(['analyze']);
  });
});
