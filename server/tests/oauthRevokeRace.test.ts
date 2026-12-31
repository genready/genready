import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';

/**
 * Security audit run-3: a refresh rotates in two statements (claim the old
 * refresh token, then insert the new pair). A revocation that ran between
 * them updated only the rows that existed, so the new pair stayed live and
 * the app kept access after a Disconnect. The real route and token service
 * run here on an in-memory database, and the revocation is scheduled in that
 * window.
 */
type Row = Record<string, any>;
type Pred = (r: Row) => boolean;
type Col = { k: string };

const H = vi.hoisted(() => {
  const table = (name: string, cols: string[]) =>
    Object.fromEntries([['__name', name], ...cols.map((c) => [c, { k: c }])]);
  const store: Record<string, Row[]> = {
    oauth_tokens: [],
    oauth_codes: [],
    oauth_revoked_grants: [],
    domains: [],
  };
  const state = { beforeTokenInsert: null as null | (() => Promise<void>), seq: 0 };
  const later = <T>(run: () => T | Promise<T>) => ({
    then: (ok: (v: T) => unknown, bad?: (e: unknown) => unknown) =>
      Promise.resolve().then(run).then(ok, bad),
  });
  const pick = (r: Row, proj?: Record<string, Col>) =>
    proj ? Object.fromEntries(Object.entries(proj).map(([a, c]) => [a, r[c.k]])) : { ...r };
  const select = (distinct: boolean) => (proj?: Record<string, Col>) => ({
    from: (t: Row) => ({
      where: (p: Pred) => {
        const run = () => {
          const rows = store[t.__name].filter(p).map((r) => pick(r, proj));
          return distinct ? [...new Map(rows.map((r) => [JSON.stringify(r), r])).values()] : rows;
        };
        return { ...later(run), limit: (n: number) => later(() => run().slice(0, n)) };
      },
    }),
  });
  const insertRows = async (t: Row, v: Row | Row[], skipConflicts: boolean) => {
    if (t.__name === 'oauth_tokens' && state.beforeTokenInsert) {
      const hook = state.beforeTokenInsert;
      state.beforeTokenInsert = null;
      await hook();
    }
    const added: Row[] = [];
    for (const r of Array.isArray(v) ? v : [v]) {
      const key = t.__name === 'oauth_revoked_grants' ? 'grantId' : 'id';
      const row = {
        revokedAt: t.__name === 'oauth_revoked_grants' ? new Date() : null,
        lastUsedAt: null,
        usedAt: null,
        createdAt: new Date(),
        id: `row-${++state.seq}`,
        ...r,
      };
      if (store[t.__name].some((x) => x[key] === row[key])) {
        if (skipConflicts) continue;
        throw new Error('duplicate key');
      }
      store[t.__name].push(row);
      added.push(row);
    }
    return added;
  };
  const fakeDb = {
    select: select(false),
    selectDistinct: select(true),
    update: (t: Row) => ({
      set: (v: Row) => ({
        where: (p: Pred) => {
          const run = () => {
            const hit = store[t.__name].filter(p);
            hit.forEach((r) => Object.assign(r, v));
            return hit;
          };
          return {
            ...later(run),
            returning: (proj: Record<string, Col>) => later(() => run().map((r) => pick(r, proj))),
          };
        },
      }),
    }),
    insert: (t: Row) => ({
      values: (v: Row | Row[]) => ({
        ...later(() => insertRows(t, v, false)),
        onConflictDoNothing: () => ({
          ...later(() => insertRows(t, v, true)),
          returning: (proj: Record<string, Col>) =>
            later(async () => (await insertRows(t, v, true)).map((r) => pick(r, proj))),
        }),
      }),
    }),
    delete: () => ({ where: async () => undefined }),
  };
  return { table, store, state, fakeDb };
});

vi.mock('../services/analyticsService', () => ({ trackEvent: async () => undefined }));
vi.mock('drizzle-orm', () => ({
  eq: (c: Col, v: unknown) => (r: Row) => r[c.k] === v,
  lt: (c: Col, v: any) => (r: Row) => r[c.k] < v,
  and:
    (...ps: Pred[]) =>
    (r: Row) =>
      ps.every((p) => p(r)),
  inArray: (c: Col, vs: unknown[]) => (r: Row) => vs.includes(r[c.k]),
  notExists: () => () => true,
  sql: (strings: TemplateStringsArray, ...vals: Col[]) => {
    if (strings.join('?').includes('IS NULL')) return (r: Row) => r[vals[0].k] == null;
    throw new Error('unexpected sql in the fake database');
  },
}));
vi.mock('@shared/schemas/oauth', () => ({
  oauthTokens: H.table('oauth_tokens', [
    'id',
    'tokenHash',
    'kind',
    'userId',
    'clientId',
    'clientName',
    'scopes',
    'audience',
    'grantId',
    'domainId',
    'expiresAt',
    'revokedAt',
    'lastUsedAt',
    'createdAt',
  ]),
  oauthAuthorizationCodes: H.table('oauth_codes', ['id', 'codeHash', 'expiresAt', 'usedAt']),
  oauthRevokedGrants: H.table('oauth_revoked_grants', ['grantId', 'revokedAt']),
}));
vi.mock('@shared/schemas/domains', () => ({ domains: H.table('domains', ['id', 'lastSeenAt']) }));
vi.mock('../db', () => ({ db: H.fakeDb, pool: {} }));
vi.mock('../storage', () => ({ storage: {} }));
// The consent page resolves an account; this test never opens it, and the schema behind it needs real drizzle.
vi.mock('../ee/account', () => ({ resolveAccount: vi.fn() }));
vi.mock('../middleware/csrf', () => ({ csrfProtection: { generateCsrfToken: () => 'x' } }));
vi.mock('../services/domainService', () => ({ ensureDomainForUser: vi.fn() }));
vi.mock('../services/usageService', () => ({ resolveEffectivePlan: () => 'free' }));

import * as tokens from '../services/oauth/tokens';
import oauthRouter, { mcpResourceUri } from '../routes/oauth';

const CLIENT = 'https://client.example/oauth/client.json';
const USER = '00000000-0000-4000-8000-000000000001';

function app() {
  const a = express();
  a.use(express.urlencoded({ extended: false }));
  a.use(oauthRouter);
  return a;
}

const refresh = (refreshToken: string) =>
  request(app())
    .post('/oauth/token')
    .type('form')
    .send({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: CLIENT });

async function newGrant() {
  const grant = await tokens.issueGrant({
    userId: USER,
    clientId: CLIENT,
    clientName: 'Test client',
    scopes: ['analyze', 'report:read'],
    audience: mcpResourceUri(),
  });
  return { ...grant, grantId: H.store.oauth_tokens[0].grantId as string };
}

beforeEach(() => {
  for (const name of Object.keys(H.store)) H.store[name] = [];
  H.state.beforeTokenInsert = null;
});

describe('a refresh that overlaps a revocation', () => {
  it('still rotates the tokens when nothing revokes the grant', async () => {
    const first = await newGrant();
    const res = await refresh(first.refreshToken);
    expect(res.status).toBe(200);
    expect((await tokens.validateAccessToken(res.body.access_token, mcpResourceUri())).ok).toBe(
      true,
    );
    expect((await refresh(res.body.refresh_token)).status).toBe(200);
    expect(await tokens.listConnections(USER)).toHaveLength(1);
  });

  const revocations: Record<string, (grantId: string) => Promise<void>> = {
    'Disconnect (revokeConnection)': async (grantId) => {
      expect(await tokens.revokeConnection(USER, grantId)).toBe(true);
    },
    'POST /oauth/revoke or refresh reuse (revokeGrant)': (grantId) => tokens.revokeGrant(grantId),
    'the Google sign-in clean-up (revokeAllOAuthTokensForUser)': () =>
      tokens.revokeAllOAuthTokensForUser(USER),
  };

  it.each(Object.entries(revocations))('leaves no live tokens after %s', async (_name, revoke) => {
    const first = await newGrant();
    H.state.beforeTokenInsert = () => revoke(first.grantId);

    const res = await refresh(first.refreshToken);

    const access = await tokens.validateAccessToken(res.body.access_token, mcpResourceUri());
    expect(access).toEqual({ ok: false, reason: 'revoked' });
    expect((await refresh(res.body.refresh_token)).status).toBe(400);
    expect(await tokens.listConnections(USER)).toEqual([]);
  });

  it('does not let one account disconnect the grant of another', async () => {
    const first = await newGrant();
    expect(await tokens.revokeConnection('someone-else', first.grantId)).toBe(false);
    expect((await tokens.validateAccessToken(first.accessToken, mcpResourceUri())).ok).toBe(true);
  });
});
