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
import rateLimit from 'express-rate-limit';
import { eq } from 'drizzle-orm';
import { requireScope, type ApiKeyAuthenticatedRequest } from '../middleware/apiKeyAuth';
import { storedApiKeyId } from '../services/apiKeyService';
import { OAUTH_DEFAULT_SITE_PAGES } from '@shared/oauthScopes';
import { apiResponse, apiError, apiRateLimited } from '../utils/apiResponse';
import {
  ensureDomainForUser,
  getDomain,
  listDomainsForUser,
  normalizeHostname,
  runVerification,
} from '../services/domainService';
import { findLatestCompleteRun, loadFixPlanForRun } from '../services/siteFixPlanLoader';
import { projectFixPlan } from '../services/findings/project';
import { withFindingState } from '../services/findings/store';
import { startDiscovery } from '../services/siteAnalysisService';
import { withKeyLock } from '../utils/keyedLock';
import {
  canStartSiteAnalysis,
  isApiCreditOverLimit,
  resolveEffectivePlan,
} from '../services/usageService';
import { getSiteAnalysisPageCap } from '@shared/plans';
import { getClientIp } from '../middleware/securityMiddleware';
import {
  bindingAllowsDomainId,
  bindingAllowsHost,
  boundNotFound,
  resolveBinding,
} from '../middleware/domainBinding';
import { z } from 'zod';
import { PgRateLimitStore } from '../middleware/pgRateLimitStore';
import { liveCheck, safeSitePath, NOT_LIVE } from '../services/liveCheck';
import { db } from '../db';
import { siteAnalyses } from '@shared/schemas/domains';

const router = Router();

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Runs ahead of a rate limiter keyed on the id, so a malformed id neither
 * spends budget nor creates a store entry.
 */
function requireUuidParam(req: ApiKeyAuthenticatedRequest, res: Response, next: () => void) {
  if (!UUID_REGEX.test(req.params.id)) {
    return apiError(res, 400, 'INVALID_ID', 'Invalid domain ID format');
  }
  next();
}

/**
 * `domain:read` is deliberately absent from DEFAULT_SCOPES: site-wide data is
 * a wider grant than a single report, and existing keys must not gain it
 * silently. Owners opt in when they create the key.
 */
const DOMAIN_READ = 'domain:read';

/**
 * Adding a site and proving it is yours change the account, so they are a
 * separate grant from reading. Off by default; the WordPress plugin asks for it.
 */
const DOMAIN_WRITE = 'domain:write';

/**
 * Starting a run spends credits, one per page, with nobody watching. That is a
 * wider grant again than reading site data, so it is its own scope and also
 * absent from DEFAULT_SCOPES.
 */
const SITE_ANALYZE = 'site:analyze';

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
      const binding = await resolveBinding(req);
      const all = await listDomainsForUser(req.user!.id);
      // A one-site credential sees its own site and none of the account's others.
      const domains = all.filter((d) => bindingAllowsDomainId(binding, d.id));
      return apiResponse(res, 200, { domains: domains.map(publicDomain) });
    } catch (error: any) {
      console.error('API v1 list domains error:', error?.message || error);
      return apiError(res, 500, 'INTERNAL_ERROR', 'Failed to list domains');
    }
  },
);

// ── POST /domains ─────────────────────────────────────────────────────────

const addDomainSchema = z.object({
  hostname: z.string().min(1).max(253),
  displayName: z.string().trim().max(120).optional(),
});

router.post(
  '/domains',
  requireScope(DOMAIN_WRITE),
  async (req: ApiKeyAuthenticatedRequest, res: Response) => {
    const parsed = addDomainSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return apiError(
        res,
        400,
        'VALIDATION_ERROR',
        parsed.error.issues[0]?.message || 'Invalid request body',
      );
    }
    let host: string;
    try {
      host = normalizeHostname(parsed.data.hostname);
    } catch {
      return apiError(res, 400, 'VALIDATION_ERROR', 'That hostname is not valid.');
    }
    try {
      // A one-site credential may only add its own hostname.
      if (!bindingAllowsHost(await resolveBinding(req), host)) return boundNotFound(res);

      const plan = resolveEffectivePlan((req.user as any)?.plan, req.user!.role);
      const result = await ensureDomainForUser({
        userId: req.user!.id,
        plan,
        hostname: host,
        displayName: parsed.data.displayName ?? null,
      });
      if (!result.ok) {
        if (result.reason === 'limit_reached') {
          return apiError(
            res,
            402,
            'DOMAIN_LIMIT_REACHED',
            `Your ${result.plan} plan has no free site slot. Upgrade at https://genready.ai/pricing.`,
            { plan: result.plan },
          );
        }
        if (result.reason === 'verified_elsewhere') {
          return apiError(
            res,
            409,
            'VERIFIED_ELSEWHERE',
            'This site is connected to another GenReady account.',
          );
        }
        return apiError(res, 400, 'VALIDATION_ERROR', 'That hostname is not valid.');
      }
      // The token is the secret the owner puts on the site to prove control.
      // Only the caller that just added the site gets it; listings never do.
      return apiResponse(res, result.created ? 201 : 200, {
        domain: {
          ...publicDomain(result.domain),
          verificationToken: result.domain.verificationToken,
        },
      });
    } catch (error: any) {
      console.error('API v1 add domain error:', error?.message || error);
      return apiError(res, 500, 'INTERNAL_ERROR', 'Failed to add the site');
    }
  },
);

// ── POST /domains/:id/verify ──────────────────────────────────────────────

/**
 * Each check fetches the site's home page, so it is capped per user and
 * domain. Keying on the id alone would let any key holder use up the budget of
 * a domain id that is not theirs.
 */
const verifyLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) =>
    `verify:${(req as ApiKeyAuthenticatedRequest).user?.id ?? 'anon'}:${req.params.id}`,
  handler: (req, res) =>
    apiRateLimited(req, res, 'Too many verification checks. Try again in an hour.', 3600),
});

router.post(
  '/domains/:id/verify',
  requireScope(DOMAIN_WRITE),
  requireUuidParam,
  verifyLimiter,
  async (req: ApiKeyAuthenticatedRequest, res: Response) => {
    const { id } = req.params;
    const parsed = z.object({ method: z.literal('meta') }).safeParse(req.body ?? {});
    if (!parsed.success) return apiError(res, 400, 'VALIDATION_ERROR', 'method must be "meta"');
    try {
      const binding = await resolveBinding(req);
      if (!bindingAllowsDomainId(binding, id)) return boundNotFound(res, 'Domain not found');

      const domain = await getDomain(id);
      if (!domain || domain.userId !== req.user!.id) {
        return apiError(res, 404, 'NOT_FOUND', 'Domain not found');
      }
      // A verified site stays verified: a failed meta check (cached home page)
      // must not unverify it or switch its method from dns.
      if (domain.verificationStatus === 'verified') {
        return apiResponse(res, 200, {
          verified: true,
          detail: `${domain.hostname} is already verified.`,
        });
      }
      // A plugin site keeps the method wordpress: it reads the same meta tag,
      // also on www. when the bare host does not load (spec 8.4).
      const method = domain.verificationMethod === 'wordpress' ? 'wordpress' : 'meta';
      const result = await runVerification(domain, method);
      return apiResponse(res, 200, {
        verified: result.status === 'verified',
        detail: result.detail,
      });
    } catch (error: any) {
      console.error('API v1 verify domain error:', error?.message || error);
      return apiError(res, 500, 'INTERNAL_ERROR', 'Verification failed. Try again.');
    }
  },
);

// ── POST /domains/:id/live-check ──────────────────────────────────────────

/**
 * Each check fetches a page from the site. Keyed on user and domain, like the
 * verify limiter, and shared across processes through the database. It runs
 * after the id and body checks, so malformed requests do not count.
 */
const liveLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  store: new PgRateLimitStore('live'),
  keyGenerator: (req) =>
    `live:${(req as ApiKeyAuthenticatedRequest).user?.id ?? 'anon'}:${req.params.id}`,
  handler: (req, res) =>
    apiRateLimited(req, res, 'Too many live checks. Try again in an hour.', 3600),
});

const liveSchema = z.object({
  path: z.string().max(2048),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
});

/** Validates the body and leaves the safe path on `res.locals`. */
function validateLiveBody(req: ApiKeyAuthenticatedRequest, res: Response, next: () => void) {
  const parsed = liveSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    return apiError(res, 400, 'VALIDATION_ERROR', 'path and sha256 are required');
  }
  const path = safeSitePath(parsed.data.path);
  if (!path) return apiError(res, 400, 'VALIDATION_ERROR', 'path must stay on the site');
  res.locals.livePath = path;
  res.locals.liveSha256 = parsed.data.sha256;
  next();
}

router.post(
  '/domains/:id/live-check',
  requireScope(DOMAIN_READ),
  requireUuidParam,
  validateLiveBody,
  liveLimiter,
  async (req: ApiKeyAuthenticatedRequest, res: Response) => {
    const { id } = req.params;
    try {
      const binding = await resolveBinding(req);
      // The route's own 404, word for word, so a bound credential cannot tell
      // another site of the account from a missing one.
      if (!bindingAllowsDomainId(binding, id)) return boundNotFound(res, 'Domain not found');

      const domain = await getDomain(id);
      if (!domain || domain.userId !== req.user!.id) {
        return apiError(res, 404, 'NOT_FOUND', 'Domain not found');
      }
      if (domain.verificationStatus !== 'verified') {
        return apiError(res, 409, 'NOT_VERIFIED', 'Verify this site first.');
      }
      try {
        return apiResponse(
          res,
          200,
          await liveCheck(
            originOfHostname(domain.hostname),
            res.locals.livePath,
            res.locals.liveSha256,
          ),
        );
      } catch {
        // Unreachable, refused by the SSRF guard, or timed out: "not live".
        // The error text stays out of the answer.
        return apiResponse(res, 200, NOT_LIVE);
      }
    } catch (error: any) {
      console.error('API v1 live check error:', error?.message || error);
      return apiError(res, 500, 'INTERNAL_ERROR', 'Live check failed. Try again.');
    }
  },
);

// ── POST /domains/:id/site-analyses ───────────────────────────────────────

/**
 * `mode` is an enum of one on purpose. A run started over the API has no
 * person to curate it, so `auto` is the only thing that can happen; naming it
 * leaves room for other modes without changing the shape of the request.
 */
const startSiteAnalysisSchema = z.object({
  seedUrls: z.array(z.string().url()).max(200).optional(),
  curation: z
    .object({
      mode: z.literal('auto'),
      include: z.array(z.string().min(1).max(2048)).max(50).optional(),
      exclude: z.array(z.string().min(1).max(2048)).max(50).optional(),
      maxPages: z.number().int().min(1).max(1000).optional(),
    })
    .optional(),
});

router.post(
  '/domains/:id/site-analyses',
  requireScope(SITE_ANALYZE),
  async (req: ApiKeyAuthenticatedRequest, res: Response) => {
    const { id } = req.params;
    if (!UUID_REGEX.test(id)) {
      return apiError(res, 400, 'INVALID_ID', 'Invalid domain ID format');
    }

    const parsed = startSiteAnalysisSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return apiError(
        res,
        400,
        'VALIDATION_ERROR',
        parsed.error.issues[0]?.message || 'Invalid request body',
      );
    }

    try {
      const binding = await resolveBinding(req);
      if (!bindingAllowsDomainId(binding, id)) return boundNotFound(res, 'Domain not found');

      const domain = await getDomain(id);
      if (!domain || domain.userId !== req.user!.id) {
        return apiError(res, 404, 'NOT_FOUND', 'Domain not found');
      }

      const plan = resolveEffectivePlan((req.user as any)?.plan, req.user!.role);
      // Each page uses a credit, so refuse here rather than start a run that
      // can scan nothing. The run itself caps its pages at the credits left.
      const credits = await isApiCreditOverLimit(plan, req.user!.id);
      if (credits.overLimit) {
        return apiError(
          res,
          402,
          'CREDITS_EXHAUSTED',
          'No API credits left for this billing period. A site analysis uses one credit per page scanned. Upgrade at https://genready.ai/pricing.',
          { used: credits.usage.used, limit: credits.usage.limit },
        );
      }
      // The limit check and the run insert run under one lock, so a parallel
      // burst cannot pass the weekly limit (security audit run-3).
      const start = await withKeyLock(`site-analysis:${req.user!.id}`, async () => {
        const gate = await canStartSiteAnalysis({
          userId: req.user!.id,
          plan,
          domainId: domain.id,
        });
        if (!gate.allowed) return { gate };
        const started = await startDiscovery(req.user!.id, domain.id, {
          seedUrls: parsed.data.seedUrls,
          apiKeyId: storedApiKeyId(req.apiKey),
          // Default to auto: a caller who reached this endpoint has no dashboard
          // session to finish the job in. An OAuth-connected app got this scope
          // in the same click as "connect", so its runs start small unless the
          // caller asks for more.
          autoCuration: {
            ...(parsed.data.curation ?? { mode: 'auto' as const }),
            ...(req.apiKey?.kind === 'oauth' && parsed.data.curation?.maxPages === undefined
              ? { maxPages: OAUTH_DEFAULT_SITE_PAGES }
              : {}),
          },
        });
        return { gate, started };
      });
      const { gate } = start;
      if (!start.started) {
        return apiError(
          res,
          429,
          'SITE_ANALYSIS_LIMIT',
          gate.reason === 'plan_does_not_include_site_analysis'
            ? 'Site analysis is included with Pro and Agency. Upgrade at https://genready.ai/pricing.'
            : `This domain was analyzed too recently. Next run available ${gate.nextAvailable ?? 'later'}.`,
        );
      }

      const { siteAnalysisId } = start.started;

      // 202, because discovery has only just started. The run curates itself
      // and begins scanning without another call.
      return apiResponse(res, 202, {
        siteAnalysisId,
        domainId: domain.id,
        status: 'discovering',
        pageCapForPlan: getSiteAnalysisPageCap(plan),
        note: 'Each page scanned uses one API credit. Poll GET /site-analyses/:id/fix-plan, or subscribe to the finding.regressed webhook.',
      });
    } catch (error: any) {
      console.error('API v1 start site analysis error:', error?.message || error);
      return apiError(res, 500, 'INTERNAL_ERROR', 'Failed to start site analysis');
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
      const binding = await resolveBinding(req);
      if (!bindingAllowsDomainId(binding, id)) return boundNotFound(res, 'Domain not found');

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
      const binding = await resolveBinding(req);
      if (!bindingAllowsDomainId(binding, run.domainId)) {
        return boundNotFound(res, 'Site analysis not found');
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
