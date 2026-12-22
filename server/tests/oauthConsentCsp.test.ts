/**
 * The consent page's form posts to /oauth/authorize, and that POST answers
 * with a redirect to the client. Browsers apply the page's form-action to
 * redirects that follow a form submission, so with prod's
 * `form-action 'self'` both Approve and Deny were blocked. The consent page
 * has to allow its own redirect_uri's origin, and nothing else.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import express, { type NextFunction, type Response } from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { randomBytes } from 'node:crypto';

const { mockFetchClientMetadata, mockGetUser, mockGetSession } = vi.hoisted(() => ({
  mockFetchClientMetadata: vi.fn(),
  mockGetUser: vi.fn(),
  mockGetSession: vi.fn(),
}));

vi.stubEnv('JWT_SECRET', 'test-secret-for-oauth-consent-signing');
vi.stubEnv('PUBLIC_ORIGIN', 'https://genready.ai');

vi.mock('../db', async () => ({
  db: (await import('./helpers/fakeAccount')).noMembershipDb,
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
  storeAuthorizationCode: vi.fn(),
  consumeAuthorizationCode: vi.fn(),
  consumeRefreshToken: vi.fn(),
  revokeByToken: vi.fn(),
  issueGrant: vi.fn(),
}));
vi.mock('../services/domainService', () => ({ ensureDomainForUser: vi.fn() }));
vi.mock('../middleware/csrf', () => ({
  csrfProtection: { generateCsrfToken: () => 'csrf-test-token' },
}));

import oauthRouter from '../routes/oauth';
import { CSP_DIRECTIVES, allowFormActionTo } from '../middleware/csp';

const CLIENT_ID = 'https://client.example/client.json';
const REDIRECT = 'https://client.example/callback';
const WP_CID = 'https://example.com/wp-json/genready/v1/client';
const WP_REDIRECT = 'https://example.com/wp-admin/admin.php?page=genready&genready_cb=1';
const CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';
const AUTH_COOKIE = `auth-token=${jwt.sign({ userId: 'u1' }, 'test-secret-for-oauth-consent-signing')}`;

/** The shape helmet writes in production: directives joined by ';'. */
const PROD_LIKE_CSP =
  "default-src 'self';script-src 'self' 'nonce-abc';base-uri 'self';form-action 'self';frame-ancestors 'self';object-src 'none'";

function app(csp: string | null) {
  const server = express();
  server.use(express.urlencoded({ extended: false }));
  server.use(cookieParser());
  if (csp) {
    server.use((_req, res: Response, next: NextFunction) => {
      res.setHeader('Content-Security-Policy', csp);
      next();
    });
  }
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

function directives(header: string | undefined): string[] {
  return (header ?? '').split(';').map((d) => d.trim());
}

beforeEach(() => {
  vi.resetAllMocks();
  mockGetSession.mockResolvedValue({ expiresAt: new Date(Date.now() + 60000) });
  mockGetUser.mockResolvedValue({ id: 'u1', email: 'owner@example.com', plan: 'pro' });
  mockFetchClientMetadata.mockResolvedValue({
    ok: true,
    metadata: { clientId: CLIENT_ID, clientName: 'Example MCP Client', redirectUris: [REDIRECT] },
  });
});

describe('consent page CSP', () => {
  it("lets the MCP consent form follow its redirect to the client's origin", async () => {
    const res = await request(app(PROD_LIKE_CSP))
      .get('/oauth/authorize')
      .set('Cookie', AUTH_COOKIE)
      .query(authorizeQuery());

    expect(res.status).toBe(200);
    expect(directives(res.headers['content-security-policy'])).toEqual(
      directives(PROD_LIKE_CSP).map((d) =>
        d === "form-action 'self'" ? "form-action 'self' https://client.example" : d,
      ),
    );
  });

  it('lets the WordPress consent form follow its redirect to the site', async () => {
    mockFetchClientMetadata.mockResolvedValue({
      ok: true,
      metadata: {
        clientId: WP_CID,
        clientName: 'GenReady for WordPress',
        softwareId: 'genready-wordpress',
        softwareVersion: '1.0.0',
        redirectUris: [WP_REDIRECT],
      },
    });
    const res = await request(app(PROD_LIKE_CSP))
      .get('/oauth/authorize')
      .set('Cookie', AUTH_COOKIE)
      .query(authorizeQuery({ client_id: WP_CID, redirect_uri: WP_REDIRECT }));

    expect(res.status).toBe(200);
    expect(directives(res.headers['content-security-policy'])).toContain(
      "form-action 'self' https://example.com",
    );
  });

  it('keeps the strict form-action on a page without a form', async () => {
    mockFetchClientMetadata.mockResolvedValue({ ok: false, reason: 'not valid JSON' });
    const res = await request(app(PROD_LIKE_CSP))
      .get('/oauth/authorize')
      .set('Cookie', AUTH_COOKIE)
      .query(authorizeQuery());

    expect(res.status).toBe(400);
    expect(res.headers['content-security-policy']).toBe(PROD_LIKE_CSP);
  });

  it('adds no CSP where none was set (not production)', async () => {
    const res = await request(app(null))
      .get('/oauth/authorize')
      .set('Cookie', AUTH_COOKIE)
      .query(authorizeQuery());

    expect(res.status).toBe(200);
    expect(res.headers['content-security-policy']).toBeUndefined();
  });
});

/** server/index.ts in production: a nonce, then helmet with the real directives. */
function prodApp() {
  const server = express();
  server.use(express.urlencoded({ extended: false }));
  server.use(cookieParser());
  server.use((_req, res: Response, next: NextFunction) => {
    res.locals.cspNonce = randomBytes(16).toString('base64');
    next();
  });
  server.use(helmet({ contentSecurityPolicy: { directives: CSP_DIRECTIVES } }));
  server.use(oauthRouter);
  return server;
}

const withoutNonce = (header: string | undefined) =>
  directives(header).map((d) => d.replace(/'nonce-[^']+'/, "'nonce'"));

describe('consent page CSP with the production helmet config', () => {
  it('widens form-action to the client origin and changes nothing else', async () => {
    const page = await request(prodApp())
      .get('/oauth/authorize')
      .set('Cookie', AUTH_COOKIE)
      .query(authorizeQuery());
    const plain = await request(prodApp()).get('/.well-known/oauth-authorization-server');

    expect(page.status).toBe(200);
    expect(directives(plain.headers['content-security-policy'])).toContain("form-action 'self'");
    expect(withoutNonce(page.headers['content-security-policy'])).toEqual(
      withoutNonce(plain.headers['content-security-policy']).map((d) =>
        d === "form-action 'self'" ? "form-action 'self' https://client.example" : d,
      ),
    );
  });
});

describe('allowFormActionTo', () => {
  function fakeResponse(csp?: string) {
    const headers = new Map<string, string>();
    if (csp !== undefined) headers.set('content-security-policy', csp);
    return {
      headers,
      res: {
        getHeader: (name: string) => headers.get(name.toLowerCase()),
        setHeader: (name: string, value: string) => headers.set(name.toLowerCase(), value),
      } as unknown as Response,
    };
  }

  it('keeps a loopback port in the allowed origin', () => {
    const { res, headers } = fakeResponse(PROD_LIKE_CSP);
    allowFormActionTo(res, 'http://127.0.0.1:33418/callback');
    expect(directives(headers.get('content-security-policy'))).toContain(
      "form-action 'self' http://127.0.0.1:33418",
    );
  });

  it.each([
    ['an IPv6 literal', 'http://[::1]:8080/callback'],
    ['an opaque origin', 'data:text/html,hi'],
    ['a non-URL', 'not a url'],
  ])('leaves the policy alone for %s', (_label, uri) => {
    const { res, headers } = fakeResponse(PROD_LIKE_CSP);
    allowFormActionTo(res, uri);
    expect(headers.get('content-security-policy')).toBe(PROD_LIKE_CSP);
  });

  it('adds no form-action to a policy that has none', () => {
    const { res, headers } = fakeResponse("default-src 'self'");
    allowFormActionTo(res, REDIRECT);
    expect(headers.get('content-security-policy')).toBe("default-src 'self'");
  });

  it('sets no header when there was none', () => {
    const { res, headers } = fakeResponse();
    allowFormActionTo(res, REDIRECT);
    expect(headers.has('content-security-policy')).toBe(false);
  });
});
