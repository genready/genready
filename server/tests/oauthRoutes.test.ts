import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import cookieParser from 'cookie-parser';

const {
  mockFetchClientMetadata,
  mockStoreCode,
  mockConsumeCode,
  mockIssueGrant,
  mockGetUser,
  mockGetSession,
  mockConsumeRefresh,
  mockRevokeByToken,
  mockEnsureDomain,
  mockTrackEvent,
  membershipRows,
} = vi.hoisted(() => ({
  mockFetchClientMetadata: vi.fn(),
  mockStoreCode: vi.fn(),
  mockConsumeCode: vi.fn(),
  mockIssueGrant: vi.fn(),
  mockGetUser: vi.fn(),
  mockGetSession: vi.fn(),
  mockConsumeRefresh: vi.fn(),
  mockRevokeByToken: vi.fn(),
  mockEnsureDomain: vi.fn(),
  mockTrackEvent: vi.fn(),
  /** The account_members rows that the real resolveAccount finds. Empty: everyone owns an account. */
  membershipRows: [] as Record<string, unknown>[],
}));

vi.stubEnv('JWT_SECRET', 'test-secret-for-oauth-consent-signing');
vi.stubEnv('PUBLIC_ORIGIN', 'https://genready.ai');

vi.mock('../db', () => ({
  db: {
    select: () => ({ from: () => ({ where: () => ({ limit: async () => membershipRows }) }) }),
  },
  pool: {},
}));
vi.mock('../storage', () => ({
  storage: { getUser: mockGetUser, getSession: mockGetSession },
}));
vi.mock('../services/oauth/clientMetadata', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/oauth/clientMetadata')>()),
  fetchClientMetadata: mockFetchClientMetadata,
}));
vi.mock('../services/oauth/tokens', () => ({
  ACCESS_TOKEN_EXPIRES_IN_SECONDS: 3600,
  storeAuthorizationCode: mockStoreCode,
  consumeAuthorizationCode: mockConsumeCode,
  consumeRefreshToken: mockConsumeRefresh,
  revokeByToken: mockRevokeByToken,
  issueGrant: mockIssueGrant,
}));
vi.mock('../services/analyticsService', () => ({ trackEvent: mockTrackEvent }));
vi.mock('../services/domainService', () => ({ ensureDomainForUser: mockEnsureDomain }));
vi.mock('../middleware/csrf', () => ({
  csrfProtection: { generateCsrfToken: () => 'csrf-test-token' },
}));

import oauthRouter, { signConsent } from '../routes/oauth';
import { WORDPRESS_SCOPES } from '../services/oauth/wordpressClient';
import { SCOPE_CONSENT_TEXT } from '@shared/oauthScopes';
import { escapeHtml, unescapeHtml } from '../utils/sanitization';

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const CLIENT_ID = 'https://app.example.com/client.json';
const REDIRECT = 'https://app.example.com/callback';
const CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';

function app() {
  const server = express();
  server.use(express.urlencoded({ extended: false }));
  server.use(express.json());
  server.use(cookieParser());
  server.use(oauthRouter);
  return server;
}

function authorizeQuery(over: Record<string, string> = {}) {
  return {
    response_type: 'code',
    client_id: CLIENT_ID,
    redirect_uri: REDIRECT,
    code_challenge: CHALLENGE,
    code_challenge_method: 'S256',
    ...over,
  };
}

const AUTH_COOKIE = `auth-token=${jwt.sign({ userId: 'u1' }, 'test-secret-for-oauth-consent-signing')}`;

function signedIn() {
  mockGetSession.mockResolvedValue({ expiresAt: new Date(Date.now() + 60000) });
  mockGetUser.mockResolvedValue({ id: 'u1', email: 'owner@example.com', plan: 'pro' });
}

beforeEach(() => {
  vi.resetAllMocks();
  mockTrackEvent.mockResolvedValue(undefined);
  membershipRows.length = 0;
  mockGetSession.mockResolvedValue(null);
  mockFetchClientMetadata.mockResolvedValue({
    ok: true,
    metadata: { clientId: CLIENT_ID, clientName: 'Example MCP Client', redirectUris: [REDIRECT] },
  });
});

describe('protected resource metadata', () => {
  it('points a client at the authorization server and the scopes it needs', async () => {
    const res = await request(app()).get('/.well-known/oauth-protected-resource');

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      resource: 'https://genready.ai/mcp',
      authorization_servers: ['https://genready.ai'],
      bearer_methods_supported: ['header'],
    });
    // Every client that connects needs this one: none of them steps up later.
    expect(res.body.scopes_supported).toContain('site:analyze');
  });
});

describe('authorization server metadata', () => {
  it('advertises only PKCE S256 and the two grants we implement', async () => {
    const res = await request(app()).get('/.well-known/oauth-authorization-server');

    expect(res.status).toBe(200);
    expect(res.body.code_challenge_methods_supported).toEqual(['S256']);
    expect(res.body.grant_types_supported).toEqual(['authorization_code', 'refresh_token']);
    expect(res.body.response_types_supported).toEqual(['code']);
  });

  it('says it accepts a metadata document as a client id', async () => {
    const res = await request(app()).get('/.well-known/oauth-authorization-server');
    expect(res.body.client_id_metadata_document_supported).toBe(true);
  });

  it('declares that it stamps responses with iss', async () => {
    // RFC 9207 requires advertising this when we emit it, and we do.
    const res = await request(app()).get('/.well-known/oauth-authorization-server');
    expect(res.body.authorization_response_iss_parameter_supported).toBe(true);
  });
});

describe('GET /oauth/authorize', () => {
  it('will not redirect to a client it cannot identify', async () => {
    mockFetchClientMetadata.mockResolvedValue({ ok: false, reason: 'not valid JSON' });

    const res = await request(app()).get('/oauth/authorize').query(authorizeQuery());

    // Rendering the error rather than redirecting is the point: the
    // redirect_uri is not trusted yet.
    expect(res.status).toBe(400);
    expect(res.headers.location).toBeUndefined();
  });

  it('will not redirect somewhere the client never registered', async () => {
    const res = await request(app())
      .get('/oauth/authorize')
      .query(authorizeQuery({ redirect_uri: 'https://evil.example/steal' }));

    expect(res.status).toBe(400);
    expect(res.headers.location).toBeUndefined();
    expect(res.text).toContain('has not registered');
  });

  it('refuses a request with no PKCE challenge, but tells the client why', async () => {
    const res = await request(app())
      .get('/oauth/authorize')
      .query(authorizeQuery({ code_challenge: 'too-short' }));

    // The redirect_uri is validated by now, so the client hears back.
    expect(res.status).toBe(302);
    expect(res.headers.location).toContain('error=invalid_request');
    expect(res.headers.location).toContain('iss=');
  });

  it('refuses the plain PKCE method', async () => {
    const res = await request(app())
      .get('/oauth/authorize')
      .query(authorizeQuery({ code_challenge_method: 'plain' }));

    expect(res.headers.location).toContain('error=invalid_request');
  });

  it('refuses a token requested for a resource that is not ours', async () => {
    const res = await request(app())
      .get('/oauth/authorize')
      .query(authorizeQuery({ resource: 'https://not-us.example/mcp' }));

    expect(res.headers.location).toContain('error=invalid_target');
  });

  it('sends an anonymous visitor to the real sign-in page, with a way back', async () => {
    const res = await request(app()).get('/oauth/authorize').query(authorizeQuery());

    expect(res.status).toBe(302);
    const location = new URL(res.headers.location, 'https://genready.ai');
    expect(location.pathname).toBe('/auth/login');
    const back = location.searchParams.get('returnTo')!;
    expect(back.startsWith('/oauth/authorize?')).toBe(true);
    expect(new URLSearchParams(back.split('?')[1]).get('client_id')).toBe(CLIENT_ID);
  });

  it('encodes the login hint as a separate email parameter', async () => {
    const hint = 'a&b<c>@example.com';
    const res = await request(app())
      .get('/oauth/authorize')
      .query(authorizeQuery({ login_hint: hint }));

    const location = new URL(res.headers.location, 'https://genready.ai');
    expect(location.searchParams.get('email')).toBe(hint);
  });
});

describe('POST /oauth/token', () => {
  it('rejects a grant type it does not implement', async () => {
    const res = await request(app()).post('/oauth/token').send({ grant_type: 'password' });

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('unsupported_grant_type');
  });

  it('requires the verifier, not just the code', async () => {
    const res = await request(app())
      .post('/oauth/token')
      .send({ grant_type: 'authorization_code', code: 'abc', client_id: CLIENT_ID });

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('invalid_request');
  });

  it('refuses a code that belongs to a different client', async () => {
    mockConsumeCode.mockResolvedValue({
      ok: true,
      row: {
        userId: 'user-1',
        clientId: 'https://other.example/client.json',
        redirectUri: REDIRECT,
        codeChallenge: CHALLENGE,
        resource: null,
        scopes: ['analyze'],
      },
    });

    const res = await request(app())
      .post('/oauth/token')
      .send({
        grant_type: 'authorization_code',
        code: 'abc',
        code_verifier: 'a'.repeat(43),
        client_id: CLIENT_ID,
      });

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('invalid_grant');
    expect(mockIssueGrant).not.toHaveBeenCalled();
  });

  it('refuses a verifier that does not match the recorded challenge', async () => {
    mockConsumeCode.mockResolvedValue({
      ok: true,
      row: {
        userId: 'user-1',
        clientId: CLIENT_ID,
        redirectUri: REDIRECT,
        codeChallenge: CHALLENGE,
        resource: null,
        scopes: ['analyze'],
      },
    });

    const res = await request(app())
      .post('/oauth/token')
      .send({
        grant_type: 'authorization_code',
        code: 'abc',
        code_verifier: 'z'.repeat(43),
        client_id: CLIENT_ID,
      });

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('invalid_grant');
    expect(mockIssueGrant).not.toHaveBeenCalled();
  });

  it('binds the issued token to this MCP server', async () => {
    const verifier = 'a'.repeat(43);
    const { deriveChallenge } = await import('../services/oauth/pkce');

    mockConsumeCode.mockResolvedValue({
      ok: true,
      row: {
        userId: 'user-1',
        clientId: CLIENT_ID,
        redirectUri: REDIRECT,
        codeChallenge: deriveChallenge(verifier),
        resource: null,
        scopes: ['analyze', 'report:read'],
      },
    });
    mockIssueGrant.mockResolvedValue({
      accessToken: 'access',
      refreshToken: 'refresh',
      expiresIn: 3600,
      scopes: ['analyze', 'report:read'],
    });

    const res = await request(app()).post('/oauth/token').send({
      grant_type: 'authorization_code',
      code: 'abc',
      code_verifier: verifier,
      client_id: CLIENT_ID,
    });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ token_type: 'Bearer', access_token: 'access' });
    // Audience binding is what stops this token being replayed elsewhere.
    expect(mockIssueGrant).toHaveBeenCalledWith(
      expect.objectContaining({ audience: 'https://genready.ai/mcp' }),
    );
  });

  it('never caches a token response', async () => {
    const res = await request(app()).post('/oauth/token').send({ grant_type: 'password' });
    expect(res.headers['cache-control']).toContain('no-store');
  });
});

describe('agent_connected', () => {
  const verifier = 'a'.repeat(43);

  async function exchange(clientName: string, row: Record<string, unknown> = {}) {
    const { deriveChallenge } = await import('../services/oauth/pkce');
    mockConsumeCode.mockResolvedValue({
      ok: true,
      row: {
        userId: 'user-1',
        clientId: CLIENT_ID,
        clientName,
        redirectUri: REDIRECT,
        codeChallenge: deriveChallenge(verifier),
        resource: null,
        scopes: ['analyze'],
        domainId: null,
        ...row,
      },
    });
    mockIssueGrant.mockResolvedValue({
      accessToken: 'access',
      refreshToken: 'refresh',
      scopes: ['analyze'],
    });
    return request(app()).post('/oauth/token').send({
      grant_type: 'authorization_code',
      code: 'abc',
      code_verifier: verifier,
      client_id: CLIENT_ID,
    });
  }

  it.each([
    ['Claude', 'claude'],
    ['Claude Code (genready)', 'claude_code'],
    ['ChatGPT', 'chatgpt'],
    ['cursor-vscode', 'cursor'],
    ['My own <b>tool</b>', 'other'],
  ])('records the client %s as %s', async (clientName, client) => {
    const res = await exchange(clientName);

    expect(res.status).toBe(200);
    expect(mockTrackEvent.mock.calls).toEqual([
      [{ eventType: 'agent_connected', userId: 'user-1', eventData: { client } }],
    ]);
  });

  it('is not recorded for the WordPress plugin or a refused code', async () => {
    expect((await exchange('GenReady for WordPress', { domainId: 'd1' })).status).toBe(200);
    expect((await exchange('Claude', { clientId: 'https://other.example/c.json' })).status).toBe(
      400,
    );
    expect(mockTrackEvent).not.toHaveBeenCalled();
  });

  it('is not recorded for a refresh', async () => {
    mockConsumeRefresh.mockResolvedValue({
      ok: true,
      row: { userId: 'u1', clientId: CLIENT_ID, clientName: 'Claude', scopes: [], domainId: null },
    });
    mockIssueGrant.mockResolvedValue({ accessToken: 'a', refreshToken: 'r', scopes: [] });
    const res = await request(app())
      .post('/oauth/token')
      .send({ grant_type: 'refresh_token', refresh_token: 'r', client_id: CLIENT_ID });

    expect(res.status).toBe(200);
    expect(mockTrackEvent).not.toHaveBeenCalled();
  });

  it('never fails the connection', async () => {
    mockTrackEvent.mockRejectedValue(new Error('db down'));
    const res = await exchange('Claude');
    expect(res.body).toMatchObject({ access_token: 'access', refresh_token: 'refresh' });
  });
});

const WP_CID = 'https://example.com/wp-json/genready/v1/client';
const WP_REDIRECT = 'https://example.com/wp-admin/admin.php?page=genready&genready_cb=1';
const wpMetadata = () => ({
  clientId: WP_CID,
  clientName: 'GenReady for WordPress',
  softwareId: 'genready-wordpress',
  softwareVersion: '1.0.0',
  redirectUris: [WP_REDIRECT],
});

describe('WordPress clients', () => {
  it('refuses a WordPress client whose redirect is on another origin', async () => {
    mockFetchClientMetadata.mockResolvedValue({
      ok: true,
      metadata: { ...wpMetadata(), redirectUris: ['https://evil.com/cb'] },
    });
    const res = await request(app())
      .get('/oauth/authorize')
      .query(authorizeQuery({ client_id: WP_CID, redirect_uri: 'https://evil.com/cb' }));
    expect(res.status).toBe(400);
    expect(res.headers.location).toBeUndefined();
  });

  it('shows the site from client_id on the WordPress consent screen', async () => {
    signedIn();
    mockFetchClientMetadata.mockResolvedValue({ ok: true, metadata: wpMetadata() });
    const res = await request(app())
      .get('/oauth/authorize')
      .set('Cookie', AUTH_COOKIE)
      .query(authorizeQuery({ client_id: WP_CID, redirect_uri: WP_REDIRECT }));
    expect(res.status).toBe(200);
    expect(res.text).toContain('Connect example.com to GenReady?');
    expect(res.text).toContain('Signed in as owner@example.com.');
    expect(res.text).toContain('>Approve</button>');
    expect(res.text).toContain('>Cancel</button>');
    // The white-label client name is set in the PDF download dialog instead.
    expect(res.text).not.toContain('name="clientName"');
  });

  // "Allow" goes straight back to the agent, so this page is the only one that can say it.
  it('says what to ask after "Allow", before the buttons', async () => {
    signedIn();
    const { text } = await request(app())
      .get('/oauth/authorize')
      .set('Cookie', AUTH_COOKIE)
      .query(authorizeQuery());
    const examples = text.indexOf('start a new chat and ask');
    expect(examples).toBeGreaterThan(-1);
    expect(examples).toBeLessThan(text.indexOf('<form'));
    expect(text).toContain('with GenReady and tell me what to fix first.');
  });

  it('shows no example to an agent that may not scan, and none to a WordPress site', async () => {
    signedIn();
    const open = (query: Record<string, string>) =>
      request(app())
        .get('/oauth/authorize')
        .set('Cookie', AUTH_COOKIE)
        .query(authorizeQuery(query));
    expect((await open({ scope: 'report:read' })).text).not.toContain('start a new chat');
    mockFetchClientMetadata.mockResolvedValue({ ok: true, metadata: wpMetadata() });
    const wordpress = await open({ client_id: WP_CID, redirect_uri: WP_REDIRECT });
    expect(wordpress.status).toBe(200);
    expect(wordpress.text).not.toContain('start a new chat');
  });

  it('describes the WordPress grant in two plain lines, with no scope names', async () => {
    signedIn();
    mockFetchClientMetadata.mockResolvedValue({ ok: true, metadata: wpMetadata() });
    const res = await request(app())
      .get('/oauth/authorize')
      .set('Cookie', AUTH_COOKIE)
      .query(authorizeQuery({ client_id: WP_CID, redirect_uri: WP_REDIRECT }));
    expect(res.status).toBe(200);
    expect(res.text).toContain(
      'Scan example.com and show its AI readiness score. Each scan uses one scan credit from your plan.',
    );
    expect(res.text).toContain(
      'Add example.com to your GenReady account and apply the fixes you approve.',
    );
    for (const scope of WORDPRESS_SCOPES) {
      expect(res.text, scope).not.toContain(scope);
      expect(res.text, scope).not.toContain(escapeHtml(SCOPE_CONSENT_TEXT[scope]));
    }
  });

  it('never shows the client_name from the document on the WordPress screen', async () => {
    signedIn();
    mockFetchClientMetadata.mockResolvedValue({
      ok: true,
      metadata: { ...wpMetadata(), clientName: '<script>alert(1)</script>Evil Bank' },
    });
    const res = await request(app())
      .get('/oauth/authorize')
      .set('Cookie', AUTH_COOKIE)
      .query(authorizeQuery({ client_id: WP_CID, redirect_uri: WP_REDIRECT }));
    expect(res.status).toBe(200);
    expect(res.text).not.toContain('Evil Bank');
    expect(res.text).not.toContain('<script>');
  });

  it('keeps the normal consent screen for other clients', async () => {
    signedIn();
    const res = await request(app())
      .get('/oauth/authorize')
      .set('Cookie', AUTH_COOKIE)
      .query(authorizeQuery());
    expect(res.status).toBe(200);
    expect(res.text).toContain('Connect Example MCP Client to GenReady?');
    expect(res.text).not.toContain('name="clientName"');
  });

  it('labels each MCP scope with its plain text, the scope name only small below it', async () => {
    signedIn();
    const res = await request(app())
      .get('/oauth/authorize')
      .set('Cookie', AUTH_COOKIE)
      .query(authorizeQuery({ scope: 'analyze report:read' }));
    expect(res.status).toBe(200);
    for (const scope of ['analyze', 'report:read']) {
      const item = new RegExp(
        `<li[^>]*>${escapeRegExp(escapeHtml(SCOPE_CONSENT_TEXT[scope]))}<br><span[^>]*font-size:\\.75rem[^>]*>${escapeRegExp(scope)}</span></li>`,
      );
      expect(res.text, scope).toMatch(item);
    }
    expect(res.text).not.toContain('<strong');
  });

  it('says so when the site belongs to another account', async () => {
    signedIn();
    mockFetchClientMetadata.mockResolvedValue({ ok: true, metadata: wpMetadata() });
    mockEnsureDomain.mockResolvedValue({ ok: false, reason: 'verified_elsewhere' });
    const page = await request(app())
      .get('/oauth/authorize')
      .set('Cookie', AUTH_COOKIE)
      .query(authorizeQuery({ client_id: WP_CID, redirect_uri: WP_REDIRECT }));
    const consent = /name="consent" value="([^"]+)"/.exec(page.text)![1];
    const res = await request(app())
      .post('/oauth/authorize')
      .set('Cookie', AUTH_COOKIE)
      .type('form')
      .send({ consent, approve: 'yes' });
    expect(res.status).toBe(409);
    expect(res.text).toContain('connected to another GenReady account');
  });

  it('binds the approved code to the domain', async () => {
    signedIn();
    mockFetchClientMetadata.mockResolvedValue({ ok: true, metadata: wpMetadata() });
    mockEnsureDomain.mockResolvedValue({ ok: true, created: true, domain: { id: 'd1' } });
    mockStoreCode.mockResolvedValue({ code: 'the-code', expiresAt: new Date() });
    const page = await request(app())
      .get('/oauth/authorize')
      .set('Cookie', AUTH_COOKIE)
      .query(authorizeQuery({ client_id: WP_CID, redirect_uri: WP_REDIRECT }));
    const consent = /name="consent" value="([^"]+)"/.exec(page.text)![1];
    const res = await request(app())
      .post('/oauth/authorize')
      .set('Cookie', AUTH_COOKIE)
      .type('form')
      .send({ consent, approve: 'yes', clientName: 'Ignored' });
    expect(res.status).toBe(302);
    expect(mockEnsureDomain).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'u1',
        plan: 'pro',
        hostname: 'example.com',
        connectedVia: 'wordpress',
        pluginVersion: '1.0.0',
      }),
    );
    expect(mockEnsureDomain.mock.calls[0][0]).not.toHaveProperty('displayName');
    // The consent POST no longer carries a white-label client name.
    expect(mockEnsureDomain.mock.calls[0][0]).not.toHaveProperty('clientName');
    expect(mockStoreCode).toHaveBeenCalledWith(expect.objectContaining({ domainId: 'd1' }));
    // The code keeps the OAuth app's own name.
    expect(mockStoreCode).toHaveBeenCalledWith(
      expect.objectContaining({ clientName: 'GenReady for WordPress' }),
    );
  });

  it('binds the code to the site and gives a year-long refresh token', async () => {
    mockConsumeCode.mockResolvedValue({
      ok: true,
      row: {
        userId: 'u1',
        clientId: WP_CID,
        clientName: 'GenReady for WordPress',
        redirectUri: WP_REDIRECT,
        codeChallenge: CHALLENGE,
        resource: null,
        scopes: ['report:read'],
        domainId: 'd1',
      },
    });
    mockIssueGrant.mockResolvedValue({
      accessToken: 'a',
      refreshToken: 'r',
      expiresIn: 3600,
      scopes: ['report:read'],
    });
    const res = await request(app()).post('/oauth/token').type('form').send({
      grant_type: 'authorization_code',
      code: 'c',
      client_id: WP_CID,
      code_verifier: 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk',
      redirect_uri: WP_REDIRECT,
    });
    expect(res.status).toBe(200);
    expect(res.body.domain_id).toBe('d1');
    expect(mockIssueGrant).toHaveBeenCalledWith(
      expect.objectContaining({ domainId: 'd1', refreshTtlMs: 365 * 24 * 60 * 60 * 1000 }),
    );
  });

  it('keeps the domain and the year-long TTL on every refresh', async () => {
    mockConsumeRefresh.mockResolvedValue({
      ok: true,
      row: {
        userId: 'u1',
        clientId: WP_CID,
        clientName: 'GenReady for WordPress',
        scopes: ['report:read'],
        audience: 'https://genready.ai/mcp',
        grantId: 'g1',
        domainId: 'd1',
      },
    });
    mockIssueGrant.mockResolvedValue({
      accessToken: 'a2',
      refreshToken: 'r2',
      expiresIn: 3600,
      scopes: ['report:read'],
    });
    const res = await request(app()).post('/oauth/token').type('form').send({
      grant_type: 'refresh_token',
      refresh_token: 'r',
      client_id: WP_CID,
    });
    expect(res.status).toBe(200);
    expect(res.body.domain_id).toBe('d1');
    expect(mockIssueGrant).toHaveBeenCalledWith(
      expect.objectContaining({
        domainId: 'd1',
        grantId: 'g1',
        refreshTtlMs: 365 * 24 * 60 * 60 * 1000,
      }),
    );
  });

  it('leaves other clients without a domain or a long TTL', async () => {
    mockConsumeRefresh.mockResolvedValue({
      ok: true,
      row: {
        userId: 'u1',
        clientId: CLIENT_ID,
        clientName: 'Example MCP Client',
        scopes: ['analyze'],
        audience: 'https://genready.ai/mcp',
        grantId: 'g2',
        domainId: null,
      },
    });
    mockIssueGrant.mockResolvedValue({
      accessToken: 'a',
      refreshToken: 'r',
      expiresIn: 3600,
      scopes: ['analyze'],
    });
    const res = await request(app()).post('/oauth/token').type('form').send({
      grant_type: 'refresh_token',
      refresh_token: 'r',
      client_id: CLIENT_ID,
    });
    expect(res.status).toBe(200);
    expect(res.body.domain_id).toBeUndefined();
    const arg = mockIssueGrant.mock.calls[0][0];
    expect(arg.refreshTtlMs).toBeUndefined();
    expect(arg.domainId).toBeNull();
  });

  it('keeps single-use refresh after the TTL change', async () => {
    mockConsumeRefresh.mockResolvedValue({ ok: false, reason: 'revoked' });
    const res = await request(app()).post('/oauth/token').type('form').send({
      grant_type: 'refresh_token',
      refresh_token: 'used-once',
      client_id: WP_CID,
    });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('invalid_grant');
  });
});

describe('WordPress refusal pages', () => {
  const BACK = 'https://example.com/wp-admin/admin.php?page=genready';
  const HELP = 'https://genready.ai/help';
  const DOMAIN_HELP = 'https://genready.ai/help/adding-and-verifying-your-domain';
  const PRICING = 'https://genready.ai/pricing';

  const hrefs = (html: string) =>
    [...html.matchAll(/href="([^"]+)"/g)].map((m) => unescapeHtml(m[1]));

  function wpConsent(over: Record<string, unknown> = {}) {
    return signConsent({
      userId: 'u1',
      clientId: WP_CID,
      clientName: 'GenReady for WordPress',
      redirectUri: WP_REDIRECT,
      codeChallenge: CHALLENGE,
      resource: null,
      scopes: ['analyze'],
      state: null,
      wordpress: true,
      softwareVersion: '1.0.0',
      exp: Math.floor(Date.now() / 1000) + 600,
      ...over,
    } as Parameters<typeof signConsent>[0]);
  }

  async function approve(reason: string, plan = 'pro') {
    signedIn();
    mockGetUser.mockResolvedValue({ id: 'u1', email: 'owner@example.com', plan });
    mockEnsureDomain.mockResolvedValue({ ok: false, reason });
    return request(app())
      .post('/oauth/authorize')
      .set('Cookie', AUTH_COOKIE)
      .type('form')
      .send({ consent: wpConsent(), approve: 'yes' });
  }

  it('links back to the site and to help when the request is incomplete', async () => {
    const res = await request(app()).get('/oauth/authorize').query({ client_id: WP_CID });
    expect(res.status).toBe(400);
    expect(hrefs(res.text)).toEqual([BACK, HELP]);
    expect(res.text).toContain('Back to your site');
  });

  it('links back to the site when the client document is bad or unreachable', async () => {
    mockFetchClientMetadata.mockResolvedValue({ ok: false, reason: 'not reachable' });
    const res = await request(app())
      .get('/oauth/authorize')
      .query(authorizeQuery({ client_id: WP_CID, redirect_uri: WP_REDIRECT }));
    expect(res.status).toBe(400);
    expect(hrefs(res.text)).toEqual([BACK, HELP]);
  });

  it('adds no links for a client that is not the WordPress plugin', async () => {
    mockFetchClientMetadata.mockResolvedValue({ ok: false, reason: 'not reachable' });
    const res = await request(app()).get('/oauth/authorize').query(authorizeQuery());
    expect(res.status).toBe(400);
    expect(hrefs(res.text)).toEqual([]);
  });

  it('never links to a client_id that is not a valid https URL', async () => {
    mockFetchClientMetadata.mockResolvedValue({ ok: false, reason: 'not https' });
    const res = await request(app())
      .get('/oauth/authorize')
      .query(
        authorizeQuery({
          client_id: 'http://evil.example/wp-json/genready/v1/client',
          redirect_uri: WP_REDIRECT,
        }),
      );
    expect(res.status).toBe(400);
    expect(res.text).not.toContain('evil.example/wp-admin');
    expect(hrefs(res.text)).not.toContain('http://evil.example/wp-admin/admin.php?page=genready');
  });

  it('escapes the back link', async () => {
    const odd = "https://example.com/it's/wp-json/genready/v1/client";
    mockFetchClientMetadata.mockResolvedValue({ ok: false, reason: 'not reachable' });
    const res = await request(app())
      .get('/oauth/authorize')
      .query(authorizeQuery({ client_id: odd, redirect_uri: WP_REDIRECT }));
    expect(res.text).not.toContain("it's");
    expect(hrefs(res.text)[0]).toBe("https://example.com/it's/wp-admin/admin.php?page=genready");
  });

  it('links back when the redirect is not registered', async () => {
    mockFetchClientMetadata.mockResolvedValue({ ok: true, metadata: wpMetadata() });
    const res = await request(app())
      .get('/oauth/authorize')
      .query(
        authorizeQuery({
          client_id: WP_CID,
          redirect_uri: 'https://example.com/wp-admin/elsewhere',
        }),
      );
    expect(res.status).toBe(400);
    expect(res.text).toContain('has not registered');
    expect(hrefs(res.text)).toEqual([BACK, HELP]);
  });

  it('links back to the client_id site when the redirect is on another origin', async () => {
    mockFetchClientMetadata.mockResolvedValue({
      ok: true,
      metadata: { ...wpMetadata(), redirectUris: ['https://evil.com/cb'] },
    });
    const res = await request(app())
      .get('/oauth/authorize')
      .query(authorizeQuery({ client_id: WP_CID, redirect_uri: 'https://evil.com/cb' }));
    expect(res.status).toBe(400);
    expect(hrefs(res.text)).toEqual([BACK, HELP]);
    expect(res.text).not.toContain('evil.com');
  });

  it('links back when the approval has expired', async () => {
    signedIn();
    const res = await request(app())
      .post('/oauth/authorize')
      .set('Cookie', AUTH_COOKIE)
      .type('form')
      .send({ consent: wpConsent({ exp: Math.floor(Date.now() / 1000) - 60 }), approve: 'yes' });
    expect(res.status).toBe(400);
    expect(res.text).toContain('expired');
    expect(hrefs(res.text)).toEqual([BACK, HELP]);
  });

  it('adds no back link for a forged approval', async () => {
    const forged = wpConsent().split('.')[0] + '.bad-mac';
    const res = await request(app())
      .post('/oauth/authorize')
      .type('form')
      .send({ consent: forged, approve: 'yes' });
    expect(res.status).toBe(400);
    expect(hrefs(res.text)).toEqual([]);
  });

  it('links back when the approval belongs to another session', async () => {
    signedIn();
    const res = await request(app())
      .post('/oauth/authorize')
      .set('Cookie', AUTH_COOKIE)
      .type('form')
      .send({ consent: wpConsent({ userId: 'u2' }), approve: 'yes' });
    expect(res.status).toBe(401);
    expect(hrefs(res.text)).toEqual([BACK, HELP]);
  });

  it('links to the domain help article when the site is verified elsewhere', async () => {
    const res = await approve('verified_elsewhere');
    expect(res.status).toBe(409);
    expect(hrefs(res.text)).toEqual([BACK, DOMAIN_HELP]);
  });

  it('links to pricing when the plan has no free site slot', async () => {
    const res = await approve('limit_reached');
    expect(res.status).toBe(402);
    expect(hrefs(res.text)).toEqual([BACK, DOMAIN_HELP, PRICING]);
  });

  it('offers an upgrade below the top plan and contact on the top plan', async () => {
    expect((await approve('limit_reached', 'agency')).text).not.toContain('support@genready.ai');
    expect((await approve('limit_reached', 'agency50')).text).toContain(
      'or contact us at support@genready.ai for more sites.',
    );
    // The top plan has nothing to upgrade to.
    expect((await approve('limit_reached', 'agency50')).text).not.toContain('upgrade');
  });

  it('links back when the site address is not valid', async () => {
    const res = await approve('invalid_hostname');
    expect(res.status).toBe(400);
    expect(hrefs(res.text)).toEqual([BACK, DOMAIN_HELP]);
  });
});

describe('POST /oauth/revoke', () => {
  it('revokes the whole grant and answers 200', async () => {
    mockRevokeByToken.mockResolvedValue(undefined);
    const res = await request(app())
      .post('/oauth/revoke')
      .type('form')
      .send({ token: 'rt', client_id: CLIENT_ID });
    expect(res.status).toBe(200);
    expect(mockRevokeByToken).toHaveBeenCalledWith('rt', CLIENT_ID);
  });

  it('answers 200 for an unknown token too', async () => {
    mockRevokeByToken.mockResolvedValue(undefined);
    const res = await request(app())
      .post('/oauth/revoke')
      .type('form')
      .send({ token: 'nope', client_id: CLIENT_ID });
    expect(res.status).toBe(200);
  });

  it('answers 500 server_error when the revoke fails, without logging the token', async () => {
    const secret = 'rt-secret-value-123';
    mockRevokeByToken.mockRejectedValue(new Error(`db down while revoking ${secret}`));
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await request(app())
      .post('/oauth/revoke')
      .type('form')
      .send({ token: secret, client_id: CLIENT_ID });
    expect(res.status).toBe(500);
    expect(res.headers['content-type']).toContain('application/json');
    expect(res.headers['cache-control']).toContain('no-store');
    expect(res.body).toEqual({
      error: 'server_error',
      error_description: 'GenReady could not end this connection. Try again.',
    });
    expect(logged).toHaveBeenCalled();
    expect(JSON.stringify(logged.mock.calls)).not.toContain(secret);
    logged.mockRestore();
  });

  it('needs a token and a client_id', async () => {
    const res = await request(app()).post('/oauth/revoke').type('form').send({});
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('invalid_request');
    expect(mockRevokeByToken).not.toHaveBeenCalled();
  });

  it('advertises the endpoint', async () => {
    const res = await request(app()).get('/.well-known/oauth-authorization-server');
    expect(res.body.revocation_endpoint).toBe('https://genready.ai/oauth/revoke');
  });
});

// Phase 3e: the account behind the signed-in person. The consent page reads the
// session itself, so it resolves the account itself.
describe('consent for team accounts', () => {
  const TRIAL_END = new Date('2027-01-20T00:00:00.000Z');
  const OWNER = {
    id: 'owner-1',
    email: 'agency@example.com',
    plan: 'agency',
    role: 'user',
    trialEndsAt: TRIAL_END,
  };
  const MEMBER = { id: 'u1', email: 'member@example.com', plan: 'free', role: 'user' };

  function teamLogin(row: Record<string, unknown>, owner: Record<string, unknown> = OWNER) {
    mockGetSession.mockResolvedValue({ expiresAt: new Date(Date.now() + 60000) });
    mockGetUser.mockImplementation(async (id: string) =>
      id === 'u1' ? MEMBER : id === 'owner-1' ? owner : undefined,
    );
    membershipRows.push({ ownerId: 'owner-1', clientId: null, suspendedAt: null, ...row });
  }

  const wpConsent = () =>
    signConsent({
      userId: 'u1',
      clientId: WP_CID,
      clientName: 'GenReady for WordPress',
      redirectUri: WP_REDIRECT,
      codeChallenge: CHALLENGE,
      resource: null,
      scopes: ['analyze'],
      state: null,
      wordpress: true,
      softwareVersion: '1.0.0',
      exp: Math.floor(Date.now() / 1000) + 600,
    } as Parameters<typeof signConsent>[0]);

  const approve = () =>
    request(app())
      .post('/oauth/authorize')
      .set('Cookie', AUTH_COOKIE)
      .type('form')
      .send({ consent: wpConsent(), approve: 'yes' });

  it('refuses a client user who approves: 403, no code, no site', async () => {
    teamLogin({ role: 'client', clientId: 'client-1' });

    const res = await approve();

    expect(res.status).toBe(403);
    expect(res.text).toContain('This login cannot connect apps');
    expect(mockStoreCode).not.toHaveBeenCalled();
    expect(mockEnsureDomain).not.toHaveBeenCalled();
  });

  it('refuses a paused member who approves', async () => {
    teamLogin({ role: 'member', suspendedAt: new Date('2026-12-01T00:00:00.000Z') });

    const res = await approve();

    expect(res.status).toBe(403);
    expect(mockStoreCode).not.toHaveBeenCalled();
    expect(mockEnsureDomain).not.toHaveBeenCalled();
  });

  it('refuses a member whose owner has no Agency plan: 403, no code, no site', async () => {
    teamLogin({ role: 'member' }, { ...OWNER, plan: 'pro3', trialEndsAt: null });

    const res = await approve();

    expect(res.status).toBe(403);
    expect(res.text).toContain('This login cannot connect apps');
    expect(mockStoreCode).not.toHaveBeenCalled();
    expect(mockEnsureDomain).not.toHaveBeenCalled();
  });

  it('shows no consent screen to a member whose owner has no Agency plan', async () => {
    teamLogin({ role: 'member' }, { ...OWNER, plan: 'pro3', trialEndsAt: null });
    mockFetchClientMetadata.mockResolvedValue({ ok: true, metadata: wpMetadata() });

    const res = await request(app())
      .get('/oauth/authorize')
      .set('Cookie', AUTH_COOKIE)
      .query(authorizeQuery({ client_id: WP_CID, redirect_uri: WP_REDIRECT }));

    expect(res.status).toBe(403);
    expect(res.text).not.toContain('name="consent"');
  });

  it('shows no consent screen to a client user', async () => {
    teamLogin({ role: 'client', clientId: 'client-1' });
    mockFetchClientMetadata.mockResolvedValue({ ok: true, metadata: wpMetadata() });

    const res = await request(app())
      .get('/oauth/authorize')
      .set('Cookie', AUTH_COOKIE)
      .query(authorizeQuery({ client_id: WP_CID, redirect_uri: WP_REDIRECT }));

    expect(res.status).toBe(403);
    expect(res.text).not.toContain('name="consent"');
  });

  it("puts a member's WordPress site on the owner row and keeps the grant on the member", async () => {
    teamLogin({ role: 'member' });
    mockEnsureDomain.mockResolvedValue({ ok: true, created: true, domain: { id: 'd1' } });
    mockStoreCode.mockResolvedValue({ code: 'the-code', expiresAt: new Date() });

    const res = await approve();

    expect(res.status).toBe(302);
    expect(mockEnsureDomain).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'owner-1', plan: 'agency', trialEndsAt: TRIAL_END }),
    );
    expect(mockStoreCode).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'u1', domainId: 'd1' }),
    );
  });
});

describe('the consent page of a self-hosted copy', () => {
  // Not unstubAllEnvs: the secret of the whole file is a stub too.
  beforeEach(() => vi.stubEnv('SELF_HOSTED', '1'));
  afterEach(() => vi.stubEnv('SELF_HOSTED', undefined));

  const page = async (query: Record<string, string>) => {
    signedIn();
    const res = await request(app())
      .get('/oauth/authorize')
      .set('Cookie', AUTH_COOKIE)
      .query(authorizeQuery(query));
    expect(res.status).toBe(200);
    return res.text;
  };

  it('names no plan, no credit and no weekly limit', async () => {
    const text = await page({ scope: 'analyze usage:read site:analyze content:write' });
    expect(text).toContain('Scan a page for AI readiness.<br>');
    expect(text).toContain('One scan reads up to 5,000 pages.');
    expect(text).not.toMatch(/credit|your plan|a week/);
  });

  it('names none for a WordPress site', async () => {
    mockFetchClientMetadata.mockResolvedValue({ ok: true, metadata: wpMetadata() });
    const text = await page({ client_id: WP_CID, redirect_uri: WP_REDIRECT });
    expect(text).toContain('Scan example.com and show its AI readiness score.</li>');
    expect(text).not.toMatch(/credit|your plan|a week/);
  });
});

describe('GET /oauth/authorize without an account', () => {
  // Not unstubAllEnvs: the secret of the whole file is a stub too.
  afterEach(() => vi.stubEnv('SELF_HOSTED', undefined));

  it('in a self-hosted copy asks to sign in before it loads the address of the client', async () => {
    vi.stubEnv('SELF_HOSTED', '1');
    const res = await request(app()).get('/oauth/authorize').query(authorizeQuery());
    expect(res.status).toBe(302);
    expect(res.headers.location).toMatch(/^\/auth\/login\?returnTo=%2Foauth%2Fauthorize/);
    expect(mockFetchClientMetadata).not.toHaveBeenCalled();
  });

  it('in a self-hosted copy loads it for a signed-in user', async () => {
    vi.stubEnv('SELF_HOSTED', '1');
    signedIn();
    const res = await request(app())
      .get('/oauth/authorize')
      .query(authorizeQuery())
      .set('Cookie', AUTH_COOKIE);
    expect(res.status).toBe(200);
    expect(mockFetchClientMetadata).toHaveBeenCalledTimes(1);
  });

  it('in the cloud still checks the client first', async () => {
    const res = await request(app()).get('/oauth/authorize').query(authorizeQuery());
    expect(res.status).toBe(302);
    expect(mockFetchClientMetadata).toHaveBeenCalledTimes(1);
  });
});
