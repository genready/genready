import { Router, type Response } from 'express';
import { authenticateToken, requireAdmin, type AuthenticatedRequest } from '../auth';
import { db } from '../db';
import { domains, siteAnalyses, siteAnalysisPages } from '@shared/schemas/domains';
import { users } from '@shared/schemas/auth';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { deleteCachedIssueCounts } from '../services/issueCountsCache';
import { deleteCachedFixPlan } from '../services/fixPlanService';

const router = Router();

// ── Admin: domain analysis history ──────────────────────────────────────────
//
// The site-analysis worker runs in-process against `site_analyses` /
// `site_analysis_pages` rows while a run is `discovering` or `analyzing`.
// Deleting rows out from under it would have it writing updates to ids that
// no longer exist, so resets are refused while any run for the domain is in
// one of those two states. `paused`, `awaiting_curation`, `queued`,
// `complete`, and `failed` are all safe to delete.
//
// `canStartSiteAnalysis` (server/services/usageService.ts) gates the
// weekly/monthly frequency limit on the most recent `site_analyses.created_at`
// for the domain, so wiping a domain's rows also clears that gate as a side
// effect - the domain becomes immediately eligible for a fresh run.

const IN_FLIGHT_STATUSES = new Set(['discovering', 'analyzing']);

// ── GET /api/admin/domains ───────────────────────────────────────────────────
// Lists every domain with enough context for an admin to decide whether to
// reset it: owner, verification state, how many analyses exist, and the
// status/age of the most recent one. Sorted most-recently-active first.

router.get(
  '/api/admin/domains',
  authenticateToken as any,
  requireAdmin as any,
  async (_req, res: Response) => {
    try {
      const domainRows = await db
        .select({
          id: domains.id,
          hostname: domains.hostname,
          verificationStatus: domains.verificationStatus,
          createdAt: domains.createdAt,
          ownerEmail: users.email,
        })
        .from(domains)
        .innerJoin(users, eq(domains.userId, users.id));

      // Pull id/domainId/status/createdAt for every analysis, newest first per
      // domain (createdAt desc, tie-broken by id so ordering is deterministic).
      // Small in-memory reduce below turns this into per-domain count + latest
      // without a window function - the row count here is bounded by however
      // many analyses have ever run, which for this feature is still small.
      const analysisRows = await db
        .select({
          domainId: siteAnalyses.domainId,
          status: siteAnalyses.status,
          createdAt: siteAnalyses.createdAt,
        })
        .from(siteAnalyses)
        .orderBy(desc(siteAnalyses.createdAt), desc(siteAnalyses.id));

      const statsByDomain = new Map<
        string,
        { count: number; latestStatus: string; latestCreatedAt: Date }
      >();
      for (const row of analysisRows) {
        const existing = statsByDomain.get(row.domainId);
        if (existing) {
          existing.count += 1;
        } else {
          statsByDomain.set(row.domainId, {
            count: 1,
            latestStatus: row.status,
            latestCreatedAt: row.createdAt,
          });
        }
      }

      const result = domainRows
        .map((d) => {
          const stats = statsByDomain.get(d.id);
          return {
            id: d.id,
            hostname: d.hostname,
            verificationStatus: d.verificationStatus,
            ownerEmail: d.ownerEmail,
            analysisCount: stats?.count ?? 0,
            latestAnalysisStatus: stats?.latestStatus ?? null,
            latestAnalysisCreatedAt: stats?.latestCreatedAt ?? null,
            activityAt: stats?.latestCreatedAt ?? d.createdAt,
          };
        })
        .sort((a, b) => new Date(b.activityAt).getTime() - new Date(a.activityAt).getTime())
        .map(({ activityAt: _activityAt, ...rest }) => rest);

      res.json({ domains: result });
    } catch (error) {
      console.error('Error listing domains for admin:', error);
      res.status(500).json({ message: 'Failed to list domains' });
    }
  },
);

// ── POST /api/admin/domains/:id/reset-analyses ───────────────────────────────
// Deletes every site_analyses row for the domain. site_analysis_pages has
// onDelete: 'cascade' on site_analysis_id (shared/schemas/domains.ts), so
// page rows are removed automatically - counted before deletion so the UI
// can report an honest number.
//
// site_analysis_pages.analysis_report_id deliberately has no foreign key
// (to avoid a circular import with analysis_reports). Deleting page rows
// therefore does NOT cascade into analysis_reports - those single-page
// reports are left standalone on purpose, not orphaned by oversight.

router.post(
  '/api/admin/domains/:id/reset-analyses',
  authenticateToken as any,
  requireAdmin as any,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { id } = req.params;

      const [domain] = await db.select().from(domains).where(eq(domains.id, id));
      if (!domain) {
        return res.status(404).json({ message: 'Domain not found' });
      }

      const analyses = await db
        .select({ id: siteAnalyses.id, status: siteAnalyses.status })
        .from(siteAnalyses)
        .where(eq(siteAnalyses.domainId, id));

      const inFlight = analyses.find((a) => IN_FLIGHT_STATUSES.has(a.status));
      if (inFlight) {
        return res.status(409).json({
          message: `Cannot reset: an analysis is currently "${inFlight.status}". Pause it first, then reset.`,
          reason: 'analysis_in_progress',
          status: inFlight.status,
        });
      }

      if (analyses.length === 0) {
        return res.json({
          message: 'No analyses to reset for this domain.',
          analysesDeleted: 0,
          pagesDeleted: 0,
        });
      }

      const analysisIds = analyses.map((a) => a.id);

      const [pageCountRow] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(siteAnalysisPages)
        .where(inArray(siteAnalysisPages.siteAnalysisId, analysisIds));
      const pagesDeleted = pageCountRow?.count ?? 0;

      await db.delete(siteAnalyses).where(
        and(
          eq(siteAnalyses.domainId, id),
          inArray(siteAnalyses.id, analysisIds), // pins the delete to the ids we counted
        ),
      );

      for (const analysisId of analysisIds) {
        deleteCachedIssueCounts(analysisId);
        deleteCachedFixPlan(analysisId);
      }

      res.json({
        message: `Reset complete: removed ${analyses.length} analysis run(s) and ${pagesDeleted} page row(s).`,
        analysesDeleted: analyses.length,
        pagesDeleted,
      });
    } catch (error) {
      console.error('Error resetting domain analyses:', error);
      res.status(500).json({ message: 'Failed to reset domain analyses' });
    }
  },
);

export default router;
