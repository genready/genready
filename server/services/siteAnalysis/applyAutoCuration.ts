/**
 * Turning a discovery snapshot into a running scan, with nobody to ask.
 *
 * A dashboard run stops at `awaiting_curation` and waits for a person. A run
 * the API started carries an auto-curation config instead, and this applies it
 * the moment discovery finishes.
 *
 * The budget is the interesting part. A site analysis costs one credit per
 * page it scans, so the number of pages is the number of credits an agent is
 * about to spend on the caller's behalf. Three ceilings apply and the smallest
 * wins: what the caller asked for, what the plan allows, and what is actually
 * left in the billing period. Running out mid-scan would bill for a scan
 * nobody can read, so a run with no credits fails before it starts, saying so.
 */
import { eq } from 'drizzle-orm';
import { db } from '../../db';
import { siteAnalyses } from '@shared/schemas/domains';
import { getSiteAnalysisPageCap } from '@shared/plans';
import { storage } from '../../storage';
import { getMonthlyApiCreditUsage } from '../usageService';
import { submitCuration, submitSectionCuration, type ClassifiedUrl } from '../siteAnalysisService';
import { planFlatCuration, planSectionCuration, type AutoCurationConfig } from './autoCurate';
import type { SectionSnapshot } from '@shared/sections';

const NO_MATCH = 'Auto-curation matched no pages. Check your include and exclude patterns.';

export interface AutoCurationBudget {
  pages: number;
  /** Which ceiling bound the budget, for the message when it is zero. */
  limitedBy: 'caller' | 'plan' | 'credits';
}

/** The smallest of the three ceilings, and which one bound it. */
export function resolveBudget(input: {
  requested?: number;
  planCap: number;
  creditsRemaining: number | null;
}): AutoCurationBudget {
  const credits = input.creditsRemaining ?? Number.POSITIVE_INFINITY;
  const requested = input.requested ?? Number.POSITIVE_INFINITY;
  const pages = Math.max(0, Math.min(requested, input.planCap, credits));

  const limitedBy: AutoCurationBudget['limitedBy'] =
    pages === credits ? 'credits' : pages === input.planCap ? 'plan' : 'caller';

  return { pages, limitedBy };
}

async function fail(siteAnalysisId: string, message: string): Promise<void> {
  await db
    .update(siteAnalyses)
    .set({ status: 'failed', errorMessage: message })
    .where(eq(siteAnalyses.id, siteAnalysisId));
}

/**
 * Curate and start, if this run was set up to do that. Safe to call for any
 * run: one a person started carries no config and is left alone.
 */
export async function applyAutoCuration(siteAnalysisId: string): Promise<void> {
  const [row] = await db.select().from(siteAnalyses).where(eq(siteAnalyses.id, siteAnalysisId));
  if (!row) return;

  const config = row.autoCuration as AutoCurationConfig | null;
  if (!config || config.mode !== 'auto') return;

  // Discovery can end in `failed`, and a person could have curated it first.
  // Either way there is nothing here to do.
  if (row.status !== 'awaiting_curation') return;

  const user = await storage.getUser(row.userId);
  const plan = user?.plan ?? 'free';
  const planCap = getSiteAnalysisPageCap(plan);
  const credits = await getMonthlyApiCreditUsage(plan, row.userId);

  const budget = resolveBudget({
    requested: config.maxPages,
    planCap,
    creditsRemaining: credits.isUnlimited ? null : credits.remaining,
  });

  if (budget.pages <= 0) {
    await fail(
      siteAnalysisId,
      'No API credits left for this billing period, so no pages were scanned. Credits reset at the start of the next period, or upgrade at https://genready.ai/pricing.',
    );
    return;
  }

  const sections = (row.sections as SectionSnapshot[] | null) ?? [];
  const discovered = (row.discoveredUrls as ClassifiedUrl[] | null) ?? [];

  // Which curation path to take depends on what discovery persisted, not on a
  // flag: submitCuration refuses a run that has real sections, because flat
  // selection would leave every page row without a section id.
  if (sections.length > 0) {
    const selections = planSectionCuration(sections, budget.pages, config);
    if (selections.length === 0) return fail(siteAnalysisId, NO_MATCH);
    await submitSectionCuration(siteAnalysisId, row.userId, selections, [], planCap);
  } else {
    const urls = planFlatCuration(discovered, budget.pages, config);
    if (urls.length === 0) return fail(siteAnalysisId, NO_MATCH);
    await submitCuration(siteAnalysisId, row.userId, urls, planCap);
  }

  // Imported here, not at the top: the worker reaches the app module, and a
  // static import would boot an HTTP listener in anything that merely imports
  // this file, tests included.
  const { startSiteAnalysis } = await import('../../workers/siteAnalysisWorker');
  await startSiteAnalysis(siteAnalysisId);
}
