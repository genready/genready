/**
 * Generated files an agent can commit.
 *
 *   GET /api/v1/artifacts/:kind?reportId= | ?domainId=
 *   kinds: robots_txt, llms_txt, jsonld
 *
 * The generators refuse to invent facts (see services/findings/artifacts.ts);
 * this route's job is to gather only what we actually measured and hand it
 * over. Anything unmeasured reaches the caller as a TODO, not a guess.
 *
 * Mounted on the /api/v1 router, so it inherits API key auth, the rate limiter
 * and usage logging by placement.
 */
import { Router, type Response } from 'express';
import { z } from 'zod';
import { requireScope, type ApiKeyAuthenticatedRequest } from '../middleware/apiKeyAuth';
import { apiResponse, apiError } from '../utils/apiResponse';
import { storage } from '../storage';
import { getDomain } from '../services/domainService';
import { findLatestCompleteRun, loadRunPages } from '../services/siteFixPlanLoader';
import { AI_CRAWLERS, type GeneratedArtifact } from '../services/findings/artifacts';
import {
  botsForReport,
  buildJsonLdArtifact,
  buildRobotsArtifact,
  buildSinglePageLlmsArtifact,
  buildSiteLlmsArtifact,
  flaggedBotsForReport,
  originOf,
  pagePathFor,
} from '../services/findings/reportArtifacts';
import { resolveEffectivePlan } from '../services/usageService';
import { getEntitlements } from '@shared/plans';
import { getClientIp } from '../middleware/securityMiddleware';
import {
  bindingAllowsDomainId,
  bindingAllowsHost,
  boundNotFound,
  hostOf,
  resolveBinding,
} from '../middleware/domainBinding';

const router = Router();

const REPORT_READ = 'report:read';
/** The entitlement this was always named for: generated llms.txt / robots.txt / JSON-LD. */
const ARTIFACT_FEATURE = 'report.fixArtifacts' as const;

const ARTIFACT_KINDS = ['robots_txt', 'llms_txt', 'jsonld'] as const;
type ArtifactKind = (typeof ARTIFACT_KINDS)[number];

const querySchema = z
  .object({
    reportId: z.string().uuid().optional(),
    domainId: z.string().uuid().optional(),
  })
  .refine((q) => [q.reportId, q.domainId].filter(Boolean).length === 1, {
    message: 'Pass exactly one of reportId or domainId',
  });

router.get(
  '/artifacts/:kind',
  requireScope(REPORT_READ),
  async (req: ApiKeyAuthenticatedRequest, res: Response) => {
    const kind = req.params.kind as ArtifactKind;
    if (!ARTIFACT_KINDS.includes(kind)) {
      return apiError(
        res,
        400,
        'INVALID_KIND',
        `Unknown artifact kind. Try one of: ${ARTIFACT_KINDS.join(', ')}`,
      );
    }

    const parsed = querySchema.safeParse(req.query);
    if (!parsed.success) {
      return apiError(
        res,
        400,
        'VALIDATION_ERROR',
        parsed.error.issues[0]?.message || 'Invalid query',
      );
    }

    try {
      const plan = resolveEffectivePlan((req.user as any)?.plan, req.user!.role);
      if (!getEntitlements(plan).has(ARTIFACT_FEATURE)) {
        return apiError(
          res,
          402,
          'UPGRADE_REQUIRED',
          'Generated files are included with Pro and Agency. Upgrade at https://genready.ai/pricing.',
        );
      }

      const { reportId, domainId } = parsed.data;
      const binding = await resolveBinding(req);
      let artifact: GeneratedArtifact;

      if (reportId) {
        const report = await storage.getAnalysisReport(reportId, {
          userId: req.user!.id,
          role: req.user!.role,
        });
        if (!report || report.userId !== req.user!.id) {
          return apiError(res, 404, 'NOT_FOUND', 'Report not found');
        }
        if (!bindingAllowsHost(binding, hostOf(report.url))) {
          return boundNotFound(res, 'Report not found');
        }

        const origin = originOf(report.url);
        if (!origin) return apiError(res, 400, 'INVALID_URL', 'That report has no usable URL');

        if (kind === 'robots_txt') {
          // Same inputs as the web report, so both produce the same file.
          artifact = await buildRobotsArtifact(
            origin,
            botsForReport(report),
            'api',
            flaggedBotsForReport(report),
            pagePathFor(report),
          );
        } else if (kind === 'jsonld') {
          artifact = buildJsonLdArtifact(report);
        } else {
          artifact = buildSinglePageLlmsArtifact(origin);
        }
      } else {
        if (!bindingAllowsDomainId(binding, domainId!)) {
          return boundNotFound(res, 'Domain not found');
        }
        const domain = await getDomain(domainId!);
        if (!domain || domain.userId !== req.user!.id) {
          return apiError(res, 404, 'NOT_FOUND', 'Domain not found');
        }
        const origin = `https://${domain.hostname}`;

        if (kind === 'robots_txt') {
          artifact = await buildRobotsArtifact(origin, AI_CRAWLERS, 'api');
        } else if (kind === 'jsonld') {
          return apiError(
            res,
            400,
            'INVALID_KIND',
            'JSON-LD is generated per page. Pass reportId instead.',
          );
        } else {
          const run = await findLatestCompleteRun(domain.id);
          const pages = run ? await loadRunPages(run.id) : [];
          artifact = buildSiteLlmsArtifact(domain.hostname, pages);
        }
      }

      return apiResponse(res, 200, artifact);
    } catch (error: any) {
      console.error('API v1 artifact error:', error?.message || error);
      return apiError(res, 500, 'INTERNAL_ERROR', 'Failed to generate the artifact');
    }
  },
);

export default router;
