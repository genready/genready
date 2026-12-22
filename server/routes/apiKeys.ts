import { Router, type Response } from 'express';
import { authenticateToken, type AuthenticatedRequest } from '../auth';
import {
  generateApiKey,
  listApiKeys,
  revokeApiKey,
  deleteApiKey,
  rotateApiKey,
} from '../services/apiKeyService';
import { getDomain } from '../services/domainService';
import { WORDPRESS_SCOPES } from '../services/oauth/wordpressClient';
import { createApiKeyRequestSchema, apiUsageLog } from '@shared/schemas/api';
import { analysisReports } from '@shared/schemas/reports';
import { z } from 'zod';
import { db } from '../db';
import { sql, and, eq, gte, lt } from 'drizzle-orm';

const router = Router();

// All routes require session auth (cookie-based login)

/**
 * POST /api/keys — Create a new API key
 * Body: { name: string, scopes?: string[], domainId?: string }
 * With `domainId` the key can only touch that site and gets the WordPress
 * scopes whatever `scopes` says.
 * Returns the plaintext key ONCE.
 */
router.post('/', authenticateToken as any, async (req: any, res: Response) => {
  try {
    const authReq = req as AuthenticatedRequest;
    if (!authReq.user) {
      return res.status(401).json({ message: 'Authentication required' });
    }

    const body = createApiKeyRequestSchema.parse(req.body);

    let scopes = body.scopes;
    if (body.domainId) {
      const site = await getDomain(body.domainId);
      // Another user's site answers like a missing one.
      if (!site || site.userId !== authReq.account!.ownerId || site.archivedAt) {
        return res.status(404).json({ message: 'Site not found' });
      }
      scopes = [...WORDPRESS_SCOPES];
    }

    const result = await generateApiKey(authReq.account!.actorId, body.name, scopes, body.domainId);

    res.status(201).json({
      id: result.id,
      key: result.plaintextKey, // Only time the full key is returned
      keyPrefix: result.keyPrefix,
      name: result.name,
      scopes: result.scopes,
      domainId: body.domainId ?? null,
      createdAt: result.createdAt,
    });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ message: err.errors[0]?.message || 'Validation failed' });
    }
    if (err instanceof Error && err.message.includes('Maximum of')) {
      return res.status(400).json({ message: err.message });
    }
    console.error('Create API key error:', err);
    res.status(500).json({ message: 'Failed to create API key' });
  }
});

/**
 * GET /api/keys — List user's API keys (no hashes exposed)
 */
router.get('/', authenticateToken as any, async (req: any, res: Response) => {
  try {
    const authReq = req as AuthenticatedRequest;
    if (!authReq.user) {
      return res.status(401).json({ message: 'Authentication required' });
    }

    const keys = await listApiKeys(authReq.account!.actorId);
    res.json({ keys });
  } catch (err) {
    console.error('List API keys error:', err);
    res.status(500).json({ message: 'Failed to list API keys' });
  }
});

/**
 * DELETE /api/keys/:id — Revoke an API key (soft delete via revokedAt)
 */
router.delete('/:id', authenticateToken as any, async (req: any, res: Response) => {
  try {
    const authReq = req as AuthenticatedRequest;
    if (!authReq.user) {
      return res.status(401).json({ message: 'Authentication required' });
    }

    const keyId = req.params.id;
    if (!keyId) {
      return res.status(400).json({ message: 'Key ID required' });
    }

    const revoked = await revokeApiKey(keyId, authReq.account!.actorId);
    if (!revoked) {
      return res.status(404).json({ message: 'API key not found' });
    }

    res.json({ message: 'API key revoked successfully' });
  } catch (err) {
    console.error('Revoke API key error:', err);
    res.status(500).json({ message: 'Failed to revoke API key' });
  }
});

/**
 * POST /api/keys/:id/rotate — Rotate an API key
 * Creates a new key with the same scopes; old key gets a 24h grace period.
 */
router.post('/:id/rotate', authenticateToken as any, async (req: any, res: Response) => {
  try {
    const authReq = req as AuthenticatedRequest;
    if (!authReq.user) {
      return res.status(401).json({ message: 'Authentication required' });
    }

    const keyId = req.params.id;
    if (!keyId) {
      return res.status(400).json({ message: 'Key ID required' });
    }

    const result = await rotateApiKey(keyId, authReq.account!.actorId);

    res.status(201).json({
      newKey: {
        id: result.newKey.id,
        key: result.newKey.plaintextKey,
        keyPrefix: result.newKey.keyPrefix,
        name: result.newKey.name,
        scopes: result.newKey.scopes,
        createdAt: result.newKey.createdAt,
      },
      oldKeyExpiresAt: result.oldKeyExpiresAt.toISOString(),
      message: 'Old key will stop working in 24 hours. Update your integrations.',
    });
  } catch (err) {
    if (err instanceof Error) {
      if (err.message.includes('not found') || err.message.includes('already')) {
        return res.status(400).json({ message: err.message });
      }
      if (err.message.includes('Maximum of')) {
        return res.status(400).json({ message: err.message });
      }
    }
    console.error('Rotate API key error:', err);
    res.status(500).json({ message: 'Failed to rotate API key' });
  }
});

/**
 * GET /api/keys/usage/daily — Daily usage stats for the current month (session auth)
 */
router.get('/usage/daily', authenticateToken as any, async (req: any, res: Response) => {
  try {
    const authReq = req as AuthenticatedRequest;
    if (!authReq.user) {
      return res.status(401).json({ message: 'Authentication required' });
    }

    const now = new Date();
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const monthEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
    const userId = authReq.account!.ownerId;

    // Daily API calls from api_usage_log
    const apiCallsResult = await db
      .select({
        date: sql<string>`date(${apiUsageLog.createdAt} AT TIME ZONE 'UTC')`,
        count: sql<number>`count(*)::int`,
      })
      .from(apiUsageLog)
      .where(
        and(
          eq(apiUsageLog.userId, userId),
          gte(apiUsageLog.createdAt, monthStart),
          lt(apiUsageLog.createdAt, monthEnd),
        ),
      )
      .groupBy(sql`date(${apiUsageLog.createdAt} AT TIME ZONE 'UTC')`)
      .orderBy(sql`date(${apiUsageLog.createdAt} AT TIME ZONE 'UTC')`);

    // Daily reports from analysis_reports
    const reportsResult = await db
      .select({
        date: sql<string>`date(${analysisReports.createdAt} AT TIME ZONE 'UTC')`,
        count: sql<number>`count(*)::int`,
      })
      .from(analysisReports)
      .where(
        and(
          eq(analysisReports.userId, userId),
          gte(analysisReports.createdAt, monthStart),
          lt(analysisReports.createdAt, monthEnd),
        ),
      )
      .groupBy(sql`date(${analysisReports.createdAt} AT TIME ZONE 'UTC')`)
      .orderBy(sql`date(${analysisReports.createdAt} AT TIME ZONE 'UTC')`);

    // Merge into day-indexed map
    const dayMap = new Map<string, { apiCalls: number; reports: number }>();
    for (const row of apiCallsResult) {
      dayMap.set(row.date, { apiCalls: row.count, reports: 0 });
    }
    for (const row of reportsResult) {
      const existing = dayMap.get(row.date) || { apiCalls: 0, reports: 0 };
      existing.reports = row.count;
      dayMap.set(row.date, existing);
    }

    // Build sorted array
    const days = Array.from(dayMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, data]) => ({ date, ...data }));

    res.json({ data: { days } });
  } catch (err) {
    console.error('Daily usage error:', err);
    res.status(500).json({ message: 'Failed to fetch daily usage' });
  }
});

export default router;
