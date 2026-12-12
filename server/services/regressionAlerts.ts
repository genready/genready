/**
 * Who gets a regression email, and what a full site analysis puts in it.
 * Paid plans only, and only while the owner keeps regression alerts on.
 */
import { and, eq, gte, inArray, isNotNull } from 'drizzle-orm';
import { db } from '../db';
import { storage } from '../storage';
import { hasFeature } from '@shared/plans';
import { isAlertableRegression } from '@shared/findings/alertable';
import { findings } from '@shared/schemas/findings';
import { siteAnalysisPages } from '@shared/schemas/domains';
import { resolveEffectivePlan } from './usageService';
import { getDomain } from './domainService';
import { findRunById } from './siteFixPlanLoader';
import { sendRegressionEmail, type RegressionItem } from './regressionEmail';
import type { ReconcileResult } from './findings/lifecycle';

/** Keeps each `IN (...)` list well under the driver's parameter limit. */
const REPORT_ID_BATCH = 500;

export async function regressionEmailRecipient(userId: string): Promise<{ to: string } | null> {
  const user = await storage.getUser(userId);
  if (!user?.email || !user.regressionEmails) return null;
  if (!hasFeature(resolveEffectivePlan(user.plan, user.role), 'monitoring.alerts')) return null;
  return { to: user.email };
}

/**
 * The page findings that regressed during a run: last seen by one of the run's
 * page reports, and regressed no earlier than the run started. Only the ones
 * worth an email (see shared/findings/alertable.ts).
 */
export async function collectRunRegressions(input: {
  userId: string;
  reportIds: string[];
  since: Date;
}): Promise<RegressionItem[]> {
  const { userId, reportIds, since } = input;
  const items: RegressionItem[] = [];
  for (let i = 0; i < reportIds.length; i += REPORT_ID_BATCH) {
    const rows = await db
      .select({
        ruleId: findings.ruleId,
        severity: findings.severity,
        verifiedRuleVersion: findings.verifiedRuleVersion,
      })
      .from(findings)
      .where(
        and(
          eq(findings.userId, userId),
          inArray(findings.lastSeenReportId, reportIds.slice(i, i + REPORT_ID_BATCH)),
          eq(findings.status, 'regressed'),
          gte(findings.regressedAt, since),
        ),
      );
    for (const row of rows) {
      if (isAlertableRegression(row)) items.push({ ruleId: row.ruleId, severity: row.severity });
    }
  }
  return items;
}

async function runPageReportIds(siteAnalysisId: string): Promise<string[]> {
  const rows = await db
    .select({ analysisReportId: siteAnalysisPages.analysisReportId })
    .from(siteAnalysisPages)
    .where(
      and(
        eq(siteAnalysisPages.siteAnalysisId, siteAnalysisId),
        isNotNull(siteAnalysisPages.analysisReportId),
      ),
    );
  return rows.flatMap((r) => (r.analysisReportId ? [r.analysisReportId] : []));
}

/**
 * One email per full site analysis: the site's own regressions plus every
 * page's, so a run that finds ten regressions sends one email, not ten.
 * `siteResult` is the site reconcile, or null when it had nothing to record.
 * A rescan is a few pages the user is watching on screen, so it sends none.
 */
export async function emailSiteRunRegressions(
  siteAnalysisId: string,
  siteResult: ReconcileResult | null,
): Promise<void> {
  const run = await findRunById(siteAnalysisId);
  if (!run || run.kind !== 'full') return;

  const siteItems: RegressionItem[] = (siteResult?.alertable ?? []).map((f) => ({
    ruleId: f.ruleId,
    severity: f.severity,
  }));
  const pageItems = await collectRunRegressions({
    userId: run.userId,
    reportIds: await runPageReportIds(siteAnalysisId),
    since: run.startedAt ?? run.createdAt,
  });
  const items = [...siteItems, ...pageItems];
  if (items.length === 0) return;

  const recipient = await regressionEmailRecipient(run.userId);
  if (!recipient) return;
  const domain = await getDomain(run.domainId);
  if (!domain?.hostname) return;

  await sendRegressionEmail(recipient.to, {
    userId: run.userId,
    host: domain.hostname,
    target: `https://${domain.hostname}`,
    scannedAt: run.completedAt ?? new Date(),
    items,
    link: { kind: 'domain', domainId: run.domainId },
  });
}
