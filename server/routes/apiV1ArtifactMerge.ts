/**
 * Merge routes for the WordPress plugin: the plugin sends the file the site
 * serves now, and we return the fixed file. Same generators as
 * /artifacts/:kind; the only difference is the starting file.
 *
 *   POST /api/v1/artifacts/robots_txt/merge
 */
import { Router, type Response } from 'express';
import { z } from 'zod';
import { requireScope, type ApiKeyAuthenticatedRequest } from '../middleware/apiKeyAuth';
import { bindingAllowsDomainId, boundNotFound, resolveBinding } from '../middleware/domainBinding';
import { apiResponse, apiError } from '../utils/apiResponse';
import { getDomain } from '../services/domainService';
import { resolveEffectivePlan } from '../services/usageService';
import { getEntitlements } from '@shared/plans';
import { DEFAULT_CONTENT_SIGNAL } from '@shared/aiUsagePreferences';
import { generateRobotsTxt } from '../services/findings/artifacts';
import { fetchRobots } from '../services/findings/reportArtifacts';
import {
  nonAiAccessChanges,
  MAX_FILE_CHARS,
  RobotsGuardTooLargeError,
  type AccessChange,
} from '../services/findings/robotsAccessGuard';
import { normalizeText, sha256, unifiedDiff } from '../services/findings/mergeDiff';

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
  const plan = resolveEffectivePlan((req.user as any)?.plan, req.user!.role);
  if (!getEntitlements(plan).has('report.fixArtifacts')) {
    apiError(
      res,
      402,
      'PLAN_REQUIRED',
      'GenReady Pro and Agency generate this file. See https://genready.ai/pricing.',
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
  if (!domain || domain.userId !== req.user!.id || domain.archivedAt) {
    apiError(res, 404, 'NOT_FOUND', 'Domain not found');
    return null;
  }
  return domain;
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
          differsFromBase: liveBody !== null && liveBody.trim() !== base.trim(),
        },
      });
    } catch (error: any) {
      console.error('API v1 robots merge error:', error?.message || error);
      return apiError(res, 500, 'INTERNAL_ERROR', 'Failed to build robots.txt');
    }
  },
);

export default router;
