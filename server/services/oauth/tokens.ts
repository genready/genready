/**
 * Issuing, checking and revoking OAuth tokens.
 *
 * Tokens are opaque random strings, stored as SHA-256 hashes exactly like API
 * keys. Opaque rather than JWT because revocation has to be immediate:
 * somebody disconnecting an app expects it to stop working now, not when a
 * signature happens to expire.
 *
 * Two rules here are load-bearing:
 *
 * A token is only good for the resource it was issued for. RFC 8707 exists
 * because a token minted for one server and replayed at another is a confused
 * deputy, and the MCP spec makes the audience check a MUST.
 *
 * A refresh token is single use, and reusing one revokes the whole grant. A
 * replayed refresh token means either the client is buggy or somebody stole
 * it, and there is no way to tell which from here, so the safe reading is
 * theft.
 */
import { randomBytes, createHash, randomUUID } from 'node:crypto';
import { and, eq, inArray, lt, notExists, sql } from 'drizzle-orm';
import { db } from '../../db';
import { domains } from '@shared/schemas/domains';
import {
  oauthAuthorizationCodes,
  oauthRevokedGrants,
  oauthTokens,
  type OAuthAuthorizationCodeRow,
  type OAuthTokenRow,
} from '@shared/schemas/oauth';

/** An access token lives an hour; the refresh token is how a client goes longer. */
const ACCESS_TOKEN_TTL_MS = 60 * 60 * 1000;
const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** Long enough for a browser redirect and a token call, and no longer. */
export const AUTHORIZATION_CODE_TTL_MS = 60 * 1000;

export const ACCESS_TOKEN_EXPIRES_IN_SECONDS = ACCESS_TOKEN_TTL_MS / 1000;

function hash(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function newSecret(): string {
  return randomBytes(32).toString('base64url');
}

export interface IssuedGrant {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  scopes: string[];
}

export interface GrantInput {
  userId: string;
  clientId: string;
  clientName?: string | null;
  scopes: string[];
  audience: string | null;
  /** Rotating a refresh token keeps the original grant id. */
  grantId?: string;
  /** The one site this grant is bound to, for WordPress connections. */
  domainId?: string | null;
  /** Overrides the default refresh lifetime. Each rotation starts it afresh. */
  refreshTtlMs?: number;
}

/** Mint an access and refresh token pair for one approved grant. */
export async function issueGrant(input: GrantInput): Promise<IssuedGrant> {
  const accessToken = newSecret();
  const refreshToken = newSecret();
  const now = Date.now();
  const grantId = input.grantId ?? randomUUID();

  await db.insert(oauthTokens).values([
    {
      tokenHash: hash(accessToken),
      kind: 'access',
      userId: input.userId,
      clientId: input.clientId,
      clientName: input.clientName ?? null,
      scopes: input.scopes,
      audience: input.audience,
      grantId,
      domainId: input.domainId ?? null,
      expiresAt: new Date(now + ACCESS_TOKEN_TTL_MS),
    },
    {
      tokenHash: hash(refreshToken),
      kind: 'refresh',
      userId: input.userId,
      clientId: input.clientId,
      clientName: input.clientName ?? null,
      scopes: input.scopes,
      audience: input.audience,
      grantId,
      domainId: input.domainId ?? null,
      expiresAt: new Date(now + (input.refreshTtlMs ?? REFRESH_TOKEN_TTL_MS)),
    },
  ]);

  return {
    accessToken,
    refreshToken,
    expiresIn: ACCESS_TOKEN_EXPIRES_IN_SECONDS,
    scopes: input.scopes,
  };
}

export type TokenCheck =
  | { ok: true; token: OAuthTokenRow; scopes: string[] }
  | { ok: false; reason: 'unknown' | 'expired' | 'revoked' | 'wrong_audience' };

/**
 * Is this bearer token one of ours, still live, and meant for this server?
 *
 * `expectedAudience` is the MCP server's canonical URI. A token carrying a
 * different audience is refused even though it is otherwise perfectly valid.
 */
export async function validateAccessToken(
  presented: string,
  expectedAudience: string,
): Promise<TokenCheck> {
  const [row] = await db
    .select()
    .from(oauthTokens)
    .where(and(eq(oauthTokens.tokenHash, hash(presented)), eq(oauthTokens.kind, 'access')))
    .limit(1);

  if (!row) return { ok: false, reason: 'unknown' };
  if (row.revokedAt) return { ok: false, reason: 'revoked' };
  if (row.expiresAt.getTime() <= Date.now()) return { ok: false, reason: 'expired' };

  // A null audience predates resource binding and is not trusted here.
  if (!row.audience || row.audience !== expectedAudience) {
    return { ok: false, reason: 'wrong_audience' };
  }
  if (await isGrantRevoked(row.grantId)) return { ok: false, reason: 'revoked' };

  return { ok: true, token: row, scopes: (row.scopes as string[]) ?? [] };
}

/** Best-effort: knowing when a connection was last used is worth one write. */
export async function touchToken(id: string, domainId?: string | null): Promise<void> {
  try {
    await db.update(oauthTokens).set({ lastUsedAt: new Date() }).where(eq(oauthTokens.id, id));
    if (domainId) {
      await db.update(domains).set({ lastSeenAt: new Date() }).where(eq(domains.id, domainId));
    }
  } catch {
    // Never fail a request because a timestamp did not update.
  }
}

export type RefreshResult =
  { ok: true; row: OAuthTokenRow } | { ok: false; reason: 'unknown' | 'expired' | 'revoked' };

/**
 * Consume a refresh token.
 *
 * Revoking it in the same statement that claims it is what makes it single
 * use: two concurrent calls cannot both come back with a row.
 */
export async function consumeRefreshToken(presented: string): Promise<RefreshResult> {
  const tokenHash = hash(presented);
  const [row] = await db
    .select()
    .from(oauthTokens)
    .where(and(eq(oauthTokens.tokenHash, tokenHash), eq(oauthTokens.kind, 'refresh')))
    .limit(1);

  if (!row) return { ok: false, reason: 'unknown' };

  if (row.revokedAt) {
    // Already used. Either a buggy client or a stolen token, and we cannot
    // tell which from here, so the whole grant goes.
    await revokeGrant(row.grantId);
    return { ok: false, reason: 'revoked' };
  }
  if (row.expiresAt.getTime() <= Date.now()) return { ok: false, reason: 'expired' };
  if (await isGrantRevoked(row.grantId)) return { ok: false, reason: 'revoked' };

  const revoked = await db
    .update(oauthTokens)
    .set({ revokedAt: new Date() })
    .where(and(eq(oauthTokens.id, row.id), sql`${oauthTokens.revokedAt} IS NULL`))
    .returning({ id: oauthTokens.id });

  // Somebody else consumed it between the read and the write.
  if (revoked.length === 0) {
    await revokeGrant(row.grantId);
    return { ok: false, reason: 'revoked' };
  }

  return { ok: true, row };
}

/**
 * Record grants as revoked, before their token rows are marked. A refresh in
 * flight can insert a new pair after the rows are marked, and the checks
 * above still refuse it. Resolves how many grants were not revoked before.
 */
async function markGrantsRevoked(grantIds: string[]): Promise<number> {
  if (grantIds.length === 0) return 0;
  const added = await db
    .insert(oauthRevokedGrants)
    .values(grantIds.map((grantId) => ({ grantId })))
    .onConflictDoNothing()
    .returning({ grantId: oauthRevokedGrants.grantId });
  return added.length;
}

async function isGrantRevoked(grantId: string): Promise<boolean> {
  const [hit] = await db
    .select({ grantId: oauthRevokedGrants.grantId })
    .from(oauthRevokedGrants)
    .where(eq(oauthRevokedGrants.grantId, grantId))
    .limit(1);
  return !!hit;
}

/** Kill every token issued from one authorization. */
export async function revokeGrant(grantId: string): Promise<void> {
  await markGrantsRevoked([grantId]);
  await db
    .update(oauthTokens)
    .set({ revokedAt: new Date() })
    .where(and(eq(oauthTokens.grantId, grantId), sql`${oauthTokens.revokedAt} IS NULL`));
}

/**
 * End the grant a presented token belongs to (RFC 7009). Either kind of token
 * works, since revoking one ends the whole grant. A token issued to a
 * different client, or one that does not exist, is ignored without a signal.
 */
export async function revokeByToken(presented: string, clientId: string): Promise<void> {
  const [row] = await db
    .select({ grantId: oauthTokens.grantId, clientId: oauthTokens.clientId })
    .from(oauthTokens)
    .where(eq(oauthTokens.tokenHash, hash(presented)))
    .limit(1);
  if (!row || row.clientId !== clientId) return;
  await revokeGrant(row.grantId);
}

export interface StoredCode {
  code: string;
  expiresAt: Date;
}

export async function storeAuthorizationCode(input: {
  userId: string;
  clientId: string;
  clientName?: string | null;
  redirectUri: string;
  codeChallenge: string;
  resource: string | null;
  scopes: string[];
  domainId?: string | null;
}): Promise<StoredCode> {
  const code = newSecret();
  const expiresAt = new Date(Date.now() + AUTHORIZATION_CODE_TTL_MS);

  await db.insert(oauthAuthorizationCodes).values({
    codeHash: hash(code),
    userId: input.userId,
    clientId: input.clientId,
    clientName: input.clientName ?? null,
    redirectUri: input.redirectUri,
    codeChallenge: input.codeChallenge,
    resource: input.resource,
    scopes: input.scopes,
    domainId: input.domainId ?? null,
    expiresAt,
  });

  return { code, expiresAt };
}

export type CodeCheck =
  | { ok: true; row: OAuthAuthorizationCodeRow }
  | { ok: false; reason: 'unknown' | 'expired' | 'already_used' };

/**
 * Claim an authorization code, exactly once.
 *
 * The update is the claim, so two simultaneous exchanges cannot both succeed.
 */
export async function consumeAuthorizationCode(code: string): Promise<CodeCheck> {
  const [row] = await db
    .select()
    .from(oauthAuthorizationCodes)
    .where(eq(oauthAuthorizationCodes.codeHash, hash(code)))
    .limit(1);

  if (!row) return { ok: false, reason: 'unknown' };
  if (row.usedAt) return { ok: false, reason: 'already_used' };
  if (row.expiresAt.getTime() <= Date.now()) return { ok: false, reason: 'expired' };

  const claimed = await db
    .update(oauthAuthorizationCodes)
    .set({ usedAt: new Date() })
    .where(
      and(eq(oauthAuthorizationCodes.id, row.id), sql`${oauthAuthorizationCodes.usedAt} IS NULL`),
    )
    .returning({ id: oauthAuthorizationCodes.id });

  if (claimed.length === 0) return { ok: false, reason: 'already_used' };
  return { ok: true, row };
}

export interface Connection {
  grantId: string;
  clientId: string;
  clientName: string | null;
  scopes: string[];
  connectedAt: string;
  lastUsedAt: string | null;
  expiresAt: string;
}

/**
 * The applications this account has connected, one row per authorization.
 *
 * A grant is two token rows (access and refresh), and rotation adds more over
 * time, so they are folded back into the thing a person actually agreed to.
 * Revoked and expired grants are left out: this is a list to act on, not an
 * audit log.
 */
export async function listConnections(userId: string): Promise<Connection[]> {
  const rows = await db
    .select()
    .from(oauthTokens)
    .where(and(eq(oauthTokens.userId, userId), sql`${oauthTokens.revokedAt} IS NULL`));

  const grantIds = [...new Set(rows.map((row) => row.grantId))];
  const revoked = new Set(
    grantIds.length === 0
      ? []
      : (
          await db
            .select({ grantId: oauthRevokedGrants.grantId })
            .from(oauthRevokedGrants)
            .where(inArray(oauthRevokedGrants.grantId, grantIds))
        ).map((row) => row.grantId),
  );
  const now = Date.now();
  const byGrant = new Map<string, Connection>();

  for (const row of rows) {
    if (row.expiresAt.getTime() <= now || revoked.has(row.grantId)) continue;

    const existing = byGrant.get(row.grantId);
    const connectedAt = row.createdAt.toISOString();
    const lastUsedAt = row.lastUsedAt?.toISOString() ?? null;

    if (!existing) {
      byGrant.set(row.grantId, {
        grantId: row.grantId,
        clientId: row.clientId,
        clientName: row.clientName ?? null,
        scopes: (row.scopes as string[]) ?? [],
        connectedAt,
        lastUsedAt,
        expiresAt: row.expiresAt.toISOString(),
      });
      continue;
    }

    // The grant started when its earliest surviving token did, and was last
    // used whenever its most recently used token was.
    if (connectedAt < existing.connectedAt) existing.connectedAt = connectedAt;
    if (lastUsedAt && (!existing.lastUsedAt || lastUsedAt > existing.lastUsedAt)) {
      existing.lastUsedAt = lastUsedAt;
    }
    if (row.expiresAt.toISOString() > existing.expiresAt) {
      existing.expiresAt = row.expiresAt.toISOString();
    }
  }

  return Array.from(byGrant.values()).sort((a, b) => b.connectedAt.localeCompare(a.connectedAt));
}

/**
 * Disconnect an application.
 *
 * Scoped to the owner, so knowing a grant id is not enough to revoke somebody
 * else's connection. Returns false when there was nothing of theirs to revoke.
 */
export async function revokeConnection(userId: string, grantId: string): Promise<boolean> {
  const [own] = await db
    .select({ id: oauthTokens.id })
    .from(oauthTokens)
    .where(and(eq(oauthTokens.userId, userId), eq(oauthTokens.grantId, grantId)))
    .limit(1);
  if (!own) return false;
  const marked = await markGrantsRevoked([grantId]);
  const revoked = await db
    .update(oauthTokens)
    .set({ revokedAt: new Date() })
    .where(
      and(
        eq(oauthTokens.userId, userId),
        eq(oauthTokens.grantId, grantId),
        sql`${oauthTokens.revokedAt} IS NULL`,
      ),
    )
    .returning({ id: oauthTokens.id });

  return marked > 0 || revoked.length > 0;
}

/**
 * End every OAuth (MCP) token of a user. Used when Google proves the email
 * owner of an account someone else may have made (googleSignIn.ts).
 */
export async function revokeAllOAuthTokensForUser(userId: string): Promise<void> {
  // Every grant of the user, also one in mid-rotation: its claimed refresh row is there.
  const grants = await db
    .selectDistinct({ grantId: oauthTokens.grantId })
    .from(oauthTokens)
    .where(eq(oauthTokens.userId, userId));
  await markGrantsRevoked(grants.map((g) => g.grantId));
  await db
    .update(oauthTokens)
    .set({ revokedAt: new Date() })
    .where(and(eq(oauthTokens.userId, userId), sql`${oauthTokens.revokedAt} IS NULL`));
}

/** Housekeeping: expired rows are of no use to anyone. */
export async function purgeExpiredOAuthRows(now: Date = new Date()): Promise<void> {
  await db.delete(oauthAuthorizationCodes).where(lt(oauthAuthorizationCodes.expiresAt, now));
  await db.delete(oauthTokens).where(lt(oauthTokens.expiresAt, now));
  await db
    .delete(oauthRevokedGrants)
    .where(
      notExists(
        db
          .select({ id: oauthTokens.id })
          .from(oauthTokens)
          .where(eq(oauthTokens.grantId, oauthRevokedGrants.grantId)),
      ),
    );
}
