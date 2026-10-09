import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';

const { mockFetchClientMetadata, mockStoreCode, mockConsumeCode, mockIssueGrant, mockGetUser } =
  vi.hoisted(() => ({
    mockFetchClientMetadata: vi.fn(),
    mockStoreCode: vi.fn(),
    mockConsumeCode: vi.fn(),
    mockIssueGrant: vi.fn(),
    mockGetUser: vi.fn(),
  }));

vi.stubEnv('JWT_SECRET', 'test-secret-for-oauth-consent-signing');
vi.stubEnv('PUBLIC_ORIGIN', 'https://genready.ai');

vi.mock('../db', () => ({ db: {}, pool: {} }));
vi.mock('../storage', () => ({
  storage: { getUser: mockGetUser, getSession: vi.fn().mockResolvedValue(null) },
}));
vi.mock('../services/oauth/clientMetadata', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/oauth/clientMetadata')>()),
  fetchClientMetadata: mockFetchClientMetadata,
}));
vi.mock('../services/oauth/tokens', () => ({
  ACCESS_TOKEN_EXPIRES_IN_SECONDS: 3600,
  storeAuthorizationCode: mockStoreCode,
  consumeAuthorizationCode: mockConsumeCode,
  consumeRefreshToken: vi.fn(),
  issueGrant: mockIssueGrant,
}));
vi.mock('../middleware/csrf', () => ({
  csrfProtection: { generateCsrfToken: () => 'csrf-test-token' },
}));

import oauthRouter from '../routes/oauth';

const CLIENT_ID = 'https://app.example.com/client.json';
const REDIRECT = 'https://app.example.com/callback';
const CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';

function app() {
  const server = express();
  server.use(express.urlencoded({ extended: false }));
  server.use(express.json());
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

beforeEach(() => {
  vi.clearAllMocks();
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
    // The advertised set is the minimum for basic use, not everything.
    expect(res.body.scopes_supported).not.toContain('site:analyze');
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
