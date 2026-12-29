import { randomBytes, createHash, timingSafeEqual } from 'crypto';
import { db } from '../db';
import type { DbExecutor } from '../dbExecutor';
import { apiKeys, apiUsageLog } from '@shared/schemas/api';
import { eq, and, isNull, sql } from 'drizzle-orm';
import { DEFAULT_SCOPE_IDS } from '@shared/apiScopes';

const KEY_PREFIX = 'gr_live_';
const MAX_ACTIVE_KEYS = 5;
// Deliberately narrower than the full scope list: 'domain:read' exposes
// site-wide data and must be an explicit opt-in at key creation.
const DEFAULT_SCOPES = DEFAULT_SCOPE_IDS;

// ---------------------------------------------------------------------------
// In-process API key validation cache (avoids a DB hit on every request)
// ---------------------------------------------------------------------------
interface CachedKeyEntry {
  keyRecord: ValidatedApiKey;
  cachedAt: number;
}

const API_KEY_CACHE_TTL_MS = 30_000; // 30 seconds — tighter window for revoked key propagation
const apiKeyCache = new Map<string, CachedKeyEntry>();
// Reverse map so we can invalidate by key row ID (used by revoke/delete/rotate)
const keyIdToHash = new Map<string, string>();

/** Invalidate a cached API key by its SHA-256 hash. */
export function invalidateApiKeyCache(hashedKey: string): void {
  const entry = apiKeyCache.get(hashedKey);
  if (entry) {
    keyIdToHash.delete(entry.keyRecord.id);
  }
  apiKeyCache.delete(hashedKey);
}

/** Invalidate a cached API key by its database row ID. */
export function invalidateApiKeyCacheById(keyId: string): void {
  const hash = keyIdToHash.get(keyId);
  if (hash) {
    apiKeyCache.delete(hash);
    keyIdToHash.delete(keyId);
  }
}

// Periodically prune expired entries so the Map doesn't grow unbounded
const apiKeyCacheCleanupInterval = setInterval(() => {
  const now = Date.now();
  apiKeyCache.forEach((entry, hash) => {
    if (now - entry.cachedAt > API_KEY_CACHE_TTL_MS) {
      keyIdToHash.delete(entry.keyRecord.id);
      apiKeyCache.delete(hash);
    }
  });
}, 60_000);
apiKeyCacheCleanupInterval.unref();

function hashKey(key: string): string {
  return createHash('sha256').update(key).digest('hex');
}

function generateRandomKey(): string {
  // 32 alphanumeric characters, rejection sampling to avoid modulo bias
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const limit = 256 - (256 % chars.length); // 252 for 62 chars — reject bytes >= limit
  let result = '';
  while (result.length < 32) {
    const bytes = randomBytes(32);
    for (let i = 0; i < bytes.length && result.length < 32; i++) {
      if (bytes[i] < limit) {
        result += chars[bytes[i] % chars.length];
      }
    }
  }
  return result;
}

export interface GenerateApiKeyResult {
  id: string;
  plaintextKey: string; // Only returned once at creation
  keyPrefix: string;
  name: string;
  scopes: string[];
  createdAt: Date;
}

export interface ValidatedApiKey {
  id: string;
  userId: string;
  scopes: string[];
  name: string;
  /** Set for a one-site key: the key may only touch this domain. */
  domainId: string | null;
  /**
   * 'oauth' when this is an OAuth access token presented as a key. Its `id` is
   * the token's id, not a row in api_keys, so it must never be written to a
   * column that references api_keys.
   */
  kind?: 'api_key' | 'oauth';
}

/** The api_keys row id behind a credential, or undefined for an OAuth token. */
export function storedApiKeyId(
  key?: Pick<ValidatedApiKey, 'id' | 'kind'> | null,
): string | undefined {
  return key && key.kind !== 'oauth' ? key.id : undefined;
}

/**
 * Generate a new API key for a user.
 * Returns the plaintext key ONCE — it is never stored.
 * Pass a transaction as `executor` to create the key inside it.
 */
export async function generateApiKey(
  userId: string,
  name: string,
  scopes?: string[],
  domainId?: string | null,
  executor: DbExecutor = db,
): Promise<GenerateApiKeyResult> {
  // Enforce max active keys per user
  const activeKeys = await executor
    .select({ count: sql<number>`count(*)::int` })
    .from(apiKeys)
    .where(and(eq(apiKeys.userId, userId), isNull(apiKeys.revokedAt)));

  const activeCount = activeKeys[0]?.count ?? 0;
  if (activeCount >= MAX_ACTIVE_KEYS) {
    throw new Error(
      `Maximum of ${MAX_ACTIVE_KEYS} active API keys allowed. Revoke an existing key first.`,
    );
  }

  const randomPart = generateRandomKey();
  const plaintextKey = `${KEY_PREFIX}${randomPart}`;
  const keyHash = hashKey(plaintextKey);
  // Prefix for display: "gr_live_" + first 4 chars of the random part
  const keyPrefix = `${KEY_PREFIX}${randomPart.slice(0, 4)}`;
  const effectiveScopes = scopes && scopes.length > 0 ? scopes : DEFAULT_SCOPES;

  const [inserted] = await executor
    .insert(apiKeys)
    .values({
      userId,
      keyHash,
      keyPrefix,
      name,
      scopes: effectiveScopes,
      domainId: domainId ?? null,
    })
    .returning();

  return {
    id: inserted.id,
    plaintextKey,
    keyPrefix: inserted.keyPrefix,
    name: inserted.name,
    scopes: inserted.scopes,
    createdAt: inserted.createdAt,
  };
}

/** Fire-and-forget lastUsedAt and lastIp update. */
function touchKey(id: string, ip?: string): void {
  db.update(apiKeys)
    .set({
      lastUsedAt: new Date(),
      // 'unknown' is the hosted MCP server's loopback call; keep the real IP /mcp wrote.
      ...(ip && ip !== 'unknown' ? { lastIp: ip } : {}),
    })
    .where(eq(apiKeys.id, id))
    .catch((err) => console.error('Failed to update API key last used:', err));
}

/**
 * Validate an API key. Returns key info if valid, null otherwise.
 * Uses constant-time comparison for the hash lookup result.
 */
export async function validateApiKey(key: string, ip?: string): Promise<ValidatedApiKey | null> {
  if (!key.startsWith('gr_live_')) {
    return null;
  }

  const keyHash = hashKey(key);

  // --- Cache check ---
  const cached = apiKeyCache.get(keyHash);
  if (cached && Date.now() - cached.cachedAt < API_KEY_CACHE_TTL_MS) {
    touchKey(cached.keyRecord.id, ip);
    return cached.keyRecord;
  }

  // --- Cache miss — hit DB ---
  const results = await db.select().from(apiKeys).where(eq(apiKeys.keyHash, keyHash)).limit(1);

  if (results.length === 0) {
    return null;
  }

  const apiKey = results[0];

  // Constant-time comparison of the hash we computed vs stored hash
  const computedBuf = Buffer.from(keyHash, 'hex');
  const storedBuf = Buffer.from(apiKey.keyHash, 'hex');
  if (computedBuf.length !== storedBuf.length || !timingSafeEqual(computedBuf, storedBuf)) {
    return null;
  }

  // Check revoked
  if (apiKey.revokedAt) {
    return null;
  }

  // Check expired
  if (apiKey.expiresAt && new Date() > apiKey.expiresAt) {
    return null;
  }

  touchKey(apiKey.id, ip);

  const validated: ValidatedApiKey = {
    id: apiKey.id,
    userId: apiKey.userId,
    scopes: apiKey.scopes,
    name: apiKey.name,
    domainId: apiKey.domainId ?? null,
  };

  // --- Store in cache ---
  apiKeyCache.set(keyHash, { keyRecord: validated, cachedAt: Date.now() });
  keyIdToHash.set(validated.id, keyHash);

  return validated;
}

/**
 * Revoke an API key (soft delete via revokedAt).
 */
export async function revokeApiKey(keyId: string, userId: string): Promise<boolean> {
  const result = await db
    .update(apiKeys)
    .set({ revokedAt: new Date() })
    .where(and(eq(apiKeys.id, keyId), eq(apiKeys.userId, userId)))
    .returning({ id: apiKeys.id });

  if (result.length > 0) {
    invalidateApiKeyCacheById(keyId);
  }

  return result.length > 0;
}

/**
 * Revoke every live API key of a user. Used when Google proves the email
 * owner of an account someone else may have made (googleSignIn.ts).
 */
export async function revokeAllApiKeysForUser(userId: string): Promise<number> {
  const result = await db
    .update(apiKeys)
    .set({ revokedAt: new Date() })
    .where(and(eq(apiKeys.userId, userId), isNull(apiKeys.revokedAt)))
    .returning({ id: apiKeys.id });

  for (const { id } of result) invalidateApiKeyCacheById(id);
  return result.length;
}

/**
 * List all API keys for a user (never exposes the hash).
 */
export async function listApiKeys(userId: string) {
  const keys = await db
    .select({
      id: apiKeys.id,
      keyPrefix: apiKeys.keyPrefix,
      name: apiKeys.name,
      scopes: apiKeys.scopes,
      domainId: apiKeys.domainId,
      lastUsedAt: apiKeys.lastUsedAt,
      lastIp: apiKeys.lastIp,
      expiresAt: apiKeys.expiresAt,
      revokedAt: apiKeys.revokedAt,
      createdAt: apiKeys.createdAt,
    })
    .from(apiKeys)
    .where(eq(apiKeys.userId, userId))
    .orderBy(apiKeys.createdAt);

  return keys;
}

/**
 * Hard delete an API key.
 */
export async function deleteApiKey(keyId: string, userId: string): Promise<boolean> {
  const result = await db
    .delete(apiKeys)
    .where(and(eq(apiKeys.id, keyId), eq(apiKeys.userId, userId)))
    .returning({ id: apiKeys.id });

  if (result.length > 0) {
    invalidateApiKeyCacheById(keyId);
  }

  return result.length > 0;
}

/**
 * Rotate an API key: create a new key with the same scopes, and set the old key to expire in 24 hours.
 */
export async function rotateApiKey(
  keyId: string,
  userId: string,
): Promise<{ newKey: GenerateApiKeyResult; oldKeyExpiresAt: Date }> {
  // Fetch the old key
  const [oldKey] = await db
    .select()
    .from(apiKeys)
    .where(and(eq(apiKeys.id, keyId), eq(apiKeys.userId, userId), isNull(apiKeys.revokedAt)));

  if (!oldKey) {
    throw new Error('API key not found or already revoked');
  }

  // Check if old key is already expiring (already being rotated)
  if (oldKey.expiresAt && new Date(oldKey.expiresAt) > new Date()) {
    throw new Error('This key is already being rotated. Wait for the grace period to end.');
  }

  // Create the new key with the same scopes and name + suffix
  const newName = oldKey.name.replace(/ \(rotated\)$/, '') + ' (rotated)';
  const newKey = await generateApiKey(userId, newName, oldKey.scopes, oldKey.domainId);

  // Set the old key to expire in 24 hours
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
  await db.update(apiKeys).set({ expiresAt }).where(eq(apiKeys.id, keyId));

  // Invalidate cached old key so next request picks up the new expiresAt
  invalidateApiKeyCacheById(keyId);

  return { newKey, oldKeyExpiresAt: expiresAt };
}

/**
 * Write the final status onto a row `reserveApiCredit` inserted. A non-2xx
 * status takes the credit back, because only 2xx rows count.
 */
export async function finishApiUsage(id: number, statusCode: number, responseTimeMs: number) {
  await db
    .update(apiUsageLog)
    .set({ statusCode, responseTimeMs })
    // Still the reserved 202: a scan that failed first was refunded, keep that.
    .where(and(eq(apiUsageLog.id, id), eq(apiUsageLog.statusCode, 202)))
    .catch((err) => {
      console.error('Failed to finish API usage row:', err);
    });
}

/** `site`: the website refused, did not answer or sent no page. `internal`: everything else. */
export type ScanFailureCause = 'site' | 'internal';

/**
 * Give back the credit of an API scan that failed after it answered 202, so a
 * failed scan is free in async mode as it is in sync mode (which answers 500).
 * The status says who failed: a website that refuses us is not an outage.
 */
export async function refundApiCredit(id: number, cause: ScanFailureCause) {
  await db
    .update(apiUsageLog)
    .set({ statusCode: cause === 'site' ? 422 : 500 })
    .where(and(eq(apiUsageLog.id, id), eq(apiUsageLog.statusCode, 202)));
}

/**
 * Log an API usage entry.
 */
export async function logApiUsage(entry: {
  /** Null for an OAuth token. */
  apiKeyId: string | null;
  userId: string;
  endpoint: string;
  method: string;
  statusCode: number;
  responseTimeMs: number;
  ip?: string;
  userAgent?: string;
}) {
  await db
    .insert(apiUsageLog)
    .values(entry)
    .catch((err) => {
      console.error('Failed to log API usage:', err);
    });
}
