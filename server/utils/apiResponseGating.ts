import type { FeatureKey } from '@shared/plans';
import type { ReportSectionId } from '@shared/reportSections';

/**
 * Remove from a `transformReportForApi` result what the caller may not read.
 * The caller names the features: `apiReportEntitlements` for a key or an agent,
 * and the plain Free plan for a WordPress scan without an account.
 *
 * This is INDEPENDENT of shared/reportSections.ts: the web report opens
 * `contentDetail` to everyone, but the API keeps it behind
 * `report.recommendations`. Numeric signals (scores, counts, verdicts, ratios)
 * stay open. `recommendations` are the first ten items of the checklist, so
 * they open with it.
 */
const API_FEATURE_BY_SECTION: Record<
  'recommendations' | 'contentDetail' | 'fixChecklist',
  FeatureKey
> = {
  recommendations: 'report.fixChecklist',
  contentDetail: 'report.recommendations',
  fixChecklist: 'report.fixChecklist',
};

export function gateApiReport<
  T extends {
    recommendations?: unknown;
    fixChecklist?: unknown;
    findings?: unknown;
    scores?: any;
  },
>(
  report: Record<string, any>,
  transformed: T,
  entitlements: ReadonlySet<FeatureKey>,
): T & { locked: ReportSectionId[] } {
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
