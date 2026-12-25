/**
 * Fix files for the web report: ready-to-commit robots.txt and JSON-LD for a
 * page, and llms.txt for a site.
 *
 *   GET /api/report/:jobId/fix-files   anyone who can open the report
 *   GET /api/domains/:id/fix-files     the domain's owner
 *
 * Everyone gets the summary lines. File contents and notes go only to plans
 * with `report.fixArtifacts`; being signed in never counts. The API route
 * (/api/v1/artifacts) shares the generators through reportArtifacts.ts.
 */
import { Router, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { authenticateToken, optionalAuthenticateToken, type AuthenticatedRequest } from '../auth';
import { storage } from '../storage';
import { getDomain, listDomainsForUser } from '../services/domainService';
import { normalizeDomain } from '../services/unlockService';
import { needsSignIn, SIGN_IN_REQUIRED } from '../selfHost/signInRequired';
import { buildDomainArtifacts, buildReportArtifacts } from '../services/findings/reportArtifacts';
import { findLatestCompleteRun, loadRunPages } from '../services/siteFixPlanLoader';
import type { GeneratedArtifact } from '../services/findings/artifacts';
import { getEntitlements } from '@shared/plans';
import type { FixFileRow, FixFilesResponse } from '@shared/fixFiles';
import { getClientIpKey } from '../utils/clientIpKey';

const WINDOW_MS = 10 * 60 * 1000;
const ANONYMOUS_LIMIT = 30;
const SIGNED_IN_LIMIT = 120;

const uuid = z.string().uuid();

function createLimiter() {
  return rateLimit({
    windowMs: WINDOW_MS,
    limit: (req: Request) =>
      (req as AuthenticatedRequest).user ? SIGNED_IN_LIMIT : ANONYMOUS_LIMIT,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req: Request) => {
      const account = (req as AuthenticatedRequest).account;
      return account?.actorId ? `user-${account.actorId}` : getClientIpKey(req);
    },
    handler: (_req: Request, res: Response) => {
      res.status(429).json({ message: 'Too many requests. Try again in a few minutes.' });
    },
  });
}

function canDownload(req: AuthenticatedRequest): boolean {
  const plan = req.account?.plan ?? 'free';
  return getEntitlements(plan).has('report.fixArtifacts');
}

export function toFixFileRow(artifact: GeneratedArtifact, unlocked: boolean): FixFileRow {
  const showFile = unlocked && artifact.changed;
  return {
    kind: artifact.kind,
    filename: artifact.filename,
    contentType: artifact.contentType,
    changed: artifact.changed,
    unreadable: artifact.unreadable === true,
    needsHumanInput: artifact.needsHumanInput,
    summary: artifact.summary,
    notes: showFile ? artifact.notes : null,
    content: showFile ? artifact.content : null,
  };
}

async function matchingDomainId(userId: string, url: string): Promise<string | null> {
  const target = normalizeDomain(url);
  if (!target) return null;
  const domains = await listDomainsForUser(userId);
  const match = domains.find((d) => normalizeDomain(`https://${d.hostname}`) === target);
  return match?.id ?? null;
}

/** The site link is a convenience: a failed lookup must not cost the viewer their files. */
async function matchingDomainIdOrNull(userId: string, url: string): Promise<string | null> {
  try {
    return await matchingDomainId(userId, url);
  } catch (error) {
    console.error('Error matching fix-files domain:', error);
    return null;
  }
}

export function createFixFilesRouter(): Router {
  const router = Router();
  const limiter = createLimiter();

  router.get(
    '/api/report/:jobId/fix-files',
    optionalAuthenticateToken as any,
    limiter,
    async (req: Request, res: Response) => {
      // The files need the robots.txt of the scanned site, which this loads.
      if (needsSignIn(req)) return res.status(401).json(SIGN_IN_REQUIRED);
      const authReq = req as AuthenticatedRequest;
      if (!uuid.safeParse(req.params.jobId).success) {
        return res.status(400).json({ message: 'Invalid report ID format' });
      }
      try {
        const userContext = authReq.user
          ? { userId: authReq.account!.ownerId, role: authReq.user.role }
          : undefined;
        const report = await storage.getAnalysisReport(req.params.jobId, userContext);
        if (!report) return res.status(404).json({ message: 'Analysis report not found' });
        if (report.status !== 'complete') {
          return res.status(409).json({ message: 'Report is not complete' });
        }

        const unlocked = canDownload(authReq);
        const [{ robots, jsonld }, domainId] = await Promise.all([
          buildReportArtifacts(report, 'web'),
          authReq.user ? matchingDomainIdOrNull(authReq.account!.ownerId, report.url) : null,
        ]);

        const body: FixFilesResponse = {
          locked: !unlocked,
          files: [toFixFileRow(robots, unlocked), toFixFileRow(jsonld, unlocked)],
          llms: { available: false, reason: 'site_analysis', domainId },
        };
        return res.json(body);
      } catch (error) {
        console.error('Error building fix files:', error);
        return res.status(500).json({ message: 'Failed to build fix files' });
      }
    },
  );

  router.get(
    '/api/domains/:id/fix-files',
    authenticateToken as any,
    limiter,
    async (req: Request, res: Response) => {
      const authReq = req as AuthenticatedRequest;
      if (!uuid.safeParse(req.params.id).success) {
        return res.status(400).json({ message: 'Invalid domain ID format' });
      }
      try {
        const domain = await getDomain(req.params.id);
        if (!domain || domain.userId !== authReq.account!.ownerId) {
          return res.status(404).json({ error: 'not found' });
        }

        const unlocked = canDownload(authReq);
        const run = await findLatestCompleteRun(domain.id);
        const pages = run ? await loadRunPages(run.id) : null;
        const { robots, llms } = await buildDomainArtifacts(domain.hostname, pages, 'web');

        const files = [toFixFileRow(robots, unlocked)];
        if (llms) files.push(toFixFileRow(llms, unlocked));

        const body: FixFilesResponse = {
          locked: !unlocked,
          files,
          llms: llms
            ? { available: true, reason: null, domainId: domain.id }
            : { available: false, reason: 'no_run', domainId: domain.id },
        };
        return res.json(body);
      } catch (error) {
        console.error('Error building domain fix files:', error);
        return res.status(500).json({ message: 'Failed to build fix files' });
      }
    },
  );

  return router;
}

export default createFixFilesRouter();
