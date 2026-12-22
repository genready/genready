import { Router, type Response } from 'express';
import { z } from 'zod';
import { authenticateToken, type AuthenticatedRequest } from '../auth';
import { getPlanLimits, hasFeature } from '@shared/plans';
import { db } from '../db';
import { scheduledScans } from '@shared/schemas/scheduledScans';
import { analysisReports } from '@shared/schemas/reports';
import { and, eq, desc, sql } from 'drizzle-orm';
import { validateURL } from '../utils/urlSecurity';
import { withKeyLock } from '../utils/keyedLock';
import {
  computeInitialNextRunAt,
  computeNextRunAt,
  type Cadence,
} from '../services/scheduledScanUtils';

const router = Router();

const CADENCES = ['daily', 'weekly', 'monthly'] as const;

const createSchema = z.object({
  url: z.string().url(),
  cadence: z.enum(CADENCES),
  emailNotify: z.boolean().optional().default(true),
});

const updateSchema = z.object({
  cadence: z.enum(CADENCES).optional(),
  enabled: z.boolean().optional(),
  emailNotify: z.boolean().optional(),
});

// GET /api/scheduled-scans — list all scheduled scans for the user
router.get(
  '/api/scheduled-scans',
  authenticateToken as any,
  async (req: AuthenticatedRequest, res: Response) => {
    const userId = req.account!.ownerId;

    const rows = await db
      .select()
      .from(scheduledScans)
      .where(eq(scheduledScans.userId, userId))
      .orderBy(desc(scheduledScans.createdAt));

    return res.json({ scheduledScans: rows });
  },
);

// POST /api/scheduled-scans — create a new scheduled scan
router.post(
  '/api/scheduled-scans',
  authenticateToken as any,
  async (req: AuthenticatedRequest, res: Response) => {
    const userId = req.account!.ownerId;
    const plan = req.account!.owner.plan ?? 'free';
    const limits = getPlanLimits(plan);

    // Gate: recurring monitoring is a paid entitlement (feature) AND requires
    // at least one slot. Free plan has neither.
    if (!hasFeature(plan, 'monitoring.recurring') || limits.scheduledScans === 0) {
      return res.status(403).json({
        error: 'scheduled_scans_not_available',
        plan,
      });
    }

    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'invalid_input', details: parsed.error.flatten() });
    }

    const { url, cadence, emailNotify } = parsed.data;

    // Validate URL security
    const urlValidation = await validateURL(url);
    if (!urlValidation.isValid) {
      return res.status(400).json({
        error: 'invalid_url',
        message: urlValidation.error || 'Invalid or unsafe URL',
      });
    }

    // Count and insert under one lock per user, or parallel creates all read
    // the same count and pass the slot limit (audit run-3). One process (PM2
    // fork) runs the server, so an in-process lock is enough.
    const created = await withKeyLock(`scheduled-scans:${userId}`, async () => {
      // Check slot limit (null = unlimited)
      if (limits.scheduledScans !== null) {
        const [{ count }] = await db
          .select({ count: sql<number>`count(*)::int` })
          .from(scheduledScans)
          .where(eq(scheduledScans.userId, userId));

        if (count >= limits.scheduledScans) {
          res.status(402).json({
            error: 'scheduled_scan_limit_reached',
            used: count,
            limit: limits.scheduledScans,
            plan,
          });
          return null;
        }
      }

      const nextRunAt = computeInitialNextRunAt(cadence as Cadence);

      const [created] = await db
        .insert(scheduledScans)
        .values({
          userId,
          url: urlValidation.sanitizedUrl ?? url,
          cadence,
          emailNotify,
          nextRunAt,
        })
        .returning();
      return created;
    });
    if (!created) return;

    return res.status(201).json({ scheduledScan: created });
  },
);

// PATCH /api/scheduled-scans/:id — update cadence, enabled, or emailNotify
router.patch(
  '/api/scheduled-scans/:id',
  authenticateToken as any,
  async (req: AuthenticatedRequest, res: Response) => {
    const userId = req.account!.ownerId;
    const { id } = req.params;

    const parsed = updateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'invalid_input', details: parsed.error.flatten() });
    }

    const [existing] = await db
      .select()
      .from(scheduledScans)
      .where(and(eq(scheduledScans.id, id), eq(scheduledScans.userId, userId)));

    if (!existing) {
      return res.status(404).json({ error: 'not_found' });
    }

    const updates: Partial<typeof scheduledScans.$inferInsert> = {
      updatedAt: new Date(),
    };

    if (parsed.data.cadence !== undefined) {
      updates.cadence = parsed.data.cadence;
      // Recompute nextRunAt from now when cadence changes
      updates.nextRunAt = computeNextRunAt(parsed.data.cadence as Cadence, new Date());
    }

    if (parsed.data.enabled !== undefined) {
      updates.enabled = parsed.data.enabled;
    }

    if (parsed.data.emailNotify !== undefined) {
      updates.emailNotify = parsed.data.emailNotify;
    }

    const [updated] = await db
      .update(scheduledScans)
      .set(updates)
      .where(eq(scheduledScans.id, id))
      .returning();

    return res.json({ scheduledScan: updated });
  },
);

// DELETE /api/scheduled-scans/:id
router.delete(
  '/api/scheduled-scans/:id',
  authenticateToken as any,
  async (req: AuthenticatedRequest, res: Response) => {
    const userId = req.account!.ownerId;
    const { id } = req.params;

    const [existing] = await db
      .select({ id: scheduledScans.id })
      .from(scheduledScans)
      .where(and(eq(scheduledScans.id, id), eq(scheduledScans.userId, userId)));

    if (!existing) {
      return res.status(404).json({ error: 'not_found' });
    }

    await db.delete(scheduledScans).where(eq(scheduledScans.id, id));

    return res.status(204).send();
  },
);

// GET /api/scheduled-scans/:id/history — last 30 reports for this scan's URL
router.get(
  '/api/scheduled-scans/:id/history',
  authenticateToken as any,
  async (req: AuthenticatedRequest, res: Response) => {
    const userId = req.account!.ownerId;
    const { id } = req.params;

    const [scan] = await db
      .select({ url: scheduledScans.url })
      .from(scheduledScans)
      .where(and(eq(scheduledScans.id, id), eq(scheduledScans.userId, userId)));

    if (!scan) {
      return res.status(404).json({ error: 'not_found' });
    }

    const reports = await db
      .select({
        id: analysisReports.id,
        status: analysisReports.status,
        finalScores: analysisReports.finalScores,
        createdAt: analysisReports.createdAt,
      })
      .from(analysisReports)
      .where(and(eq(analysisReports.userId, userId), eq(analysisReports.url, scan.url)))
      .orderBy(desc(analysisReports.createdAt))
      .limit(30);

    return res.json({ reports });
  },
);

export default router;
