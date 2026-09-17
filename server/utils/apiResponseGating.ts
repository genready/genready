import { getEntitlements, type FeatureKey } from '@shared/plans';
import type { ReportSectionId } from '@shared/reportSections';

/**
 * Gate a `transformReportForApi` result by the key owner's PLAN entitlements.
 * Pure plan-based — no unlock grants via API (spec §3/§4).
 *
 * This gating is intentionally INDEPENDENT of shared/reportSections.ts: the web
 * report opens `recommendations`/`contentDetail` to everyone, but the paid API
 * keeps them behind `report.recommendations`. Numeric signals (scores, counts,
 * verdicts, ratios) stay open; extracted TEXT and the fix checklist are what
 * paid plans buy.
 */
const API_FEATURE_BY_SECTION: Record<
  'recommendations' | 'contentDetail' | 'fixChecklist',
  FeatureKey
> = {
  recommendations: 'report.recommendations',
  contentDetail: 'report.recommendations',
  fixChecklist: 'report.fixArtifacts',
};

export function gateApiReport<
  T extends {
    recommendations?: unknown;
    fixChecklist?: unknown;
    findings?: unknown;
    scores?: any;
  },
>(report: Record<string, any>, transformed: T, plan: string): T & { locked: ReportSectionId[] } {
  const entitlements = getEntitlements(plan);
  const isLocked = (section: keyof typeof API_FEATURE_BY_SECTION) =>
    !entitlements.has(API_FEATURE_BY_SECTION[section]);

  const locked: ReportSectionId[] = [];
  if (isLocked('recommendations')) locked.push('recommendations');
  if (isLocked('contentDetail')) locked.push('contentDetail');
  if (isLocked('fixChecklist')) locked.push('fixChecklist');

  const gated: T & { locked: ReportSectionId[] } = {
    ...transformed,
    recommendations: isLocked('recommendations') ? [] : transformed.recommendations,
    fixChecklist: isLocked('fixChecklist') ? null : transformed.fixChecklist,
    // Findings are the same artifact keyed by rule, so they follow the
    // checklist's entitlement rather than adding a section of their own.
    findings: isLocked('fixChecklist') ? null : transformed.findings,
    locked,
  };

  if (isLocked('contentDetail')) {
    const aiText = gated.scores?.details?.ai_text;
    if (aiText && ('topTellPhrases' in aiText || 'topTellWords' in aiText)) {
      const { topTellPhrases: _phrases, topTellWords: _words, ...openAiText } = aiText;
      gated.scores = {
        ...gated.scores,
        details: { ...gated.scores.details, ai_text: openAiText },
      };
    }
  }

  return gated;
}
