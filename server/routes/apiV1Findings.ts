/**
 * Verifying fixes, the cheap half of the scan -> fix -> verify loop.
 *
 *   POST /api/v1/findings/verify   re-check findings with one fetch each
 *
 * The caller names a report, a domain or a site analysis. The findings and
 * their assertions are then derived HERE, from our own stored analysis, and
 * never taken from the request body: a caller must not be able to hand us a
 * list of URLs to go and fetch.
 *
 * Mounted on the /api/v1 router, so it inherits API key auth, the rate limiter
 * and usage logging by placement.
 */
import { Router, type Response } from 'express';
import { z } from 'zod';
import { limitedList } from '@shared/limitedList';
import { requireScope, type ApiKeyAuthenticatedRequest } from '../middleware/apiKeyAuth';
import { storedApiKeyId } from '../services/apiKeyService';
import { apiResponse, apiError } from '../utils/apiResponse';
import { storage } from '../storage';
import { transformReportForApi } from '../utils/apiResponseTransformer';
import { getDomain } from '../services/domainService';
import {
  findLatestCompleteRun,
  findRunById,
  loadFixPlanForRun,
  loadRunPageUrls,
} from '../services/siteFixPlanLoader';
import { projectFixPlan } from '../services/findings/project';
import { verifyFindings, type FindingVerification } from '../services/findings/verifyService';
import { AI_ACCESS_RULE } from '@shared/findings/rules';
import { applyVerification, setFindingStatus } from '../services/findings/store';
import { findScoredContent } from '../services/findings/scoredContent';
import { countVerifyChecksToday } from '../services/usageService';
import { getEntitlements } from '@shared/plans';
import { getClientIp } from '../middleware/securityMiddleware';
import type { Finding } from '@shared/findings/contract';
import {
  bindingAllowsDomainId,
  bindingAllowsHost,
  bindingAllowsOwnerKey,
  hostOf,
  resolveBinding,
  type Binding,
} from '../middleware/domainBinding';
import { pricingHint } from '../utils/pricingHint';

const router = Router();

/** Verification reads the same data as the artifact it checks. */
const REPORT_READ = 'report:read';

/**
 * Included with paid plans. `monitoring.fixVerification` already existed
 * as an entitlement with nothing behind it; this is what it was named for.
 */
const VERIFY_FEATURE = 'monitoring.fixVerification' as const;

/** Per user per UTC day. Each check is a handful of fetches of their own site. */
const VERIFY_CHECKS_PER_DAY = 500;

const verifyRequestSchema = z
  .object({
    reportId: z.string().uuid().optional(),
    domainId: z.string().uuid().optional(),
    siteAnalysisId: z.string().uuid().optional(),
    findingIds: limitedList(z.array(z.string().min(1).max(200)), 100).optional(),
  })
  .refine(
    (body) => [body.reportId, body.domainId, body.siteAnalysisId].filter(Boolean).length === 1,
    {
      message: 'Name exactly one of reportId, domainId or siteAnalysisId',
    },
  );

async function findingsForReport(
  req: ApiKeyAuthenticatedRequest,
  reportId: string,
  binding: Binding,
): Promise<{ findings: Finding[]; baselineHash: string | null } | null> {
  const report = await storage.getAnalysisReport(reportId, {
    userId: req.account!.ownerId,
    role: req.user!.role,
  });
  // Ownership mismatch answers exactly like a missing id, so an unauthorized
  // caller cannot learn that the report exists.
  if (!report || report.userId !== req.account!.ownerId) return null;
  // A one-site credential gets the same answer for another site's report.
  if (!bindingAllowsHost(binding, hostOf(report.url))) return null;

  const scope = ((report.finalScores as any)?.apiScope ?? 'full') as
    'full' | 'content' | 'crawlability';
  const transformed = transformReportForApi(report, scope) as { findings?: Finding[] };
  // The hash of the content this scan scored. A scored finding is answered by
  // comparing the page against it, with no model and no credit.
  return { findings: transformed.findings ?? [], baselineHash: report.contentHash ?? null };
}

async function findingsForSite(
  req: ApiKeyAuthenticatedRequest,
  target: { domainId?: string; siteAnalysisId?: string },
  binding: Binding,
): Promise<{ findings: Finding[]; runId: string } | null> {
  const run = target.siteAnalysisId
    ? await loadRunById(req, target.siteAnalysisId, binding)
    : await loadLatestRun(req, target.domainId!, binding);
  if (!run) return null;

  const plan = await loadFixPlanForRun(run.run);
  const findings = projectFixPlan(plan.actions, { origin: `https://${run.hostname}` });
  return { findings, runId: run.run.id };
}

async function loadLatestRun(req: ApiKeyAuthenticatedRequest, domainId: string, binding: Binding) {
  if (!bindingAllowsDomainId(binding, domainId)) return null;
  const domain = await getDomain(domainId);
  if (!domain || domain.userId !== req.account!.ownerId) return null;

  const run = await findLatestCompleteRun(domain.id);
  return run ? { run, hostname: domain.hostname } : null;
}

async function loadRunById(
  req: ApiKeyAuthenticatedRequest,
  siteAnalysisId: string,
  binding: Binding,
) {
  const run = await findRunById(siteAnalysisId);
  if (!run || run.userId !== req.account!.ownerId) return null;
  if (!bindingAllowsDomainId(binding, run.domainId)) return null;

  const domain = await getDomain(run.domainId);
  if (!domain || domain.userId !== req.account!.ownerId) return null;
  return { run, hostname: domain.hostname };
}

router.post(
  '/findings/verify',
  requireScope(REPORT_READ),
  async (req: ApiKeyAuthenticatedRequest, res: Response) => {
    const parsed = verifyRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return apiError(
        res,
        400,
        'VALIDATION_ERROR',
        parsed.error.issues[0]?.message || 'Invalid request body',
      );
    }

    try {
      const plan = req.account!.plan;
      if (!getEntitlements(plan).has(VERIFY_FEATURE)) {
        return apiError(
          res,
          402,
          'UPGRADE_REQUIRED',
          `Fix verification is included with paid plans.${pricingHint(
            'Upgrade at',
            ', or re-run analyze_website to re-check a page (that uses one credit).',
          )}`,
        );
      }

      const used = await countVerifyChecksToday(req.account!.ownerId);
      if (used >= VERIFY_CHECKS_PER_DAY) {
        return apiError(
          res,
          429,
          'VERIFY_LIMIT_REACHED',
          `Daily verification limit reached (${VERIFY_CHECKS_PER_DAY}). It resets at 00:00 UTC.`,
        );
      }

      const { reportId, domainId, siteAnalysisId, findingIds } = parsed.data;
      const binding = await resolveBinding(req);
      const fromReport = reportId ? await findingsForReport(req, reportId, binding) : null;
      const fromSite = reportId
        ? null
        : await findingsForSite(req, { domainId, siteAnalysisId }, binding);
      const all = (fromReport ?? fromSite)?.findings;

      if (!all) {
        return apiError(res, 404, 'NOT_FOUND', 'No such report or domain');
      }

      const wanted = findingIds?.length
        ? all.filter((finding) => findingIds.includes(finding.id))
        : all;

      const needsSitePages = fromSite && wanted.some((f) => f.ruleId === AI_ACCESS_RULE);
      const results = await verifyFindings(wanted, {
        sitePages: needsSitePages ? await loadRunPageUrls(fromSite.runId) : [],
        baselineHash: fromReport?.baselineHash ?? null,
        lookupScoredContent: (url, contentHash) =>
          findScoredContent(req.account!.ownerId, url, contentHash),
      });
      const summary = {
        verified: results.filter((r) => r.status === 'verified').length,
        stillFailing: results.filter((r) => r.status === 'still_failing').length,
        unverifiable: results.filter((r) => r.status === 'unverifiable').length,
      };

      // Remember what this proved, so the next session starts where this one
      // finished. Nothing here may fail the answer the caller is waiting for.
      // A site can have two findings with one id (its robots.txt block, seen by
      // the site check and by the pages): it is fixed only when both are.
      const fingerprintById = new Map(wanted.map((f) => [f.id, f.fingerprint]));
      const statuses = new Map<string, FindingVerification['status'][]>();
      for (const { findingId, status } of results) {
        const fp = fingerprintById.get(findingId);
        if (fp) statuses.set(fp, [...(statuses.get(fp) ?? []), status]);
      }
      const fingerprintsWhere = (test: (all: FindingVerification['status'][]) => boolean) =>
        [...statuses].flatMap(([fp, all]) => (test(all) ? [fp] : []));

      try {
        await applyVerification({
          userId: req.account!.ownerId,
          verified: fingerprintsWhere((all) => all.every((s) => s === 'verified')),
          stillFailing: fingerprintsWhere((all) => all.includes('still_failing')),
        });
      } catch (err: any) {
        console.error('API v1 findings verify: could not store state:', err?.message || err);
      }

      return apiResponse(res, 200, {
        checkedAt: new Date().toISOString(),
        summary,
        results,
      });
    } catch (error: any) {
      console.error('API v1 findings verify error:', error?.message || error);
      return apiError(res, 500, 'INTERNAL_ERROR', 'Failed to verify findings');
    }
  },
);

// ── PATCH /findings/:id ───────────────────────────────────────────────────

/**
 * `verified` is deliberately absent: it is earned by verification, not
 * asserted. An agent that could declare its own work verified would make the
 * whole status worthless.
 */
const statusSchema = z.enum(['open', 'fixed_pending', 'ignored']);

const patchSchema = z
  .object({
    status: statusSchema,
    reason: z.string().trim().min(1).max(500).optional(),
    ignoredUntil: z.string().datetime().optional(),
  })
  .refine((body) => body.status !== 'ignored' || Boolean(body.reason), {
    message: 'Ignoring a finding needs a reason, so the next session knows why',
  });

router.patch(
  '/findings/:id',
  requireScope(REPORT_READ),
  async (req: ApiKeyAuthenticatedRequest, res: Response) => {
    const parsed = patchSchema.safeParse(req.body);
    if (!parsed.success) {
      const message = parsed.error.issues[0]?.message || 'Invalid request body';
      return apiError(
        res,
        400,
        'VALIDATION_ERROR',
        message.includes('Invalid enum value') || message.includes('Invalid option')
          ? 'status must be open, fixed_pending or ignored. verified is earned by calling POST /findings/verify after deploying.'
          : message,
      );
    }

    try {
      const { status, reason, ignoredUntil } = parsed.data;
      const binding = await resolveBinding(req);
      const updated = await setFindingStatus({
        userId: req.account!.ownerId,
        findingId: req.params.id,
        status,
        reason,
        ignoredUntil: ignoredUntil ? new Date(ignoredUntil) : null,
        apiKeyId: storedApiKeyId(req.apiKey),
        // A one-site credential can only touch findings about its own site; any
        // other finding reads as one that does not exist.
        allow: binding.domainId ? (row) => bindingAllowsOwnerKey(binding, row.ownerKey) : undefined,
      });

      if (!updated) {
        return apiError(
          res,
          404,
          'NOT_FOUND',
          'No such finding. Ids come from the findings on a report, and a finding is stored the first time a scan sees it.',
        );
      }

      return apiResponse(res, 200, {
        id: `${updated.ruleId}~${updated.fingerprint.slice(4, 20)}`,
        ruleId: updated.ruleId,
        status: updated.status,
        reason: updated.reason,
        ignoredUntil: updated.ignoredUntil?.toISOString() ?? null,
        updatedAt: updated.updatedAt.toISOString(),
      });
    } catch (error: any) {
      console.error('API v1 finding update error:', error?.message || error);
      return apiError(res, 500, 'INTERNAL_ERROR', 'Failed to update the finding');
    }
  },
);

export default router;
