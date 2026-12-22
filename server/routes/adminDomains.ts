import { Router, type Response } from 'express';
import { authenticateToken, requireAdmin, type AuthenticatedRequest } from '../auth';
import { db } from '../db';
import { domains, siteAnalyses, siteAnalysisPages } from '@shared/schemas/domains';
import { users } from '@shared/schemas/auth';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { deleteCachedIssueCounts } from '../services/issueCountsCache';
import { resumeSitesAfterRemoval } from '../services/resumeAfterRemoval';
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
// `canStartSiteAnalysis` (server/services/usageService.ts) gates the weekly
// limit on the most recent full run of the user's domains with this hostname,
// so wiping a domain's rows also clears that gate as a side effect. Runs of
// an archived row with the same hostname still count.

const IN_FLIGHT_STATUSES = new Set(['discovering', 'analyzing']);

// ── GET /api/admin/domains ───────────────────────────────────────────────────
// Lists every domain with enough context for an admin to decide whether to
// reset it: owner, verification state, how many analyses exist, and the
// status/age of the most recent one. Sorted most-recently-active first.
// Removed (archived) sites are listed too, with archivedAt set: an owner's
// "Remove" only archives the row, so without the mark an admin cannot tell
// which account still holds a site.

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
          archivedAt: domains.archivedAt,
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
            archivedAt: d.archivedAt,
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

// ── POST /api/admin/domains/:id/archive ──────────────────────────────────────
// Removes a site from its account, the same as the owner's "Remove" button
// (archiveDomain in server/services/domainService.ts): it sets archived_at and
// deletes nothing. The verified-elsewhere check (verifiedHolderOf) skips
// archived rows, so another account can then add and verify the site. Used
// when a site is stuck in an account its owner cannot sign in to.

router.post(
  '/api/admin/domains/:id/archive',
  authenticateToken as any,
  requireAdmin as any,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { id } = req.params;
      const [archived] = await db
        .update(domains)
        .set({ archivedAt: new Date() })
        .where(and(eq(domains.id, id), isNull(domains.archivedAt)))
        .returning({ hostname: domains.hostname, userId: domains.userId });

      if (!archived) {
        const [domain] = await db
          .select({ archivedAt: domains.archivedAt })
          .from(domains)
          .where(eq(domains.id, id));
        if (!domain) {
          return res.status(404).json({ message: 'Domain not found' });
        }
        return res.json({ message: 'This site was already removed.', alreadyRemoved: true });
      }

      await resumeSitesAfterRemoval(archived.userId);
      console.info(
        `[admin] domain ${id} (${archived.hostname}) removed from user ${archived.userId} by ${req.account?.actorId ?? 'unknown'}`,
      );
      res.json({
        message: `Removed ${archived.hostname} from its account.`,
        alreadyRemoved: false,
      });
    } catch (error) {
      console.error('Error removing domain for admin:', error);
      res.status(500).json({ message: 'Failed to remove the domain' });
    }
  },
);

export default router;
