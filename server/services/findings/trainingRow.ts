/**
 * One stored row used to stand for every AI crawler that robots.txt blocks.
 * Now it is about AI search only, and a block of training crawlers, a choice of
 * the owner, has its own rule. This gives an old row that was always about
 * training crawlers its new identity, with its status (regressed becomes open):
 * - the row of a site that blocks only training crawlers does not close as
 *   "fixed" when the old finding is no longer there,
 * - an owner who ignored that choice does not also ignore a later block of AI
 *   search.
 */
import { and, eq, inArray, ne } from 'drizzle-orm';
import { AI_ACCESS_RULE, AI_TRAINING_RULE } from '@shared/findings/rules';
import { siteAnalyses } from '@shared/schemas/domains';
import { findings } from '@shared/schemas/findings';
import {
  isCheckError,
  robotsBlocks,
  type AiAccessMapResult,
  type SiteChecks,
} from '@shared/siteChecks';
import { db } from '../../db';
import { fingerprint, siteTarget } from './fingerprint';
import { ownerKeyForDomain } from './store';

export interface AiAccessRun {
  runId: string;
  access: AiAccessMapResult;
}

/** The complete runs of a site that have an answer on AI access, the newest first. */
export async function aiAccessRuns(
  domainId: string,
  executor: Pick<typeof db, 'select'> = db,
): Promise<AiAccessRun[]> {
  const runs = await executor
    .select({
      runId: siteAnalyses.id,
      completedAt: siteAnalyses.completedAt,
      siteChecks: siteAnalyses.siteChecks,
    })
    .from(siteAnalyses)
    .where(and(eq(siteAnalyses.domainId, domainId), eq(siteAnalyses.status, 'complete')));
  return runs
    .sort((a, b) => (b.completedAt?.getTime() ?? 0) - (a.completedAt?.getTime() ?? 0))
    .flatMap(({ runId, siteChecks }) => {
      const access = (siteChecks as SiteChecks | null)?.aiAccess;
      return access && !isCheckError(access) ? [{ runId, access }] : [];
    });
}

export async function moveTrainingRow(input: {
  userId: string;
  domainId: string;
  /** The run that is recorded now. The runs before it say what the row was about. */
  runId: string;
  origin: string;
}): Promise<void> {
  const target = siteTarget(input.origin);
  const from = fingerprint(AI_ACCESS_RULE, target);
  const to = fingerprint(AI_TRAINING_RULE, target);
  const owner = and(
    eq(findings.userId, input.userId),
    eq(findings.ownerKey, ownerKeyForDomain(input.domainId)),
  );
  const rows = await db
    .select({ fingerprint: findings.fingerprint, status: findings.status })
    .from(findings)
    .where(and(owner, inArray(findings.fingerprint, [from, to])));
  // A verified row is history. A site that has the new row is past this step.
  const old = rows.find((row) => row.fingerprint === from);
  if (!old || old.status === 'verified' || rows.length > 1) return;

  const runs = await aiAccessRuns(input.domainId);
  const last = runs.find((run) => run.runId !== input.runId) ?? runs[0];
  if (!last) return;
  const { search, training } = robotsBlocks(last.access);
  if (search.bots.length > 0 || training.bots.length === 0) return;

  await db
    .update(findings)
    .set({
      fingerprint: to,
      ruleId: AI_TRAINING_RULE,
      severity: 'low',
      // "Regressed" says that something undid a fix. A choice has no fix.
      ...(old.status === 'regressed' ? { status: 'open' } : {}),
    })
    .where(and(owner, eq(findings.fingerprint, from), ne(findings.status, 'verified')));
}
