/**
 * The free snapshot on a page report: what the reader can do, and the click that
 * starts it. The click adds the site to the account, because the snapshot, its
 * queue and its limits belong to a site. A visitor's report has no owner and
 * keeps none: any free account with the link can use its own snapshot on it.
 */
import type {
  SnapshotOffer,
  SnapshotOfferState,
  SnapshotStatus,
} from '../../../shared/aiVisibilityTypes';
import { effectiveSiteLimit } from '../../../shared/plans';
import type { Domain } from '../../../shared/schemas/domains';
import { isSelfHosted } from '../../../shared/selfHost';
import { pool } from '../../db';
import {
  ensureDomainForUser,
  listDomainsForUser,
  normalizeHostname,
  verifiedHolderOf,
} from '../domainService';
import { refreshAfterDomainAdded } from '../searchConsole/connections';
import { aiTrackingState } from './config';
import { hasTracking } from './queue';
import { getSnapshotView, requestSnapshot } from './snapshot';

export interface OfferViewer {
  ownerId: string;
  plan: string | null;
  role: string;
  trialEndsAt: Date | null;
}

interface ReportRow {
  url: string;
  status: string;
  user_id: string | null;
  has_text: boolean;
}

interface SnapshotRow {
  status: Exclude<SnapshotStatus, 'not_eligible'>;
  hostname: string;
  domain_id: string;
  removed: boolean;
}

type Site = SnapshotOffer['site'];

async function readReport(reportId: string): Promise<ReportRow | null> {
  const { rows } = await pool.query<ReportRow>(
    `SELECT url, status, user_id, COALESCE(markdown_content <> '', FALSE) AS has_text
     FROM analysis_reports WHERE id = $1`,
    [reportId],
  );
  return rows[0] ?? null;
}

async function readSnapshotRow(userId: string): Promise<SnapshotRow | null> {
  const { rows } = await pool.query<SnapshotRow>(
    `SELECT s.status, s.hostname, s.domain_id, d.archived_at IS NOT NULL AS removed
     FROM ai_snapshots s JOIN domains d ON d.id = s.domain_id WHERE s.user_id = $1`,
    [userId],
  );
  return rows[0] ?? null;
}

/** The host of a finished report with text, else null. */
function hostOf(report: ReportRow): string | null {
  if (report.status !== 'complete' || !report.has_text) return null;
  try {
    return normalizeHostname(report.url);
  } catch {
    return null;
  }
}

const siteOf = ({ id, hostname }: Pick<Domain, 'id' | 'hostname'>): Site => ({ id, hostname });

/** The account has a snapshot for this host. */
async function offerOfSnapshot(
  viewer: OfferViewer,
  hostname: string,
  site: Domain,
): Promise<SnapshotOffer> {
  const view = await getSnapshotView(viewer.ownerId, site.id);
  const { status } = view;
  if (status === 'failed' || status === 'not_eligible') {
    return { state: 'hidden', hostname, site: null, view: null };
  }
  return { state: status, hostname, site: siteOf(site), view: status === 'done' ? view : null };
}

async function offerForAccount(viewer: OfferViewer, hostname: string): Promise<SnapshotOffer> {
  const answer = (state: SnapshotOfferState, site: Site = null): SnapshotOffer => ({
    state,
    hostname,
    site,
    view: null,
  });
  const [snapshot, sites] = await Promise.all([
    readSnapshotRow(viewer.ownerId),
    listDomainsForUser(viewer.ownerId),
  ]);
  const site = sites.find((s) => s.hostname === hostname);
  // A snapshot that still waits on a removed site used nothing.
  const used = snapshot && !(snapshot.removed && snapshot.status === 'queued') ? snapshot : null;
  if (used && used.hostname !== hostname) {
    return answer(
      'other_site',
      used.removed ? null : { id: used.domain_id, hostname: used.hostname },
    );
  }
  if (used?.status === 'failed') return answer('hidden');
  if (used && site) return offerOfSnapshot(viewer, hostname, site);
  if (site) return answer(site.pausedAt ? 'hidden' : 'available', siteOf(site));

  const unpaused = sites.filter((s) => !s.pausedAt);
  const limit = effectiveSiteLimit(viewer.plan ?? 'free', viewer.trialEndsAt, new Date());
  if (limit !== null && unpaused.length >= limit) {
    return answer('other_site', unpaused[0] ? siteOf(unpaused[0]) : null);
  }
  const holder = await verifiedHolderOf(hostname);
  return answer(holder && holder !== viewer.ownerId ? 'taken' : 'available');
}

/** Reads only. Null: there is no such report. `viewer` null: a visitor. */
export async function readOffer(
  viewer: OfferViewer | null,
  reportId: string,
): Promise<SnapshotOffer | null> {
  const report = await readReport(reportId);
  if (!report) return null;
  const hostname = hostOf(report);
  const isReaders = report.user_id === null || report.user_id === viewer?.ownerId;
  const isOff = isSelfHosted() || aiTrackingState() !== 'enabled';
  if (!hostname || !isReaders || isOff || (viewer && hasTracking(viewer))) {
    return { state: 'hidden', hostname: hostname ?? '', site: null, view: null };
  }
  if (!viewer) return { state: 'sign_up', hostname, site: null, view: null };
  return offerForAccount(viewer, hostname);
}

/**
 * Adds the site and asks for the snapshot, only from the state `available`. A
 * second call answers the state, and 2 calls at the same time make 1 site and 1
 * snapshot. Null: there is no such report.
 */
export async function startOffer(
  viewer: OfferViewer,
  reportId: string,
  now: Date = new Date(),
): Promise<{ started: boolean; offer: SnapshotOffer } | null> {
  const before = await readOffer(viewer, reportId);
  if (!before) return null;
  if (before.state !== 'available') return { started: false, offer: before };
  const added = await ensureDomainForUser({
    userId: viewer.ownerId,
    plan: viewer.plan ?? 'free',
    trialEndsAt: viewer.trialEndsAt,
    hostname: before.hostname,
  });
  let started = false;
  if (added.ok) {
    if (added.created) refreshAfterDomainAdded(viewer.ownerId);
    const status = await requestSnapshot(viewer.ownerId, added.domain.id, now, reportId);
    started = status !== 'not_eligible' && status !== 'failed';
  }
  const offer = await readOffer(viewer, reportId);
  return offer && { started, offer };
}
