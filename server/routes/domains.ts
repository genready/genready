import { Router, type Response } from 'express';
import { z } from 'zod';
import { limitedList } from '@shared/limitedList';
import { authenticateToken, optionalAuthenticateToken, type AuthenticatedRequest } from '../auth';
import {
  ensureDomainForUser,
  listDomainsForUser,
  listLatestSiteRunsForUser,
  attachLatestScores,
  getDomain,
  archiveDomain,
  runVerification,
  updateDomainClientName,
  getOwnedSiteAnalysis,
  getReadableDomain,
  getReadableSiteAnalysis,
  setDomainShared,
} from '../services/domainService';
import { clientNameForDomain, clientOfDomains } from '../ee/clients';
import { resumeSitesAfterRemoval } from '../services/resumeAfterRemoval';
import { clientNameSchema } from '../utils/brandingValidation';
import {
  startDiscovery,
  submitCuration,
  submitSectionCuration,
} from '../services/siteAnalysisService';
import { startSiteAnalysis, resumeSiteAnalysis } from '../workers/siteAnalysisWorker';
import {
  canStartRescan,
  canStartSiteAnalysis,
  type CanStartSiteAnalysisResult,
} from '../services/usageService';
import { startRescan } from '../services/siteRescan';
import { withKeyLock } from '../utils/keyedLock';
import { cloudflareAfterDomainVerified } from '../jobs/cloudflareSync';
import { refreshAfterDomainAdded } from '../services/searchConsole/connections';
import { buildRescanView, loadOwnedRescan } from '../services/rescanView';
import { rescanIssueSchema } from '@shared/rescan';
import {
  getSiteAnalysisPageCap,
  hasFeature,
  MAX_SITE_ANALYSIS_PAGES,
  RESCAN_PAGE_CAP,
} from '@shared/plans';
import { db } from '../db';
import { siteAnalyses, siteAnalysisPages, type Domain } from '@shared/schemas/domains';
import { analysisReports } from '@shared/schemas/reports';
import { hasScanResult } from '@shared/scanResult';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { subscribe } from '../events/siteAnalysisEvents';
import { computeDomainIssues } from '../services/domainIssuesAggregator';
import type { SectionSnapshot } from '@shared/sections';
import { getCachedIssueCounts, setCachedIssueCounts } from '../services/issueCountsCache';
import {
  computeSiteAnalysisDelta,
  type PageScore,
  type IssueCounts,
  type ScoreBundle,
} from '../services/siteAnalysisDelta';
import { findLatestCompleteRun, loadFixPlanForRun } from '../services/siteFixPlanLoader';
import { isExtrapolatedRun } from '../services/runRegime';
import { pageScores, runForCurationPage, runSummary } from '../services/siteAnalysisPayload';
import type { SiteChecks } from '@shared/siteChecks';
import { siteSharing } from '../utils/siteReportAccess';
import { SITE_PAUSED_CODE, SITE_PAUSED_MESSAGE } from '../utils/sitePaused';
import { getClientIp } from '../middleware/securityMiddleware';
import { pdfExportLimiter } from '../middleware/pdfRateLimit';
import { resolveBranding, brandingAccountId } from '../utils/pdfBranding';
import { renderPdf } from '../services/pdfRender';
import { buildSitePrintPath, siteReportFilename } from '../utils/sitePrintPath';

// Re-exported so callers (and this route's test) get both PDF-path helpers
// from one module without reaching into server/utils/sitePrintPath.ts
// directly. The helpers themselves live there - not here - because this
// file imports ../db, which throws at import time when DATABASE_URL is
// unset; a test that imports these helpers must not pay that cost.
export { buildSitePrintPath, siteReportFilename };

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function isValidUUID(value: string): boolean {
  return UUID_REGEX.test(value);
}

const router = Router();

// A link viewer (see siteReportAccess) gets the report, not the account behind
// it. The fields are named one by one, so a new column stays private.
function publicDomain(domain: Domain) {
  const { id, hostname, displayName, verificationStatus, verifiedAt, createdAt, pausedAt } = domain;
  return { id, hostname, displayName, verificationStatus, verifiedAt, createdAt, pausedAt };
}

function siteRunRefusal(gate: CanStartSiteAnalysisResult) {
  return { error: gate.reason, nextAvailable: gate.nextAvailable ?? null };
}

/** A link viewer sees no owner, API key or run settings, no stored error text and no list of found pages. */
function viewerRun<T extends { userId?: unknown; apiKeyId?: unknown; autoCuration?: unknown }>(
  run: T,
  isOwner: boolean,
) {
  if (isOwner) return run;
  const { userId: _u, apiKeyId: _k, autoCuration: _a, ...rest } = run;
  return { ...rest, errorMessage: null, discoveredUrls: null };
}

// --- Domains CRUD ---

const addDomainSchema = z.object({
  hostname: z.string().min(3).max(253),
  displayName: z.string().max(128).optional(),
});

router.post(
  '/api/domains',
  authenticateToken as any,
  async (req: AuthenticatedRequest, res: Response) => {
    const parsed = addDomainSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'invalid input', details: parsed.error.flatten() });
    }

    const plan = req.account!.owner.plan ?? 'free';
    try {
      const result = await ensureDomainForUser({
        userId: req.account!.ownerId,
        plan,
        trialEndsAt: req.account!.owner.trialEndsAt ?? null,
        hostname: parsed.data.hostname,
        displayName: parsed.data.displayName,
      });
      if (!result.ok) {
        if (result.reason === 'invalid_hostname') {
          return res.status(400).json({ error: 'invalid input' });
        }
        if (result.reason === 'limit_reached') {
          return res.status(402).json({
            error: 'domain_limit_reached',
            plan: result.plan,
            limit: result.limit,
            trial: result.trial,
            trialEndsAt: result.trialEndsAt ? result.trialEndsAt.toISOString() : null,
          });
        }
        return res.status(409).json({ error: 'verified_elsewhere' });
      }
      // One row per site per account. A second row for the same hostname
      // split its history, and verifying it hit the verified-hostname index.
      if (!result.created) {
        return res.status(409).json({ error: 'domain_already_added', domainId: result.domain.id });
      }
      // Link the new domain to a Search Console property at once. Fire and forget.
      refreshAfterDomainAdded(req.account!.ownerId);
      return res.status(201).json({ domain: result.domain });
    } catch (err) {
      // Hostname validation is answered above as invalid_hostname, so what
      // reaches here is unexpected (a database failure). Log it; do not echo it.
      console.error('Add domain error:', err);
      return res.status(500).json({ error: 'internal_error' });
    }
  },
);

router.get(
  '/api/domains',
  authenticateToken as any,
  async (req: AuthenticatedRequest, res: Response) => {
    const [list, runs] = await Promise.all([
      listDomainsForUser(req.account!.ownerId),
      listLatestSiteRunsForUser(req.account!.ownerId),
    ]);
    const clientOf = await clientOfDomains(
      req.account!.ownerId,
      list.map((d) => d.id),
    );
    return res.json({
      domains: attachLatestScores(list, runs).map((d) => ({
        ...d,
        client: clientOf.get(d.id) ?? null,
      })),
    });
  },
);

router.get(
  '/api/domains/:id',
  optionalAuthenticateToken as any,
  async (req: AuthenticatedRequest, res: Response) => {
    const readable = await getReadableDomain(req.params.id, req.account?.ownerId);
    // Signed out: 401, so the page offers sign-in to an owner instead of "not found".
    if (!readable) return res.status(req.user ? 404 : 401).json({ error: 'not found' });
    const { domain } = readable;
    const latestRows = await db
      .select()
      .from(siteAnalyses)
      .where(eq(siteAnalyses.domainId, domain.id))
      .orderBy(desc(siteAnalyses.createdAt))
      .limit(1);
    const latest = latestRows[0];
    const isOwner = readable.access === 'owner';
    // Only the owner side sees the client. A link viewer gets the report, not the account.
    const client = isOwner
      ? ((await clientOfDomains(domain.userId, [domain.id])).get(domain.id) ?? null)
      : null;
    // Until the newest run is complete, the page shows the last complete one: a
    // run can wait for days for the owner to choose the sections.
    const lastComplete =
      latest && latest.status !== 'complete' ? await findLatestCompleteRun(domain.id) : null;
    // After a failed run it offers a new one only when the limit lets the owner start one.
    const failed = latest?.status === 'failed';
    const gate =
      failed && isOwner
        ? await canStartSiteAnalysis({
            userId: domain.userId,
            plan: req.account!.owner.plan ?? 'free',
            domainId: domain.id,
          })
        : null;
    return res.json({
      domain: isOwner ? { ...domain, client } : publicDomain(domain),
      latestSiteAnalysis: latest ? viewerRun(runSummary(latest), isOwner) : null,
      lastCompleteSiteAnalysis: lastComplete ? viewerRun(runSummary(lastComplete), isOwner) : null,
      // The same body that POST /site-analyses answers when it refuses.
      nextRunRefusal: gate && !gate.allowed ? siteRunRefusal(gate) : null,
      isOwner,
      ...(isOwner && { sharing: siteSharing(domain.sharedAt, req.account!.owner.email) }),
    });
  },
);

const sharingSchema = z.object({ on: z.boolean() });

// Start or stop the public link of a site report (/domains/:id).
router.put(
  '/api/domains/:id/sharing',
  authenticateToken as any,
  async (req: AuthenticatedRequest, res: Response) => {
    const parsed = sharingSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'invalid input' });
    const domain = await setDomainShared(req.params.id, req.account!.ownerId, parsed.data.on);
    if (!domain) return res.status(404).json({ error: 'not found' });
    return res.json({ sharing: siteSharing(domain.sharedAt, req.account!.owner.email) });
  },
);

router.delete(
  '/api/domains/:id',
  authenticateToken as any,
  async (req: AuthenticatedRequest, res: Response) => {
    await archiveDomain(req.params.id, req.account!.ownerId);
    await resumeSitesAfterRemoval(req.account!.ownerId);
    return res.status(204).end();
  },
);

// Update the client this domain's reports are prepared for (white-label PDFs).
router.patch(
  '/api/domains/:id',
  authenticateToken as any,
  async (req: AuthenticatedRequest, res: Response) => {
    const parsed = clientNameSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'invalid input', details: parsed.error.flatten() });
    }

    const domain = await getDomain(req.params.id);
    if (!domain || domain.userId !== req.account!.ownerId) {
      return res.status(404).json({ error: 'not found' });
    }

    const { clientName } = parsed.data;
    const updated = await updateDomainClientName(
      domain.id,
      req.account!.ownerId,
      clientName.length > 0 ? clientName : null,
    );
    return res.json({ domain: updated });
  },
);

// --- Verification ---

const verifySchema = z.object({ method: z.enum(['dns', 'meta', 'file']) });

router.post(
  '/api/domains/:id/verify',
  authenticateToken as any,
  async (req: AuthenticatedRequest, res: Response) => {
    const parsed = verifySchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'invalid method' });

    const domain = await getDomain(req.params.id);
    if (!domain || domain.userId !== req.account!.ownerId) {
      return res.status(404).json({ error: 'not found' });
    }

    try {
      const result = await runVerification(domain, parsed.data.method);
      if (result.status === 'verified') cloudflareAfterDomainVerified(req.account!.ownerId);
      return res.json({ status: result.status, detail: result.detail });
    } catch (err) {
      // An async route that throws is never answered under Express 4; the
      // browser waits 30 s for a 408. Answer instead.
      console.error('Domain verification error:', err);
      return res.status(500).json({ error: 'Verification failed. Please try again.' });
    }
  },
);

// --- Site analyses ---

/** A paused site (plan limit) starts no paid analysis. It keeps its data. */
function sitePaused(res: Response) {
  return res.status(409).json({
    error: SITE_PAUSED_CODE,
    message: SITE_PAUSED_MESSAGE,
  });
}

const startSiteAnalysisSchema = z.object({
  seedUrls: limitedList(z.array(z.string().url()), 200).optional(),
});

router.post(
  '/api/domains/:id/site-analyses',
  authenticateToken as any,
  async (req: AuthenticatedRequest, res: Response) => {
    const parsed = startSiteAnalysisSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'invalid input' });
    }

    const domain = await getDomain(req.params.id);
    if (!domain || domain.userId !== req.account!.ownerId) {
      return res.status(404).json({ error: 'not found' });
    }

    if (domain.pausedAt) return sitePaused(res);

    const plan = req.account!.owner.plan ?? 'free';
    // The limit check and the run insert run under one lock, so a parallel
    // burst cannot pass the weekly limit (security audit run-3).
    const { gate, started } = await withKeyLock(
      `site-analysis:${req.account!.ownerId}`,
      async () => {
        const gate = await canStartSiteAnalysis({
          userId: req.account!.ownerId,
          plan,
          domainId: domain.id,
        });
        if (!gate.allowed) return { gate, started: null };
        const started = await startDiscovery(req.account!.ownerId, domain.id, {
          seedUrls: parsed.data.seedUrls,
        });
        return { gate, started };
      },
    );
    if (!started) {
      return res.status(429).json(siteRunRefusal(gate));
    }
    return res.status(202).json({ siteAnalysisId: started.siteAnalysisId });
  },
);

const targetedSchema = z.object({
  urls: limitedList(z.array(z.string().url()).min(1), RESCAN_PAGE_CAP),
  /** The issue the user is re-checking, so the re-scan page can say "fixed". */
  issue: rescanIssueSchema.optional(),
});

router.post(
  '/api/domains/:id/targeted-analyses',
  authenticateToken as any,
  async (req: AuthenticatedRequest, res: Response) => {
    const parsed = targetedSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'invalid input' });

    const domain = await getDomain(req.params.id);
    if (!domain || domain.userId !== req.account!.ownerId) {
      return res.status(404).json({ error: 'not found' });
    }

    if (domain.pausedAt) return sitePaused(res);

    // A re-scan of the pages behind an issue. It has its own daily cap and
    // does not use the weekly site analysis (see canStartRescan).
    // Check and insert under one lock, like the weekly run above. A gate
    // (database) error goes to the error handler; only a startRescan error
    // (bad input) is a 400.
    const { gate, result } = await withKeyLock(
      `site-analysis:${req.account!.ownerId}`,
      async () => {
        const gate = await canStartRescan({
          userId: req.account!.ownerId,
          plan: req.account!.owner.plan ?? 'free',
          domainId: domain.id,
        });
        if (!gate.allowed) return { gate, result: null };
        const result = await startRescan(
          req.account!.ownerId,
          domain.id,
          parsed.data.urls,
          parsed.data.issue ?? null,
        ).catch((err: Error) => err);
        return { gate, result };
      },
    );
    if (!result) {
      return res
        .status(gate.reason === 'run_in_progress' ? 409 : 429)
        .json({ error: gate.reason, nextAvailable: gate.nextAvailable ?? null });
    }
    try {
      if (result instanceof Error) throw result;
      await startSiteAnalysis(result.siteAnalysisId);
      return res
        .status(202)
        .json({ siteAnalysisId: result.siteAnalysisId, accepted: result.accepted });
    } catch (err) {
      return res.status(400).json({ error: (err as Error).message });
    }
  },
);

router.get(
  '/api/site-analyses/:id',
  optionalAuthenticateToken as any,
  async (req: AuthenticatedRequest, res: Response) => {
    const readable = await getReadableSiteAnalysis(req.params.id, req.account?.ownerId);
    // Signed out: 401, so the page offers sign-in to an owner instead of "not found".
    if (!readable) return res.status(req.user ? 404 : 401).json({ error: 'not found' });
    const sa = readable.run;

    const pages = await db
      .select()
      .from(siteAnalysisPages)
      .where(eq(siteAnalysisPages.siteAnalysisId, sa.id));

    // Only what a page row shows. The full report rows carried each page's
    // HTML, text and analysis data, for every page, on every poll.
    const reportIds = pages.map((p) => p.analysisReportId).filter((x): x is string => !!x);
    const reports =
      reportIds.length > 0
        ? await db
            .select({
              id: analysisReports.id,
              status: analysisReports.status,
              finalScores: analysisReports.finalScores,
            })
            .from(analysisReports)
            .where(inArray(analysisReports.id, reportIds))
        : [];
    const reportsById = new Map(
      reports.map((r) => [
        r.id,
        { id: r.id, status: r.status, finalScores: pageScores(r.finalScores) },
      ]),
    );

    const enriched = pages.map((p) => ({
      ...p,
      report: p.analysisReportId ? (reportsById.get(p.analysisReportId) ?? null) : null,
    }));

    return res.json({
      siteAnalysis: viewerRun(runForCurationPage(sa), readable.access === 'owner'),
      pages: enriched,
    });
  },
);

// Overall/content/crawlability scores across this domain's recent completed
// runs. Mirrors the single-URL report's score history chart, which reads the
// same three series off past reports for one URL.
router.get(
  '/api/domains/:id/score-history',
  optionalAuthenticateToken as any,
  async (req: AuthenticatedRequest, res: Response) => {
    const readable = await getReadableDomain(req.params.id, req.account?.ownerId);
    // Signed out: 401, so the page offers sign-in to an owner instead of "not found".
    if (!readable) return res.status(req.user ? 404 : 401).json({ error: 'not found' });
    const { domain } = readable;

    const runs = await db
      .select()
      .from(siteAnalyses)
      .where(and(eq(siteAnalyses.domainId, domain.id), eq(siteAnalyses.status, 'complete')))
      .orderBy(desc(siteAnalyses.completedAt))
      .limit(10);

    const series = runs
      .slice()
      .reverse() // oldest -> newest for charting
      .map((run) => {
        const scores = (run.aggregateScores ?? null) as {
          overall?: number;
          content?: number;
          crawlability?: number;
        } | null;
        return {
          siteAnalysisId: run.id,
          completedAt: run.completedAt ? run.completedAt.toISOString() : null,
          overall: typeof scores?.overall === 'number' ? scores.overall : null,
          content: typeof scores?.content === 'number' ? scores.content : null,
          crawlability: typeof scores?.crawlability === 'number' ? scores.crawlability : null,
        };
      });

    return res.json({ series });
  },
);

router.get(
  '/api/domains/:id/issues-trend',
  optionalAuthenticateToken as any,
  async (req: AuthenticatedRequest, res: Response) => {
    const readable = await getReadableDomain(req.params.id, req.account?.ownerId);
    // Signed out: 401, so the page offers sign-in to an owner instead of "not found".
    if (!readable) return res.status(req.user ? 404 : 401).json({ error: 'not found' });
    const { domain } = readable;

    const runs = await db
      .select()
      .from(siteAnalyses)
      .where(and(eq(siteAnalyses.domainId, domain.id), eq(siteAnalyses.status, 'complete')))
      .orderBy(desc(siteAnalyses.completedAt))
      .limit(5);

    const ordered = runs.slice().reverse(); // oldest -> newest for charting

    const series: Array<{
      siteAnalysisId: string;
      completedAt: string | null;
      totalIssues: number;
      byMetric: Record<string, number>;
      extrapolated: boolean;
    }> = [];

    for (const run of ordered) {
      const counts = await issueCountsForRun(
        run.id,
        run.status,
        (run.sections as SectionSnapshot[] | null) ?? null,
      );
      series.push({
        siteAnalysisId: run.id,
        completedAt: run.completedAt ? run.completedAt.toISOString() : null,
        totalIssues: counts.totalIssues,
        byMetric: counts.byMetric,
        extrapolated: counts.extrapolated,
      });
    }

    return res.json({ series });
  },
);

// Shared helper: resolve (and cache) per-run issue counts used by both the
// trend and delta endpoints. `without` are pages to leave out: the ones that
// the other run of a comparison could not scan.
async function issueCountsForRun(
  runId: string,
  runStatus: string,
  sections: SectionSnapshot[] | null,
  without: readonly string[] = [],
): Promise<{ totalIssues: number; byMetric: Record<string, number>; extrapolated: boolean }> {
  const cacheKey = [runId, ...[...without].sort()].join(' ');
  const cached = getCachedIssueCounts(cacheKey);
  if (cached) return cached;

  const left = new Set(without);
  const pages = (
    await db.select().from(siteAnalysisPages).where(eq(siteAnalysisPages.siteAnalysisId, runId))
  ).filter((p) => !left.has(p.url));
  const reportIds = pages.map((p) => p.analysisReportId).filter((x): x is string => !!x);
  const reports =
    reportIds.length > 0
      ? await db.select().from(analysisReports).where(inArray(analysisReports.id, reportIds))
      : [];
  const reportsById = new Map(reports.map((r) => [r.id, r]));
  const enriched = pages.map((p) => ({
    id: p.id,
    url: p.url,
    pageType: p.pageType,
    status: p.status,
    sectionId: p.sectionId,
    report: p.analysisReportId ? (reportsById.get(p.analysisReportId) ?? null) : null,
  }));

  const issues = computeDomainIssues(enriched as any, sections);
  const byMetric: Record<string, number> = {};
  let total = 0;
  for (const issue of issues) {
    byMetric[issue.metric] = issue.affectedPageCount;
    total += issue.affectedPageCount;
  }
  const counts = { totalIssues: total, byMetric, extrapolated: isExtrapolatedRun(sections) };
  if (runStatus === 'complete') setCachedIssueCounts(cacheKey, counts);
  return counts;
}

async function pageScoresForRun(runId: string): Promise<PageScore[]> {
  const pages = await db
    .select()
    .from(siteAnalysisPages)
    .where(eq(siteAnalysisPages.siteAnalysisId, runId));
  const reportIds = pages.map((p) => p.analysisReportId).filter((x): x is string => !!x);
  const reports =
    reportIds.length > 0
      ? await db
          .select({
            id: analysisReports.id,
            status: analysisReports.status,
            finalScores: analysisReports.finalScores,
          })
          .from(analysisReports)
          .where(inArray(analysisReports.id, reportIds))
      : [];
  const reportsById = new Map(reports.map((r) => [r.id, r]));
  return pages.map((p) => {
    const report = p.analysisReportId ? reportsById.get(p.analysisReportId) : null;
    const scores = hasScanResult(report)
      ? (report?.finalScores as { overall?: number } | null)
      : null;
    return {
      url: p.url,
      reportId: p.analysisReportId ?? undefined,
      overall: typeof scores?.overall === 'number' ? scores.overall : null,
    };
  });
}

router.get(
  '/api/site-analyses/:id/delta',
  optionalAuthenticateToken as any,
  async (req: AuthenticatedRequest, res: Response) => {
    const readable = await getReadableSiteAnalysis(req.params.id, req.account?.ownerId);
    // Signed out: 401, so the page offers sign-in to an owner instead of "not found".
    if (!readable) return res.status(req.user ? 404 : 401).json({ error: 'not found' });
    const sa = readable.run;

    const priorRuns = await db
      .select()
      .from(siteAnalyses)
      .where(and(eq(siteAnalyses.domainId, sa.domainId), eq(siteAnalyses.status, 'complete')))
      .orderBy(desc(siteAnalyses.completedAt))
      .limit(5);
    const previousRun = priorRuns.find((r) => r.id !== sa.id) ?? null;

    if (!previousRun) {
      return res.json({ delta: null, previousSiteAnalysisId: null });
    }

    const [currentPages, previousPages] = await Promise.all([
      pageScoresForRun(sa.id),
      pageScoresForRun(previousRun.id),
    ]);
    // An issue of a page that one of the runs could not scan is not new and
    // not fixed, so the page stays out of both counts.
    const unscanned = (pages: PageScore[], other: PageScore[]) => {
      const inOther = new Set(other.map((p) => p.url));
      return pages.filter((p) => p.overall === null && inOther.has(p.url)).map((p) => p.url);
    };
    const [currentIssues, previousIssues] = await Promise.all([
      issueCountsForRun(
        sa.id,
        sa.status,
        (sa.sections as SectionSnapshot[] | null) ?? null,
        unscanned(previousPages, currentPages),
      ),
      issueCountsForRun(
        previousRun.id,
        previousRun.status,
        (previousRun.sections as SectionSnapshot[] | null) ?? null,
        unscanned(currentPages, previousPages),
      ),
    ]);

    const currentScores = (sa.aggregateScores ?? {}) as ScoreBundle;
    const previousScores = (previousRun.aggregateScores ?? {}) as ScoreBundle;

    const delta = computeSiteAnalysisDelta(
      previousScores,
      currentScores,
      previousPages,
      currentPages,
      previousIssues as IssueCounts,
      currentIssues as IssueCounts,
    );

    return res.json({
      delta,
      previousSiteAnalysisId: previousRun.id,
      previousCompletedAt: previousRun.completedAt ? previousRun.completedAt.toISOString() : null,
      currentCompletedAt: sa.completedAt ? sa.completedAt.toISOString() : null,
    });
  },
);

router.get(
  '/api/site-analyses/:id/issues',
  optionalAuthenticateToken as any,
  async (req: AuthenticatedRequest, res: Response) => {
    const readable = await getReadableSiteAnalysis(req.params.id, req.account?.ownerId);
    // Signed out: 401, so the page offers sign-in to an owner instead of "not found".
    if (!readable) return res.status(req.user ? 404 : 401).json({ error: 'not found' });
    const sa = readable.run;

    const pages = await db
      .select()
      .from(siteAnalysisPages)
      .where(eq(siteAnalysisPages.siteAnalysisId, sa.id));

    const reportIds = pages.map((p) => p.analysisReportId).filter((x): x is string => !!x);
    const reports =
      reportIds.length > 0
        ? await db.select().from(analysisReports).where(inArray(analysisReports.id, reportIds))
        : [];
    const reportsById = new Map(reports.map((r) => [r.id, r]));

    const enriched = pages.map((p) => ({
      id: p.id,
      url: p.url,
      pageType: p.pageType,
      status: p.status,
      sectionId: p.sectionId,
      report: p.analysisReportId ? (reportsById.get(p.analysisReportId) ?? null) : null,
    }));

    const issues = computeDomainIssues(
      enriched as any,
      (sa.sections as SectionSnapshot[] | null) ?? null,
    );
    return res.json({ issues });
  },
);

// The re-scan page: only the re-scanned pages, each with "fixed" or "still
// failing" for the issue, and the site score change. Polled while it runs.
router.get(
  '/api/site-analyses/:id/rescan',
  authenticateToken as any,
  async (req: AuthenticatedRequest, res: Response) => {
    if (!isValidUUID(req.params.id)) return res.status(404).json({ error: 'not found' });
    const run = await loadOwnedRescan(req.params.id, req.account!.ownerId);
    if (!run) return res.status(404).json({ error: 'not found' });
    return res.json(await buildRescanView(run));
  },
);

router.get(
  '/api/site-analyses/:id/fix-plan',
  authenticateToken as any,
  async (req: AuthenticatedRequest, res: Response) => {
    const sa = await getOwnedSiteAnalysis(req.params.id, req.account!.ownerId);
    if (!sa || sa.userId !== req.account!.ownerId) {
      return res.status(404).json({ error: 'not found' });
    }

    // Same loader the versioned API uses, so both surfaces answer with the
    // same plan for the same run.
    const fixPlan = await loadFixPlanForRun(sa);
    return res.json({ fixPlan });
  },
);

const legacyCurateSchema = z.object({
  // The page sends every URL that the user ticked, also above the cap of the plan.
  selectedUrls: limitedList(z.array(z.string().url()).min(1), MAX_SITE_ANALYSIS_PAGES),
});

const sectionCurateSchema = z.object({
  sections: limitedList(
    z
      .array(
        z.object({
          signature: z.string().min(1).max(512),
          sampleSize: z.number().int().min(0).max(1000),
        }),
      )
      .min(1),
    200,
  ),
  extraUrls: limitedList(z.array(z.string().url()), 500).optional(),
});

router.post(
  '/api/site-analyses/:id/curate',
  authenticateToken as any,
  async (req: AuthenticatedRequest, res: Response) => {
    // submitCuration checks ownership itself, but not whether the site was deleted.
    if (!(await getOwnedSiteAnalysis(req.params.id, req.account!.ownerId))) {
      return res.status(404).json({ error: 'not found' });
    }

    const plan = req.account!.owner.plan ?? 'free';
    const planCap = getSiteAnalysisPageCap(plan);

    const sectionParsed = sectionCurateSchema.safeParse(req.body);
    const legacyParsed = legacyCurateSchema.safeParse(req.body);
    if (!sectionParsed.success && !legacyParsed.success) {
      return res.status(400).json({ error: 'invalid input' });
    }

    try {
      if (sectionParsed.success) {
        await submitSectionCuration(
          req.params.id,
          req.account!.ownerId,
          sectionParsed.data.sections,
          sectionParsed.data.extraUrls ?? [],
          planCap,
        );
      } else {
        await submitCuration(
          req.params.id,
          req.account!.ownerId,
          legacyParsed.data!.selectedUrls,
          planCap,
        );
      }
      await startSiteAnalysis(req.params.id);
      return res.status(202).json({ status: 'queued' });
    } catch (err) {
      return res.status(400).json({ error: (err as Error).message });
    }
  },
);

// --- Pause / resume ---

router.post(
  '/api/site-analyses/:id/pause',
  authenticateToken as any,
  async (req: AuthenticatedRequest, res: Response) => {
    const sa = await getOwnedSiteAnalysis(req.params.id, req.account!.ownerId);
    if (!sa || sa.userId !== req.account!.ownerId)
      return res.status(404).json({ error: 'not found' });
    if (sa.status !== 'analyzing' && sa.status !== 'queued') {
      return res.status(400).json({ error: `cannot pause in status ${sa.status}` });
    }
    await db.update(siteAnalyses).set({ status: 'paused' }).where(eq(siteAnalyses.id, sa.id));
    return res.status(202).json({ status: 'paused' });
  },
);

router.post(
  '/api/site-analyses/:id/resume',
  authenticateToken as any,
  async (req: AuthenticatedRequest, res: Response) => {
    const sa = await getOwnedSiteAnalysis(req.params.id, req.account!.ownerId);
    if (!sa || sa.userId !== req.account!.ownerId)
      return res.status(404).json({ error: 'not found' });
    if (sa.status !== 'paused') {
      return res.status(400).json({ error: `cannot resume in status ${sa.status}` });
    }
    await resumeSiteAnalysis(sa.id);
    return res.status(202).json({ status: 'analyzing' });
  },
);

// --- SSE stream ---

router.get(
  '/api/site-analyses/:id/stream',
  authenticateToken as any,
  async (req: AuthenticatedRequest, res: Response) => {
    const sa = await getOwnedSiteAnalysis(req.params.id, req.account!.ownerId);
    if (!sa || sa.userId !== req.account!.ownerId) return res.status(404).end();

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    const unsubscribe = subscribe(sa.id, (update) => {
      res.write(`data: ${JSON.stringify(update)}\n\n`);
    });

    req.on('close', () => {
      unsubscribe();
      res.end();
    });
  },
);

// --- PDF export ---

router.get(
  '/api/site-analyses/:id/pdf',
  authenticateToken as any,
  pdfExportLimiter,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { id } = req.params;
      if (!isValidUUID(id)) {
        return res.status(400).json({ message: 'Invalid analysis ID format' });
      }

      // Same ownership check every other /api/site-analyses/:id route in
      // this file uses (see e.g. the /delta and /issues routes above): a
      // missing row and someone else's row both fall through to the same
      // 404 body, so existence is not leaked through a differing shape.
      const sa = await getOwnedSiteAnalysis(id, req.account!.ownerId);
      if (!sa || sa.userId !== req.account!.ownerId) {
        return res.status(404).json({ error: 'not found' });
      }

      if (sa.status !== 'complete') {
        return res.status(400).json({ message: 'Site analysis is not complete yet' });
      }

      // Gated on report.pdfExport (Pro + Agency), never report.whiteLabel -
      // white-label only selects which branding variant resolveBranding
      // returns below. A Pro user gets the full report, GenReady-branded.
      const pdfPlan = req.account!.plan;
      if (!hasFeature(pdfPlan, 'report.pdfExport')) {
        return res.status(403).json({
          message: 'PDF export is available on paid plans.',
          code: 'FEATURE_LOCKED',
          feature: 'report.pdfExport',
        });
      }

      const domain = await getDomain(sa.domainId);
      const hostname = domain?.hostname ?? 'unknown';
      const branding = resolveBranding({
        plan: pdfPlan,
        user: req.account?.owner ?? {},
        // The client of the site first, then the free-text client name, then
        // the domain's display name. When none is set, the "Prepared by ...
        // for ..." line is left out (see resolveBranding's own `|| null`).
        clientName:
          (domain ? await clientNameForDomain(domain.id) : null) ??
          domain?.clientName ??
          domain?.displayName ??
          null,
      });
      const filename = siteReportFilename(branding, hostname, sa.completedAt);

      const documentDate = sa.completedAt
        ? new Date(sa.completedAt).toLocaleDateString('en-US', {
            year: 'numeric',
            month: 'long',
            day: 'numeric',
          })
        : new Date().toLocaleDateString('en-US', {
            year: 'numeric',
            month: 'long',
            day: 'numeric',
          });

      let pdf: Buffer;
      let cached: boolean;
      try {
        ({ pdf, cached } = await renderPdf({
          printPath: buildSitePrintPath(id, branding),
          branding,
          cache: { kind: 'site', id, userId: brandingAccountId({ id: req.account?.ownerId }) },
          documentDomain: hostname,
          documentDate,
          authToken: (req as any).cookies?.['auth-token'],
        }));
      } catch (err: any) {
        console.error(
          `[PDF Export] Failed to generate PDF for ${id}:`,
          err?.message?.slice(0, 200),
        );
        return res.status(500).json({ message: 'Failed to generate PDF. Please try again.' });
      }

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.setHeader('X-PDF-Cache', cached ? 'hit' : 'miss');
      res.send(pdf);
    } catch (error) {
      console.error('Error generating PDF export:', error);
      res.status(500).json({ message: 'Failed to generate PDF export' });
    }
  },
);

export default router;
