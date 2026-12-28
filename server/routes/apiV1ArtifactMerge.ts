/**
 * Merge routes for the WordPress plugin: the plugin sends the file the site
 * serves now, and we return the fixed file. Same generators as
 * /artifacts/:kind; the only difference is the starting file.
 *
 *   POST /api/v1/artifacts/robots_txt/merge
 *   POST /api/v1/artifacts/llms_txt/merge
 *   POST /api/v1/artifacts/jsonld/merge
 */
import { Router, type Response } from 'express';
import { z } from 'zod';
import { limitedList } from '@shared/limitedList';
import { requireScope, type ApiKeyAuthenticatedRequest } from '../middleware/apiKeyAuth';
import {
  bindingAllowsDomainId,
  boundNotFound,
  hostOf,
  resolveBinding,
} from '../middleware/domainBinding';
import rateLimit from 'express-rate-limit';
import { PgRateLimitStore } from '../middleware/pgRateLimitStore';
import { apiResponse, apiError, apiRateLimited } from '../utils/apiResponse';
import { storage } from '../storage';
import { getDomain, normalizeHostname } from '../services/domainService';
import { getEntitlements } from '@shared/plans';
import { DEFAULT_CONTENT_SIGNAL } from '@shared/aiUsagePreferences';
import {
  buildJsonLdNode,
  generateJsonLd,
  generateLlmsTxt,
  generateRobotsTxt,
} from '../services/findings/artifacts';
import { fetchRobots, jsonLdInputFor } from '../services/findings/reportArtifacts';
import {
  nonAiAccessChanges,
  MAX_FILE_CHARS,
  RobotsGuardTooLargeError,
  type AccessChange,
} from '../services/findings/robotsAccessGuard';
import { normalizeText, sha256, unifiedDiff } from '../services/findings/mergeDiff';
import { pricingHint } from '../utils/pricingHint';

const router = Router();
export const MAX_BASE_BYTES = 512_000;

const baseContent = z
  .string()
  .refine((s) => Buffer.byteLength(s, 'utf8') <= MAX_BASE_BYTES, 'base file is over 500 KiB');

/** Plan, binding and ownership, in that order: Free is refused before any work. */
export async function loadOwnedDomain(
  req: ApiKeyAuthenticatedRequest,
  res: Response,
  domainId: string,
) {
  const plan = req.account!.plan;
  if (!getEntitlements(plan).has('report.fixArtifacts')) {
    apiError(
      res,
      402,
      'PLAN_REQUIRED',
      `Paid GenReady plans generate this file.${pricingHint('See')}`,
    );
    return null;
  }
  // A bound credential gets the route's own not-found answer for another site.
  const binding = await resolveBinding(req);
  if (!bindingAllowsDomainId(binding, domainId)) {
    boundNotFound(res, 'Domain not found');
    return null;
  }
  const domain = await getDomain(domainId);
  if (!domain || domain.userId !== req.account!.ownerId || domain.archivedAt) {
    apiError(res, 404, 'NOT_FOUND', 'Domain not found');
    return null;
  }
  return domain;
}

/**
 * The three merge routes share one budget per user: the robots guard alone can
 * hold the single process for about half a second. Shared across processes
 * through the database. It is spent only after validation, the plan check and
 * the ownership check, so Free and malformed calls cost nothing.
 */
export const MERGE_LIMIT_PER_HOUR = 30;
const mergeLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: MERGE_LIMIT_PER_HOUR,
  standardHeaders: true,
  legacyHeaders: false,
  store: new PgRateLimitStore('merge'),
  keyGenerator: (req) => `merge:${(req as ApiKeyAuthenticatedRequest).account?.actorId ?? 'anon'}`,
  handler: (req, res) =>
    apiRateLimited(req, res, 'Too many file merges. Try again in an hour.', 3600),
});

/** Spend one unit of the user's merge budget; false means a 429 was sent. */
function spendMergeBudget(req: ApiKeyAuthenticatedRequest, res: Response): Promise<boolean> {
  return new Promise((resolve, reject) => {
    mergeLimiter(req, res, (err?: unknown) => (err ? reject(err) : resolve(true)));
    res.once('finish', () => resolve(false));
  });
}

const robotsSchema = z.object({
  domainId: z.string().uuid(),
  base: z.object({ mode: z.enum(['virtual', 'file']), content: baseContent }),
  options: z.object({ contentSignal: z.boolean().optional() }).optional(),
});

const TOO_LARGE_MESSAGE =
  'This robots.txt is too large or complex for an automatic change. Change it by hand.';
const GUARD_FAILED_MESSAGE = 'GenReady could not check this change safely, so it was not made.';

type GuardResult = { ok: true; changes: AccessChange[] } | { ok: false; message: string };

/** Fail closed: any guard exception means the change is not made. */
function runGuard(before: string, after: string, origin: string): GuardResult {
  try {
    return { ok: true, changes: nonAiAccessChanges(before, after, origin) };
  } catch (error) {
    console.error('API v1 robots merge guard error:', error);
    return {
      ok: false,
      message: error instanceof RobotsGuardTooLargeError ? TOO_LARGE_MESSAGE : GUARD_FAILED_MESSAGE,
    };
  }
}

router.post(
  '/artifacts/robots_txt/merge',
  requireScope('report:read'),
  async (req: ApiKeyAuthenticatedRequest, res: Response) => {
    const parsed = robotsSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return apiError(
        res,
        400,
        'VALIDATION_ERROR',
        parsed.error.issues[0]?.message || 'Invalid request body',
      );
    }
    try {
      const domain = await loadOwnedDomain(req, res, parsed.data.domainId);
      if (!domain) return;
      if (!(await spendMergeBudget(req, res))) return;
      const origin = new URL(`https://${domain.hostname}`).origin;
      const base = parsed.data.base.content;
      if (base.length > MAX_FILE_CHARS) {
        return apiError(res, 422, 'UNSAFE_MERGE', TOO_LARGE_MESSAGE);
      }
      const withSignal = parsed.data.options?.contentSignal !== false;
      const artifact = generateRobotsTxt({
        current: base.trim() === '' ? null : base,
        sitemapUrl: `${origin}/sitemap.xml`,
        contentSignal: withSignal ? DEFAULT_CONTENT_SIGNAL : undefined,
      });

      const guard = runGuard(base, artifact.content, origin);
      if (!guard.ok) return apiError(res, 422, 'UNSAFE_MERGE', guard.message);
      if (guard.changes.length > 0) {
        return apiError(
          res,
          422,
          'UNSAFE_MERGE',
          `GenReady stopped this change because it would change access for ${guard.changes[0].agent}.`,
          { changes: guard.changes.slice(0, 5) },
        );
      }

      let liveBody: string | null = null;
      try {
        const live = await fetchRobots(origin);
        liveBody = live.kind === 'ok' ? live.body : null;
      } catch (error: any) {
        console.error('API v1 robots merge live fetch error:', error?.message || error);
      }

      return apiResponse(res, 200, {
        content: artifact.content,
        changed: normalizeText(artifact.content) !== normalizeText(base),
        diff: unifiedDiff(base, artifact.content, 'robots.txt'),
        summary: artifact.summary,
        notes: artifact.notes,
        needsHumanInput: artifact.needsHumanInput,
        baseSha256: sha256(base),
        checks: { nonAiAccessUnchanged: true, parsers: ['robotsEval', 'robots-parser'] },
        live: {
          sha256: liveBody === null ? null : sha256(liveBody),
          // WordPress ends robots.txt with a newline; ignore edge whitespace.
          differsFromBase:
            liveBody !== null && normalizeText(liveBody).trim() !== normalizeText(base).trim(),
        },
      });
    } catch (error: any) {
      console.error('API v1 robots merge error:', error?.message || error);
      return apiError(res, 500, 'INTERNAL_ERROR', 'Failed to build robots.txt');
    }
  },
);

const llmsSchema = z.object({
  domainId: z.string().uuid(),
  base: z.object({ mode: z.enum(['virtual', 'file']), content: baseContent.nullable() }),
  site: z.object({
    name: z.string().trim().min(1).max(200),
    tagline: z.string().trim().max(500),
    pages: limitedList(
      z.array(
        z.object({
          title: z.string().trim().max(300),
          url: z.string().url().max(2048),
          type: z.enum(['page', 'post']),
        }),
      ),
      200,
    ),
  }),
});

/**
 * Backslash-escape the characters that open or close markdown link text.
 * Without an unescaped `]` no text can end a link early, so parentheses stay
 * as typed: "Foo (Beta)" reads as "Foo (Beta)", not "Foo \(Beta\)".
 */
function escapeMd(value: string): string {
  return value.replace(/[\\[\]]/g, (c) => `\\${c}`);
}

/** A URL that is safe inside a markdown link: no credentials, no parens or spaces. */
function linkUrl(raw: string): string {
  const url = new URL(raw);
  url.username = '';
  url.password = '';
  return url.href.replace(/\(/g, '%28').replace(/\)/g, '%29').replace(/ /g, '%20');
}

function isHttpUrl(url: string): boolean {
  try {
    const { protocol } = new URL(url);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}

const NO_PAGES_NOTE =
  'No published pages or posts were found. Publish a page, or add the pages you want AI agents to read first.';

router.post(
  '/artifacts/llms_txt/merge',
  requireScope('report:read'),
  async (req: ApiKeyAuthenticatedRequest, res: Response) => {
    const parsed = llmsSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return apiError(
        res,
        400,
        'VALIDATION_ERROR',
        parsed.error.issues[0]?.message || 'Invalid request body',
      );
    }
    try {
      const domain = await loadOwnedDomain(req, res, parsed.data.domainId);
      if (!domain) return;
      if (!(await spendMergeBudget(req, res))) return;
      const host = normalizeHostname(domain.hostname);
      const { site, base } = parsed.data;
      // Only http(s) pages on the site's own host are listed.
      const own = site.pages
        .filter((p) => isHttpUrl(p.url) && hostOf(p.url) === host)
        .map((p) => ({ ...p, url: new URL(p.url).href }));
      const link = (p: (typeof own)[number]) => ({
        name: escapeMd(p.title || new URL(p.url).pathname),
        url: linkUrl(p.url),
        notes: null,
      });
      const sections = [
        { title: 'Pages', links: own.filter((p) => p.type === 'page').map(link) },
        { title: 'Posts', links: own.filter((p) => p.type === 'post').map(link) },
      ].filter((s) => s.links.length > 0);
      const artifact = generateLlmsTxt({
        siteName: escapeMd(site.name),
        summary: site.tagline ? escapeMd(site.tagline) : null,
        sections,
      });
      // The generic text points at a site analysis, which Free plugin users cannot run.
      const notes = sections.length === 0 ? [NO_PAGES_NOTE] : artifact.notes;
      const summaryLines = sections.length === 0 ? [NO_PAGES_NOTE] : artifact.summary;
      const missing = [...(site.tagline ? [] : ['summary']), ...(sections.length ? [] : ['pages'])];
      const before = base.content ?? '';
      return apiResponse(res, 200, {
        content: artifact.content,
        changed: normalizeText(artifact.content) !== normalizeText(before),
        diff: unifiedDiff(before, artifact.content, 'llms.txt'),
        summary: summaryLines,
        notes,
        needsHumanInput: artifact.needsHumanInput,
        missing,
      });
    } catch (error: any) {
      console.error('API v1 llms merge error:', error?.message || error);
      return apiError(res, 500, 'INTERNAL_ERROR', 'Failed to build llms.txt');
    }
  },
);

const jsonldSchema = z.object({
  domainId: z.string().uuid(),
  reportId: z.string().uuid(),
  wp: z.object({
    title: z.string().trim().max(300).optional(),
    author: z.string().trim().max(300).optional(),
    datePublished: z.string().datetime({ offset: true }).optional(),
    dateModified: z.string().datetime({ offset: true }).optional(),
  }),
});

router.post(
  '/artifacts/jsonld/merge',
  requireScope('report:read'),
  async (req: ApiKeyAuthenticatedRequest, res: Response) => {
    const parsed = jsonldSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return apiError(
        res,
        400,
        'VALIDATION_ERROR',
        parsed.error.issues[0]?.message || 'Invalid request body',
      );
    }
    try {
      const domain = await loadOwnedDomain(req, res, parsed.data.domainId);
      if (!domain) return;
      if (!(await spendMergeBudget(req, res))) return;
      const report = await storage.getAnalysisReport(parsed.data.reportId, {
        userId: req.account!.ownerId,
        role: req.user!.role,
      });
      // One answer for missing, someone else's, and another host.
      if (
        !report ||
        report.userId !== req.account!.ownerId ||
        hostOf(report.url) !== normalizeHostname(domain.hostname)
      ) {
        return apiError(res, 404, 'NOT_FOUND', 'Report not found');
      }
      const input = jsonLdInputFor(report);
      const wp = parsed.data.wp;
      const overlay: Record<string, string | undefined> = {
        headline: wp.title,
        name: wp.title,
        author: wp.author,
        datePublished: wp.datePublished,
        dateModified: wp.dateModified,
      };
      // Measured values win. WordPress fills only fields this schema type uses
      // and the scan did not measure.
      const fields = { ...input.fields };
      for (const key of Object.keys(fields)) {
        if (!fields[key] && overlay[key]) fields[key] = overlay[key];
      }
      const merged = { ...input, fields };
      const { node, missing } = buildJsonLdNode(merged);
      const artifact = generateJsonLd(merged);
      return apiResponse(res, 200, {
        type: input.type,
        node,
        missing,
        changed: artifact.changed,
        summary: artifact.summary,
        notes: artifact.notes,
        // What the scan found on the page. The plugin prints no script of its
        // own when the target type is already there, and refuses to apply
        // when this is null (the report has no structured-data measurement).
        existing: input.existing ?? null,
      });
    } catch (error: any) {
      console.error('API v1 JSON-LD merge error:', error?.message || error);
      return apiError(res, 500, 'INTERNAL_ERROR', 'Failed to build JSON-LD');
    }
  },
);

export default router;
