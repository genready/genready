import { Router, type Response } from 'express';
import { z } from 'zod';
import { authenticateToken, type AuthenticatedRequest } from '../auth';
import {
  createDomain,
  listDomainsForUser,
  getDomain,
  archiveDomain,
  runVerification,
} from '../services/domainService';
import {
  startDiscovery,
  submitCuration,
  submitSectionCuration,
  startTargetedAnalysis,
} from '../services/siteAnalysisService';
import { startSiteAnalysis, resumeSiteAnalysis } from '../workers/siteAnalysisWorker';
import { canStartSiteAnalysis } from '../services/usageService';
import { getDomainLimits, getSiteAnalysisPageCap } from '@shared/plans';
import { db } from '../db';
import { siteAnalyses, siteAnalysisPages } from '@shared/schemas/domains';
import { analysisReports } from '@shared/schemas/reports';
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
import { buildFixPlan, getCachedFixPlan, setCachedFixPlan } from '../services/fixPlanService';
import { isExtrapolatedRun } from '../services/runRegime';
import type { SiteChecks } from '@shared/siteChecks';

const router = Router();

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

    const plan = req.user!.plan ?? 'free';
    const limits = getDomainLimits(plan);
    const existing = await listDomainsForUser(req.user!.id);
    if (limits.monitoredDomains !== null && existing.length >= limits.monitoredDomains) {
      return res.status(402).json({ error: 'domain_limit_reached', plan });
    }

    try {
      const domain = await createDomain(
        req.user!.id,
        parsed.data.hostname,
        parsed.data.displayName,
      );
      return res.status(201).json({ domain });
    } catch (err) {
      return res.status(400).json({ error: (err as Error).message });
    }
  },
);

router.get(
  '/api/domains',
  authenticateToken as any,
  async (req: AuthenticatedRequest, res: Response) => {
    const list = await listDomainsForUser(req.user!.id);
    return res.json({ domains: list });
  },
);

router.get(
  '/api/domains/:id',
  authenticateToken as any,
  async (req: AuthenticatedRequest, res: Response) => {
    const domain = await getDomain(req.params.id);
    if (!domain || domain.userId !== req.user!.id) {
      return res.status(404).json({ error: 'not found' });
    }
    const latestRows = await db
      .select()
      .from(siteAnalyses)
      .where(eq(siteAnalyses.domainId, domain.id))
      .orderBy(desc(siteAnalyses.createdAt))
      .limit(1);
    return res.json({ domain, latestSiteAnalysis: latestRows[0] ?? null });
  },
);

router.delete(
  '/api/domains/:id',
  authenticateToken as any,
  async (req: AuthenticatedRequest, res: Response) => {
    await archiveDomain(req.params.id, req.user!.id);
    return res.status(204).end();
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
    if (!domain || domain.userId !== req.user!.id) {
      return res.status(404).json({ error: 'not found' });
    }

    const result = await runVerification(domain, parsed.data.method);
    return res.json({ status: result });
  },
);

// --- Site analyses ---

const startSiteAnalysisSchema = z.object({
  seedUrls: z.array(z.string().url()).max(200).optional(),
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
    if (!domain || domain.userId !== req.user!.id) {
      return res.status(404).json({ error: 'not found' });
    }

    const plan = req.user!.plan ?? 'free';
    const gate = await canStartSiteAnalysis({
      userId: req.user!.id,
      plan,
      domainId: domain.id,
    });
    if (!gate.allowed) {
      return res
        .status(429)
        .json({ error: gate.reason, nextAvailable: gate.nextAvailable ?? null });
    }

    const { siteAnalysisId } = await startDiscovery(req.user!.id, domain.id, {
      seedUrls: parsed.data.seedUrls,
    });
    return res.status(202).json({ siteAnalysisId });
  },
);

const targetedSchema = z.object({
  urls: z.array(z.string().url()).min(1).max(500),
});

router.post(
  '/api/domains/:id/targeted-analyses',
  authenticateToken as any,
  async (req: AuthenticatedRequest, res: Response) => {
    const parsed = targetedSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'invalid input' });

    const domain = await getDomain(req.params.id);
    if (!domain || domain.userId !== req.user!.id) {
      return res.status(404).json({ error: 'not found' });
    }

    const plan = req.user!.plan ?? 'free';
    const gate = await canStartSiteAnalysis({
      userId: req.user!.id,
      plan,
      domainId: domain.id,
    });
    if (!gate.allowed) {
      return res
        .status(429)
        .json({ error: gate.reason, nextAvailable: gate.nextAvailable ?? null });
    }

    const planCap = getSiteAnalysisPageCap(plan);
    try {
      const result = await startTargetedAnalysis(
        req.user!.id,
        domain.id,
        parsed.data.urls,
        planCap,
      );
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
  authenticateToken as any,
  async (req: AuthenticatedRequest, res: Response) => {
    const [sa] = await db.select().from(siteAnalyses).where(eq(siteAnalyses.id, req.params.id));
    if (!sa || sa.userId !== req.user!.id) {
      return res.status(404).json({ error: 'not found' });
    }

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
      ...p,
      report: p.analysisReportId ? (reportsById.get(p.analysisReportId) ?? null) : null,
    }));

    return res.json({ siteAnalysis: sa, pages: enriched });
  },
);

// Overall/content/crawlability scores across this domain's recent completed
// runs. Mirrors the single-URL report's score history chart, which reads the
// same three series off past reports for one URL.
router.get(
  '/api/domains/:id/score-history',
  authenticateToken as any,
  async (req: AuthenticatedRequest, res: Response) => {
    const domain = await getDomain(req.params.id);
    if (!domain || domain.userId !== req.user!.id) {
      return res.status(404).json({ error: 'not found' });
    }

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
  authenticateToken as any,
  async (req: AuthenticatedRequest, res: Response) => {
    const domain = await getDomain(req.params.id);
    if (!domain || domain.userId !== req.user!.id) {
      return res.status(404).json({ error: 'not found' });
    }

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
// trend and delta endpoints.
async function issueCountsForRun(
  runId: string,
  runStatus: string,
  sections: SectionSnapshot[] | null,
): Promise<{ totalIssues: number; byMetric: Record<string, number>; extrapolated: boolean }> {
  const cached = getCachedIssueCounts(runId);
  if (cached) return cached;

  const pages = await db
    .select()
    .from(siteAnalysisPages)
    .where(eq(siteAnalysisPages.siteAnalysisId, runId));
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
  if (runStatus === 'complete') setCachedIssueCounts(runId, counts);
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
      ? await db.select().from(analysisReports).where(inArray(analysisReports.id, reportIds))
      : [];
  const reportsById = new Map(reports.map((r) => [r.id, r]));
  return pages.map((p) => {
    const report = p.analysisReportId ? reportsById.get(p.analysisReportId) : null;
    const scores = (report?.finalScores ?? null) as { overall?: number } | null;
    return {
      url: p.url,
      reportId: p.analysisReportId ?? undefined,
      overall: typeof scores?.overall === 'number' ? scores.overall : null,
    };
  });
}

router.get(
  '/api/site-analyses/:id/delta',
  authenticateToken as any,
  async (req: AuthenticatedRequest, res: Response) => {
    const [sa] = await db.select().from(siteAnalyses).where(eq(siteAnalyses.id, req.params.id));
    if (!sa || sa.userId !== req.user!.id) {
      return res.status(404).json({ error: 'not found' });
    }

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

    const [currentPages, previousPages, currentIssues, previousIssues] = await Promise.all([
      pageScoresForRun(sa.id),
      pageScoresForRun(previousRun.id),
      issueCountsForRun(sa.id, sa.status, (sa.sections as SectionSnapshot[] | null) ?? null),
      issueCountsForRun(
        previousRun.id,
        previousRun.status,
        (previousRun.sections as SectionSnapshot[] | null) ?? null,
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
  authenticateToken as any,
  async (req: AuthenticatedRequest, res: Response) => {
    const [sa] = await db.select().from(siteAnalyses).where(eq(siteAnalyses.id, req.params.id));
    if (!sa || sa.userId !== req.user!.id) {
      return res.status(404).json({ error: 'not found' });
    }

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

router.get(
  '/api/site-analyses/:id/fix-plan',
  authenticateToken as any,
  async (req: AuthenticatedRequest, res: Response) => {
    const [sa] = await db.select().from(siteAnalyses).where(eq(siteAnalyses.id, req.params.id));
    if (!sa || sa.userId !== req.user!.id) {
      return res.status(404).json({ error: 'not found' });
    }

    const cached = getCachedFixPlan(sa.id);
    if (cached) return res.json({ fixPlan: cached });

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
    const fixPlan = buildFixPlan({
      issues,
      checks: (sa.siteChecks as SiteChecks | null) ?? null,
      sections: (sa.sections as SectionSnapshot[] | null) ?? null,
    });

    if (sa.status === 'complete') setCachedFixPlan(sa.id, fixPlan);
    return res.json({ fixPlan });
  },
);

const legacyCurateSchema = z.object({
  selectedUrls: z.array(z.string().url()).min(1),
});

const sectionCurateSchema = z.object({
  sections: z
    .array(
      z.object({
        signature: z.string().min(1).max(512),
        sampleSize: z.number().int().min(0).max(1000),
      }),
    )
    .min(1)
    .max(200),
  extraUrls: z.array(z.string().url()).max(500).optional(),
});

router.post(
  '/api/site-analyses/:id/curate',
  authenticateToken as any,
  async (req: AuthenticatedRequest, res: Response) => {
    const plan = req.user!.plan ?? 'free';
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
          req.user!.id,
          sectionParsed.data.sections,
          sectionParsed.data.extraUrls ?? [],
          planCap,
        );
      } else {
        await submitCuration(req.params.id, req.user!.id, legacyParsed.data!.selectedUrls, planCap);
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
    const [sa] = await db.select().from(siteAnalyses).where(eq(siteAnalyses.id, req.params.id));
    if (!sa || sa.userId !== req.user!.id) return res.status(404).json({ error: 'not found' });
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
    const [sa] = await db.select().from(siteAnalyses).where(eq(siteAnalyses.id, req.params.id));
    if (!sa || sa.userId !== req.user!.id) return res.status(404).json({ error: 'not found' });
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
    const [sa] = await db.select().from(siteAnalyses).where(eq(siteAnalyses.id, req.params.id));
    if (!sa || sa.userId !== req.user!.id) return res.status(404).end();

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

export default router;
