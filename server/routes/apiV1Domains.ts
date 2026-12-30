/**
 * Site-scoped endpoints on the versioned API.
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
import { and, desc, eq, ne } from 'drizzle-orm';
import { clientOfDomains } from '../ee/clients';
import { requireScope, type ApiKeyAuthenticatedRequest } from '../middleware/apiKeyAuth';
import { storedApiKeyId } from '../services/apiKeyService';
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
import { cloudflareAfterDomainVerified } from '../jobs/cloudflareSync';
import { refreshAfterDomainAdded } from '../services/searchConsole/connections';
import { canStartSiteAnalysis } from '../services/usageService';
import {
  MAX_SITE_ANALYSIS_PAGES,
  planDisplayName,
  getSiteAnalysisPageCap,
  trialCapText,
} from '@shared/plans';
import {
  ROBOTS_BLOCKED_MESSAGE,
  ROBOTS_UNCHECKED_MESSAGE,
  SITEMAP_BLOCKED_MESSAGE,
} from '../utils/crawlerRobots';
import { getClientIp } from '../middleware/securityMiddleware';
import { SITE_PAUSED_CODE, SITE_PAUSED_MESSAGE } from '../utils/sitePaused';
import {
  bindingAllowsDomainId,
  bindingAllowsHost,
  boundNotFound,
  resolveBinding,
} from '../middleware/domainBinding';
import { z } from 'zod';
import { limitedList } from '@shared/limitedList';
import { PgRateLimitStore } from '../middleware/pgRateLimitStore';
import { liveCheck, safeSitePath, NOT_LIVE } from '../services/liveCheck';
import { db } from '../db';
import { ownText } from '@shared/planSentences';
import { NO_PAGE_SCANNED_MESSAGE } from '@shared/scanResult';
import { isCheckError, type SiteChecks } from '@shared/siteChecks';
import { siteAnalyses } from '@shared/schemas/domains';
import { pricingHint } from '../utils/pricingHint';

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
 * Starting a run uses the site's weekly analysis, with nobody watching. That
 * is a wider grant again than reading site data, so it is its own scope and
 * also absent from DEFAULT_SCOPES.
 */
const SITE_ANALYZE = 'site:analyze';

/** Domains are stored as bare hostnames; findings are keyed by origin. */
function originOfHostname(hostname: string): string {
  return `https://${hostname}`;
}

/** Everything a caller needs to address a domain, and nothing more. */
function publicDomain(
  d: {
    id: string;
    hostname: string;
    displayName: string | null;
    verificationStatus: string;
    createdAt: Date;
  },
  client: { id: string; name: string } | null,
) {
  return {
    id: d.id,
    hostname: d.hostname,
    displayName: d.displayName,
    verificationStatus: d.verificationStatus,
    createdAt: d.createdAt,
    fixPlanUrl: `/api/v1/domains/${d.id}/fix-plan`,
    client,
  };
}

// ── GET /domains ──────────────────────────────────────────────────────────

router.get(
  '/domains',
  requireScope(DOMAIN_READ),
  async (req: ApiKeyAuthenticatedRequest, res: Response) => {
    try {
      const binding = await resolveBinding(req);
      const all = await listDomainsForUser(req.account!.ownerId);
      // A one-site credential sees its own site and none of the account's others.
      const domains = all.filter((d) => bindingAllowsDomainId(binding, d.id));
      // The agency client of each site: one read for the whole list.
      const clientOf = await clientOfDomains(
        req.account!.ownerId,
        domains.map((d) => d.id),
      );
      return apiResponse(res, 200, {
        domains: domains.map((d) => publicDomain(d, clientOf.get(d.id) ?? null)),
      });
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

      const plan = req.account!.plan;
      const result = await ensureDomainForUser({
        userId: req.account!.ownerId,
        plan,
        trialEndsAt: req.account!.owner.trialEndsAt ?? null,
        hostname: host,
        displayName: parsed.data.displayName ?? null,
      });
      if (!result.ok) {
        if (result.reason === 'limit_reached') {
          return apiError(
            res,
            402,
            'DOMAIN_LIMIT_REACHED',
            result.trial
              ? trialCapText(result.plan, result.trialEndsAt)
              : `Your ${planDisplayName(result.plan)} plan has no free site slot.${pricingHint('Upgrade at')}`,
            {
              plan: result.plan,
              limit: result.limit,
              trial: result.trial,
              trialEndsAt: result.trialEndsAt ? result.trialEndsAt.toISOString() : null,
            },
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
      // Link a new domain to a Search Console property at once. Fire and forget.
      if (result.created) refreshAfterDomainAdded(req.account!.ownerId);
      // The token is the secret the owner puts on the site to prove control.
      // Only the caller that just added the site gets it; listings never do.
      // An existing site (200) may already belong to a client.
      // The site exists now: a failed read of its client must not turn the answer into a 500.
      const clientOf = await clientOfDomains(req.account!.ownerId, [result.domain.id]).catch(
        (err: unknown) => {
          console.error(
            `API v1 add domain: client read failed (${err instanceof Error ? err.name : 'unknown'})`,
          );
          return new Map<string, { id: string; name: string }>();
        },
      );
      const client = clientOf.get(result.domain.id) ?? null;
      return apiResponse(res, result.created ? 201 : 200, {
        domain: {
          ...publicDomain(result.domain, client),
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
    `verify:${(req as ApiKeyAuthenticatedRequest).account?.actorId ?? 'anon'}:${req.params.id}`,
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
      if (!domain || domain.userId !== req.account!.ownerId) {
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
      if (result.status === 'verified') cloudflareAfterDomainVerified(req.account!.ownerId);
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
    `live:${(req as ApiKeyAuthenticatedRequest).account?.actorId ?? 'anon'}:${req.params.id}`,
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
      if (!domain || domain.userId !== req.account!.ownerId) {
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
  seedUrls: limitedList(z.array(z.string().url()), 200).optional(),
  curation: z
    .object({
      mode: z.literal('auto'),
      include: limitedList(z.array(z.string().min(1).max(2048)), 50).optional(),
      exclude: limitedList(z.array(z.string().min(1).max(2048)), 50).optional(),
      maxPages: z.number().int().min(1).max(MAX_SITE_ANALYSIS_PAGES).optional(),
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
      if (!domain || domain.userId !== req.account!.ownerId) {
        return apiError(res, 404, 'NOT_FOUND', 'Domain not found');
      }
      if (domain.pausedAt) return apiError(res, 409, SITE_PAUSED_CODE, SITE_PAUSED_MESSAGE);

      const plan = req.account!.plan;
      // The limit check and the run insert run under one lock, so a parallel
      // burst cannot pass the weekly limit (security audit run-3).
      const start = await withKeyLock(`site-analysis:${req.account!.ownerId}`, async () => {
        const gate = await canStartSiteAnalysis({
          userId: req.account!.ownerId,
          plan,
          domainId: domain.id,
        });
        if (!gate.allowed) return { gate };
        const started = await startDiscovery(req.account!.ownerId, domain.id, {
          seedUrls: parsed.data.seedUrls,
          apiKeyId: storedApiKeyId(req.apiKey),
          // Default to auto: a caller who reached this endpoint has no dashboard
          // session to finish the job in. With no maxPages the run gets the
          // plan cap, the same as a run from the dashboard.
          autoCuration: parsed.data.curation ?? { mode: 'auto' as const },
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
            ? `Site analysis is included with paid plans.${pricingHint('Upgrade at')}`
            : `This site already had its scan of the week. The next one can start ${gate.nextAvailable ? `at ${gate.nextAvailable.toISOString()}` : 'later'}.`,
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
        note: `${ownText('A site analysis uses no credits. Each site gets one analysis a week, from the dashboard or from an agent.', 'There is no limit on the number of analyses.')} Poll GET /site-analyses/:id/fix-plan, or subscribe to the finding.regressed webhook.`,
      });
    } catch (error: any) {
      console.error('API v1 start site analysis error:', error?.message || error);
      return apiError(res, 500, 'INTERNAL_ERROR', 'Failed to start site analysis');
    }
  },
);

/**
 * Why a run did not scan the site, when that is for the caller to know. Other
 * stored failure texts can hold internal error detail, so they stay inside.
 */
function noResultReason(run?: { status: string; errorMessage: string | null }): string | null {
  if (run?.status !== 'failed') return null;
  const known = [
    ROBOTS_BLOCKED_MESSAGE,
    SITEMAP_BLOCKED_MESSAGE,
    ROBOTS_UNCHECKED_MESSAGE,
    NO_PAGE_SCANNED_MESSAGE,
  ];
  return known.find((message) => message === run.errorMessage) ?? null;
}

/** Why a site has no plan. Tells the caller to start a run only when there is none. */
function noPlanMessage(newest?: { status: string; errorMessage: string | null }): string {
  if (!newest) {
    return 'No completed site analysis for this domain. Run one from the dashboard first.';
  }
  if (newest.status !== 'failed') {
    return `The site analysis is not finished (${newest.status}), so there is no plan yet.`;
  }
  return noResultReason(newest) ?? 'The newest site analysis failed, so there is no plan.';
}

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
      if (!domain || domain.userId !== req.account!.ownerId) {
        return apiError(res, 404, 'NOT_FOUND', 'Domain not found');
      }

      const run = await findLatestCompleteRun(domain.id);
      // A re-scan reads only chosen pages, so it says nothing about the site.
      const [newest] = await db
        .select()
        .from(siteAnalyses)
        .where(and(eq(siteAnalyses.domainId, domain.id), ne(siteAnalyses.kind, 'rescan')))
        .orderBy(desc(siteAnalyses.createdAt))
        .limit(1);
      if (!run) {
        return apiError(res, 404, 'NOT_FOUND', noPlanMessage(newest));
      }

      // The plan can come from a re-scan that finished after that run.
      const block = noResultReason(newest);
      const planIsOlder = block && newest.createdAt > (run.completedAt ?? run.createdAt);
      const plan = await loadFixPlanForRun(run);
      const fullRun =
        run.kind === 'rescan' ? await findLatestCompleteRun(domain.id, { full: true }) : run;
      const access = (run.siteChecks as SiteChecks | null)?.aiAccess;
      return apiResponse(
        res,
        200,
        await withFindingState(req.account!.ownerId, {
          domainId: domain.id,
          siteAnalysisId: run.id,
          blockedRun: planIsOlder ? { siteAnalysisId: newest.id, error: block } : null,
          analyzedAt: fullRun?.completedAt?.toISOString() ?? null,
          ...(!access || isCheckError(access) ? { accessUnverified: true } : {}),
          completedPages: run.completedPages,
          failedPages: run.failedPages,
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
      if (!run || run.userId !== req.account!.ownerId) {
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
        await withFindingState(req.account!.ownerId, {
          domainId: run.domainId,
          siteAnalysisId: run.id,
          status: run.status,
          error: noResultReason(run),
          failedPages: run.failedPages,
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
