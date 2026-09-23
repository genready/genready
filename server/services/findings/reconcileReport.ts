/**
 * Folds a finished scan into the stored finding state.
 *
 * Called fire-and-forget when a report completes, so an agent that comes back
 * tomorrow sees which fixes held and which came back. Nothing here may throw
 * into the worker: a failure to remember must not fail the scan the user paid
 * for.
 */
import { storage } from '../../storage';
import { transformReportForApi } from '../../utils/apiResponseTransformer';
import { notifyFindingsRegressed } from '../webhookService';
import { recordScan, resolveOwnerKey } from './store';
import { normalizeTarget } from './fingerprint';
import type { ScanScope } from './lifecycle';
import type { Finding } from '@shared/findings/contract';

/** A page report's scope. Site analyses reconcile elsewhere, so `site` never appears here. */
type PageScope = Extract<ScanScope, 'full' | 'content' | 'crawlability'>;

function scopeOf(report: { finalScores?: unknown }): PageScope {
  const scope = (report.finalScores as { apiScope?: string } | null)?.apiScope;
  return scope === 'content' || scope === 'crawlability' ? scope : 'full';
}

export async function reconcileReportFindings(reportId: string): Promise<void> {
  const report = await storage.getAnalysisReport(reportId);
  // Anonymous scans have nobody to remember for.
  if (!report?.userId || !report.url) return;

  const scope = scopeOf(report);
  const transformed = transformReportForApi(report, scope) as { findings?: Finding[] };
  const observed = transformed.findings ?? [];

  const ownerKey = await resolveOwnerKey(report.userId, report.url);
  const result = await recordScan({
    userId: report.userId,
    ownerKey,
    // The same target projectChecklist fingerprinted with, so this scan
    // reconciles against this page's rows and no other page's.
    target: normalizeTarget(report.url),
    observed,
    scope,
    reportId,
  });

  if (result.regressed.length > 0) {
    const apiKeyId = (report.finalScores as { apiKeyId?: string } | null)?.apiKeyId;
    await notifyFindingsRegressed(
      apiKeyId,
      reportId,
      report.url,
      result.regressed.map((f) => ({
        id: f.id,
        ruleId: f.ruleId,
        metric: f.metric,
        severity: f.severity,
      })),
    );
  }
}
