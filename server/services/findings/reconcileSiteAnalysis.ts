/**
 * Folds a finished site analysis into the stored finding state.
 *
 * The page equivalent lives in reconcileReport.ts. This one reconciles the
 * site's own findings - the ones a fix plan raises about the whole domain or a
 * template, rather than about one URL.
 *
 * Those findings share a single target (`site:<origin>`), and page findings
 * each have their own, so a site run and a page scan cannot close each other's
 * work even though both group under the same domain.
 *
 * Called fire-and-forget when a run completes. Nothing here may throw into the
 * worker: failing to remember must not fail the analysis the user paid for.
 *
 * Returns the reconcile result, or null when the run had nothing to record
 * against (no owner, no domain) or was a re-scan without a new result.
 */
import { getDomain } from '../domainService';
import { notifyFindingsRegressed } from '../webhookService';
import { findRunById, loadFixPlanForRun } from '../siteFixPlanLoader';
import { projectFixPlan } from './project';
import { siteTarget } from './fingerprint';
import { ownerKeyForDomain, recordScan } from './store';
import type { SiteChecks } from '@shared/siteChecks';
import { moveTrainingRow } from './trainingRow';
import { undecidedSiteFindings, uncheckedSiteRules } from './uncheckedRules';
import { openRulesOfUnscannedPages } from './unscannedPages';
import { rulesWithoutNewResult } from './failedRescan';
import type { ReconcileResult } from './lifecycle';

export async function reconcileSiteAnalysisFindings(
  siteAnalysisId: string,
): Promise<ReconcileResult | null> {
  const run = await findRunById(siteAnalysisId);
  if (!run?.userId || !run.domainId) return null;

  const domain = await getDomain(run.domainId);
  if (!domain?.hostname) return null;

  const origin = `https://${domain.hostname}`;
  const old = await rulesWithoutNewResult(run, origin);
  if (old === 'all') return null;
  const plan = await loadFixPlanForRun(run);
  const observed = projectFixPlan(plan.actions, { origin }).filter((f) => !old.has(f.ruleId));

  // A site run looks at every category, so silence here is real evidence and
  // an absent finding may close, except where a check or a page gave no answer. Page
  // findings are a different target and are untouched by this.
  const checks = run.siteChecks as SiteChecks | null;
  await moveTrainingRow({ userId: run.userId, domainId: run.domainId, runId: run.id, origin });
  const result = await recordScan({
    userId: run.userId,
    ownerKey: ownerKeyForDomain(run.domainId),
    target: siteTarget(origin),
    observed,
    scope: 'site',
    uncheckedRules: new Set([
      ...uncheckedSiteRules(checks),
      ...(await openRulesOfUnscannedPages(run)),
      ...old,
    ]),
    undecided: undecidedSiteFindings(checks, origin),
  });

  // Only a run the API started has a key to deliver against. One a person
  // started from the dashboard records its state and stays quiet.
  if (result.regressed.length > 0 && run.apiKeyId) {
    await notifyFindingsRegressed(
      run.apiKeyId,
      siteAnalysisId,
      origin,
      result.regressed.map((f) => ({
        id: f.id,
        ruleId: f.ruleId,
        metric: f.metric,
        severity: f.severity,
      })),
      'site_analysis',
    );
  }

  return result;
}
