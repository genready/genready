/**
 * Has this exact page content already been scored?
 *
 * The expensive half of a content finding is the model, and the model's answer
 * depends only on the content. So when a page changes and some other analysis
 * has already scored that exact version, reusing it is free and no less
 * correct than paying again.
 *
 * This is the lookup the fix verifier injects. It is deliberately a separate
 * module: verifyService stays free of the database, and the policy for what
 * counts as "already scored" lives in one place.
 */
import { and, desc, eq, gt } from 'drizzle-orm';
import { db } from '../../db';
import { analysisReports } from '@shared/schemas/reports';
import { transformReportForApi } from '../../utils/apiResponseTransformer';
import type { Finding } from '@shared/findings/contract';

/**
 * How stale a score may be and still be worth reusing. Matches the analysis
 * cache, because the two are answering the same question.
 */
const SCORE_REUSE_HOURS = parseInt(process.env.ANALYSIS_CACHE_TTL_HOURS || '24', 10);

/**
 * The rule ids still failing on this exact content, or null when nothing has
 * scored it.
 *
 * Null and an empty set mean different things, and the caller depends on the
 * difference: null is "nobody has looked", an empty set is "somebody looked
 * and found nothing wrong".
 */
export async function findScoredContent(
  userId: string,
  url: string,
  contentHash: string,
): Promise<Set<string> | null> {
  if (!url || !contentHash) return null;

  const [report] = await db
    .select()
    .from(analysisReports)
    .where(
      and(
        eq(analysisReports.url, url),
        eq(analysisReports.contentHash, contentHash),
        eq(analysisReports.status, 'complete'),
        // Only this account's own scans. Reusing a stranger's analysis would
        // leak that they had scanned the same page.
        eq(analysisReports.userId, userId),
        gt(analysisReports.createdAt, new Date(Date.now() - SCORE_REUSE_HOURS * 3600 * 1000)),
      ),
    )
    .orderBy(desc(analysisReports.createdAt))
    .limit(1);

  if (!report) return null;

  const transformed = transformReportForApi(report, 'full') as { findings?: Finding[] };
  return new Set((transformed.findings ?? []).map((f) => f.ruleId));
}
