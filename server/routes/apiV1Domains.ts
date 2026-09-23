/**
 * Site-scoped endpoints on the versioned API.
 *
 * Design: docs/superpowers/specs/2026-08-31-fix-plan-api-v1-design.md
 *
 * These live in their own module rather than in apiV1.ts because they are a
 * different resource with a different scope; apiV1.ts is already 1k lines of
 * report and webhook handling. They are mounted onto that router, so they
 * inherit its apiKeyAuth, rate limiter and usage logging by placement - do
 * not mount this anywhere ahead of those.
 *
 * Deviation from the spec's § 4.3: the spec proposed a `{success, data,
 * error}` envelope on the grounds that no current surface follows the repo
 * convention. That was wrong about /api/v1 - every route there already
 * answers through `apiResponse`, which is a consistent `{data, error, meta}`
 * envelope carrying the request id. Adding `success` here would have put a
 * third shape on one router to fix an inconsistency that did not exist, so
 * these use `apiResponse` like their neighbours.
 */
import { Router, type Response } from 'express';
import { eq } from 'drizzle-orm';
import { requireScope, type ApiKeyAuthenticatedRequest } from '../middleware/apiKeyAuth';
import { apiResponse, apiError } from '../utils/apiResponse';
import { getDomain, listDomainsForUser } from '../services/domainService';
import { findLatestCompleteRun, loadFixPlanForRun } from '../services/siteFixPlanLoader';
import { projectFixPlan } from '../services/findings/project';
import { withFindingState } from '../services/findings/store';
import { db } from '../db';
import { siteAnalyses } from '@shared/schemas/domains';

const router = Router();

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * `domain:read` is deliberately absent from DEFAULT_SCOPES: site-wide data is
 * a wider grant than a single report, and existing keys must not gain it
 * silently. Owners opt in when they create the key.
 */
const DOMAIN_READ = 'domain:read';

/** Domains are stored as bare hostnames; findings are keyed by origin. */
function originOfHostname(hostname: string): string {
  return `https://${hostname}`;
}

/** Everything a caller needs to address a domain, and nothing more. */
function publicDomain(d: {
  id: string;
  hostname: string;
  displayName: string | null;
  verificationStatus: string;
  createdAt: Date;
}) {
  return {
    id: d.id,
    hostname: d.hostname,
    displayName: d.displayName,
    verificationStatus: d.verificationStatus,
    createdAt: d.createdAt,
    fixPlanUrl: `/api/v1/domains/${d.id}/fix-plan`,
  };
}

// ── GET /domains ──────────────────────────────────────────────────────────

router.get(
  '/domains',
  requireScope(DOMAIN_READ),
  async (req: ApiKeyAuthenticatedRequest, res: Response) => {
    try {
      const domains = await listDomainsForUser(req.user!.id);
      return apiResponse(res, 200, { domains: domains.map(publicDomain) });
    } catch (error: any) {
      console.error('API v1 list domains error:', error?.message || error);
      return apiError(res, 500, 'INTERNAL_ERROR', 'Failed to list domains');
    }
  },
);

// ── GET /domains/:id/fix-plan ─────────────────────────────────────────────

router.get(
  '/domains/:id/fix-plan',
  requireScope(DOMAIN_READ),
  async (req: ApiKeyAuthenticatedRequest, res: Response) => {
    const { id } = req.params;
    if (!UUID_REGEX.test(id)) {
      return apiError(res, 400, 'INVALID_ID', 'Invalid domain ID format');
    }

    try {
      const domain = await getDomain(id);
      // Ownership mismatch answers exactly like a missing id. A 403 would
      // tell an unauthorized caller that the domain exists.
      if (!domain || domain.userId !== req.user!.id) {
        return apiError(res, 404, 'NOT_FOUND', 'Domain not found');
      }

      const run = await findLatestCompleteRun(domain.id);
      if (!run) {
        return apiError(
          res,
          404,
          'NOT_FOUND',
          'No completed site analysis for this domain. Run one from the dashboard first.',
        );
      }

      const plan = await loadFixPlanForRun(run);
      return apiResponse(
        res,
        200,
        await withFindingState(req.user!.id, {
          domainId: domain.id,
          siteAnalysisId: run.id,
          generatedAt: plan.generatedAt,
          actions: plan.actions,
          findings: projectFixPlan(plan.actions, { origin: originOfHostname(domain.hostname) }),
        }),
      );
    } catch (error: any) {
      console.error('API v1 domain fix-plan error:', error?.message || error);
      return apiError(res, 500, 'INTERNAL_ERROR', 'Failed to build fix plan');
    }
  },
);

// ── GET /site-analyses/:id/fix-plan ───────────────────────────────────────

router.get(
  '/site-analyses/:id/fix-plan',
  requireScope(DOMAIN_READ),
  async (req: ApiKeyAuthenticatedRequest, res: Response) => {
    const { id } = req.params;
    if (!UUID_REGEX.test(id)) {
      return apiError(res, 400, 'INVALID_ID', 'Invalid site analysis ID format');
    }

    try {
      const [run] = await db.select().from(siteAnalyses).where(eq(siteAnalyses.id, id));
      if (!run || run.userId !== req.user!.id) {
        return apiError(res, 404, 'NOT_FOUND', 'Site analysis not found');
      }

      const plan = await loadFixPlanForRun(run);
      const domain = await getDomain(run.domainId);
      return apiResponse(
        res,
        200,
        await withFindingState(req.user!.id, {
          domainId: run.domainId,
          siteAnalysisId: run.id,
          generatedAt: plan.generatedAt,
          actions: plan.actions,
          findings: domain
            ? projectFixPlan(plan.actions, { origin: originOfHostname(domain.hostname) })
            : [],
        }),
      );
    } catch (error: any) {
      console.error('API v1 site-analysis fix-plan error:', error?.message || error);
      return apiError(res, 500, 'INTERNAL_ERROR', 'Failed to build fix plan');
    }
  },
);

export default router;
