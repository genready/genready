/**
 * The access and refresh tokens of a Cloudflare connection. Cloudflare changes the refresh
 * token on every use, so a refresh runs under the lock of the connection row, and the new
 * token is stored before anyone uses the access token.
 */
import { and, eq } from 'drizzle-orm';
import { db } from '../../db';
import { decryptSecret, encryptSecret } from '../../lib/crypto';
import { createLogger } from '../../utils/logger';
import { cloudflareConnections } from '@shared/schemas/aiBots';
import {
  CloudflareApiError,
  CloudflareGrantRevokedError,
  CloudflareTokenEndpointError,
  refreshTokens,
} from './cloudflareClient';

// Log lines hold ids and error labels only, never a token or an error text.
const log = createLogger('aiBotConnections');

export const TOKEN_KEY = 'CLOUDFLARE_TOKEN_KEY';
/** An access token is not used in its last minute. */
const EXPIRY_MARGIN_MS = 60_000;

/** The connection does not exist or belongs to another user. */
export class CloudflareConnectionNotFoundError extends Error {
  constructor() {
    super('Cloudflare connection not found');
    this.name = 'CloudflareConnectionNotFoundError';
  }
}

/** Error class and status or code, safe for a log line. An error text can hold request data. */
export function errorLabel(err: unknown): string {
  if (err instanceof CloudflareApiError || err instanceof CloudflareTokenEndpointError) {
    return `${err.name} ${err.status}`;
  }
  const { name, cause } = err as { name?: string; cause?: { code?: unknown } };
  return typeof cause?.code === 'string' ? `${name} ${cause.code}` : String(name);
}

/** Runs a write that has a token as parameter. The error text of Drizzle holds the parameters. */
export async function storing<T>(write: () => PromiseLike<T>): Promise<T> {
  try {
    return await write();
  } catch (err) {
    log.warn({ err: errorLabel(err) }, 'storing a Cloudflare connection failed');
    throw new Error('Cloudflare connection could not be stored');
  }
}

interface KnownToken {
  accessToken: string;
  expiresAt: number;
  /**
   * The refresh token that came with it, encrypted. Each encryption gives a new text, so an
   * equal text in the row proves that the row did not change since: no reconnect, no refresh
   * in another process.
   */
  refreshTokenEnc: string;
  /**
   * The stored text at the time of the refresh. While the row still has it, the commit of the
   * new refresh token failed. The old one is used up, so this is the only copy.
   */
  replaces: string;
}

/** By connection id. A token here is used only while the row is active and has its text. */
const knownTokens = new Map<string, KnownToken>();

function freshAccessToken(connectionId: string, refreshTokenEnc: string): string | null {
  const known = knownTokens.get(connectionId);
  if (!known || known.refreshTokenEnc !== refreshTokenEnc) return null;
  return Date.now() < known.expiresAt - EXPIRY_MARGIN_MS ? known.accessToken : null;
}

/** The newest refresh token (encrypted): the stored one, or the one whose commit failed. */
export function newestTokenEnc(connectionId: string, storedEnc: string): string {
  const known = knownTokens.get(connectionId);
  return known?.replaces === storedEnc ? known.refreshTokenEnc : storedEnc;
}

/** Drops what the memory holds of a connection that is gone or approved again. */
export function forgetToken(connectionId: string): void {
  knownTokens.delete(connectionId);
}

/** What a refresh did, also when its transaction failed. */
interface RefreshAttempt {
  storedEnc: string | null;
  refreshed: boolean;
}

/**
 * An access token, read or refreshed under the row lock. The new refresh token is committed
 * when this returns. It goes to the memory before the write, so a failed commit cannot lose it.
 */
async function refreshUnderLock(connectionId: string, attempt: RefreshAttempt): Promise<string> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({
        status: cloudflareConnections.status,
        refreshTokenEnc: cloudflareConnections.refreshTokenEnc,
      })
      .from(cloudflareConnections)
      .where(eq(cloudflareConnections.id, connectionId))
      .for('update');
    if (!row) throw new CloudflareConnectionNotFoundError();
    if (row.status !== 'active') throw new CloudflareGrantRevokedError();
    attempt.storedEnc = row.refreshTokenEnc;

    let newestEnc = newestTokenEnc(connectionId, row.refreshTokenEnc);
    let accessToken = freshAccessToken(connectionId, newestEnc);
    if (accessToken === null) {
      const tokens = await refreshTokens(decryptSecret(newestEnc, TOKEN_KEY));
      if (tokens.refreshToken) newestEnc = encryptSecret(tokens.refreshToken, TOKEN_KEY);
      accessToken = tokens.accessToken;
      knownTokens.set(connectionId, {
        accessToken,
        expiresAt: Date.now() + tokens.expiresInS * 1000,
        refreshTokenEnc: newestEnc,
        replaces: row.refreshTokenEnc,
      });
      attempt.refreshed = true;
    }
    if (newestEnc !== row.refreshTokenEnc) {
      await storing(() =>
        tx
          .update(cloudflareConnections)
          .set({ refreshTokenEnc: newestEnc, updatedAt: new Date() })
          .where(eq(cloudflareConnections.id, connectionId)),
      );
    }
    return accessToken;
  });
}

/** Marks the connection revoked, but only while it still has the token that Cloudflare refused. */
async function markRevoked(connectionId: string, refusedEnc: string): Promise<void> {
  await storing(() =>
    db
      .update(cloudflareConnections)
      .set({
        status: 'revoked',
        lastError: 'Cloudflare access was revoked or expired.',
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(cloudflareConnections.id, connectionId),
          eq(cloudflareConnections.refreshTokenEnc, refusedEnc),
        ),
      ),
  );
}

async function currentAccessToken(connectionId: string): Promise<string> {
  const [row] = await db
    .select({
      status: cloudflareConnections.status,
      refreshTokenEnc: cloudflareConnections.refreshTokenEnc,
    })
    .from(cloudflareConnections)
    .where(eq(cloudflareConnections.id, connectionId))
    .limit(1);
  if (!row) throw new CloudflareConnectionNotFoundError();
  if (row.status !== 'active') throw new CloudflareGrantRevokedError();
  return freshAccessToken(connectionId, row.refreshTokenEnc) ?? refreshOnce(connectionId);
}

/** The refreshes that run now, by connection id. */
const refreshing = new Map<string, Promise<string>>();

/**
 * One refresh of a connection at a time in this process. The other callers wait for its result
 * without a database connection. The row lock is for other processes and for a reconnect or a
 * disconnect.
 */
function refreshOnce(connectionId: string): Promise<string> {
  const current = refreshing.get(connectionId);
  if (current) return current;
  const work = refreshAndStore(connectionId).finally(() => refreshing.delete(connectionId));
  refreshing.set(connectionId, work);
  return work;
}

/** A refresh that marks a refused grant and stores the new token again when a commit fails. */
async function refreshAndStore(connectionId: string): Promise<string> {
  const attempt: RefreshAttempt = { storedEnc: null, refreshed: false };
  try {
    return await refreshUnderLock(connectionId, attempt);
  } catch (err) {
    if (err instanceof CloudflareGrantRevokedError && attempt.storedEnc) {
      // A failure is logged there. The caller needs to know about the grant, not about the mark.
      await markRevoked(connectionId, attempt.storedEnc).catch(() => undefined);
    }
    if (!attempt.refreshed) throw err;
    log.warn({ connectionId, err: errorLabel(err) }, 'new Cloudflare token not stored, retrying');
  }
  // The new token is in the memory: this stores it, with no second refresh.
  return refreshUnderLock(connectionId, { storedEnc: null, refreshed: false });
}

/**
 * True when the access token itself may be refused: it expired, or the refresh of another flow
 * ended it (Cloudflare then answers 403, code 9109). The client drops the error text, so a 403
 * for a missing right looks the same. A wrong guess costs one refresh.
 */
function mayBeRefusedToken(err: unknown): boolean {
  return err instanceof CloudflareApiError && (err.status === 401 || err.status === 403);
}

/**
 * Runs `fn` with an access token of the connection, outside any transaction. When Cloudflare
 * refuses the token (401 or 403), `fn` runs ONE more time with a newer one, so `fn` must be
 * safe to run twice. A second refusal goes to the caller.
 *
 * A refused refresh marks the connection revoked and throws CloudflareGrantRevokedError, as
 * does a connection that is revoked already. Another failure of the token endpoint throws
 * CloudflareTokenEndpointError and changes nothing.
 */
export async function withCloudflareToken<T>(
  connectionId: string,
  fn: (accessToken: string) => Promise<T>,
): Promise<T> {
  const accessToken = await currentAccessToken(connectionId);
  try {
    return await fn(accessToken);
  } catch (err) {
    if (!mayBeRefusedToken(err)) throw err;
  }
  // Another call can have a newer token by now: that one stays, and the second run uses it.
  if (knownTokens.get(connectionId)?.accessToken === accessToken) knownTokens.delete(connectionId);
  return fn(await currentAccessToken(connectionId));
}
