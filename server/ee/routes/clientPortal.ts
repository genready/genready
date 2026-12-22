import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { OVERVIEW_RANGES } from '@shared/aiVisibilityTypes';
import type { Domain } from '@shared/schemas/domains';
import { authenticateToken } from '../../auth';
import { getFindingsSummary } from '../../services/findings/summary';
import { requireClient } from '../account';
import {
  clientBrief,
  clientGapList,
  clientSiteOf,
  clientSiteScore,
  clientVisibility,
  listClientSites,
  portalHeader,
} from '../clientPortal';
import { answerError, notFound } from './answer';
import { portalLimiter } from './limits';

/**
 * The client portal API. Every route reads stored results (see
 * ../clientPortal.ts for what the tests prove about it).
 */
export const clientPortalRouter = Router();

const BASE = '/api/ee/client';
const uuid = z.string().uuid();
const rangeSchema = z.enum(OVERVIEW_RANGES).default('12w');

/** One answer for every miss: a site of another client, of another owner, paused, archived, unknown or a bad id. */
const NOT_SHARED = 'This site is not shared with you.';

const guards = [authenticateToken as never, requireClient, portalLimiter];

/** The site in the path, when this login may see it. Else the answer is the one 404 and the result is null. */
async function siteOf(req: Request, res: Response): Promise<Domain | null> {
  const id = uuid.safeParse(req.params.domainId);
  const site = id.success ? await clientSiteOf(req.account!, id.data) : null;
  if (!site) notFound(res, 'NOT_FOUND', NOT_SHARED);
  return site;
}

/** The agency brand and the client name: what every portal page shows. No site is read. */
clientPortalRouter.get(`${BASE}/header`, ...guards, async (req, res) => {
  try {
    res.json({ header: await portalHeader(req.account!) });
  } catch (err) {
    answerError(res, 'client portal header read', err);
  }
});

/** The home page: the header and the list of sites. */
clientPortalRouter.get(BASE, ...guards, async (req, res) => {
  try {
    const account = req.account!;
    const [header, sites] = await Promise.all([portalHeader(account), listClientSites(account)]);
    res.json({ header, sites });
  } catch (err) {
    answerError(res, 'client portal read', err);
  }
});

clientPortalRouter.get(`${BASE}/sites/:domainId`, ...guards, async (req, res) => {
  try {
    const site = await siteOf(req, res);
    if (!site) return;
    const now = new Date();
    const [score, findings, gaps] = await Promise.all([
      clientSiteScore(req.account!, site.id),
      getFindingsSummary(site.id, now),
      clientGapList(site.id, now),
    ]);
    res.json({
      site: {
        domainId: site.id,
        hostname: site.hostname,
        displayName: site.displayName?.trim() || site.hostname,
        score,
      },
      findings,
      gaps,
    });
  } catch (err) {
    answerError(res, 'client portal site read', err);
  }
});

clientPortalRouter.get(`${BASE}/sites/:domainId/visibility`, ...guards, async (req, res) => {
  try {
    const site = await siteOf(req, res);
    if (!site) return;
    const range = rangeSchema.safeParse(req.query.range);
    if (!range.success) {
      res.status(400).json({
        code: 'INVALID_QUERY',
        message: `range must be one of ${OVERVIEW_RANGES.join(', ')}.`,
      });
      return;
    }
    res.json(await clientVisibility(req.account!, site.id, range.data));
  } catch (err) {
    answerError(res, 'client portal visibility read', err);
  }
});

clientPortalRouter.get(`${BASE}/sites/:domainId/plans/:briefId`, ...guards, async (req, res) => {
  try {
    const site = await siteOf(req, res);
    if (!site) return;
    const briefId = uuid.safeParse(req.params.briefId);
    const brief = briefId.success ? await clientBrief(site.id, briefId.data, new Date()) : null;
    if (!brief) return notFound(res, 'NOT_FOUND', NOT_SHARED);
    res.json(brief);
  } catch (err) {
    answerError(res, 'client portal plan read', err);
  }
});
