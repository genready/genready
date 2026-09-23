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
 */
import { getDomain } from '../domainService';
import { findRunById, loadFixPlanForRun } from '../siteFixPlanLoader';
import { projectFixPlan } from './project';
import { siteTarget } from './fingerprint';
import { ownerKeyForDomain, recordScan } from './store';

export async function reconcileSiteAnalysisFindings(siteAnalysisId: string): Promise<void> {
  const run = await findRunById(siteAnalysisId);
  if (!run?.userId || !run.domainId) return;

  const domain = await getDomain(run.domainId);
  if (!domain?.hostname) return;

  const origin = `https://${domain.hostname}`;
  const plan = await loadFixPlanForRun(run);
  const observed = projectFixPlan(plan.actions, { origin });

  // A site run looks at every category, so silence here is real evidence and
  // an absent finding may close. Page findings are a different target and are
  // untouched by this.
  await recordScan({
    userId: run.userId,
    ownerKey: ownerKeyForDomain(run.domainId),
    target: siteTarget(origin),
    observed,
    scope: 'site',
  });

  // No regression webhook yet: a site analysis has no api_key_id to deliver
  // against, because runs cannot be started through the API. That arrives with
  // POST /domains/:id/site-analyses; the state is recorded either way.
}
