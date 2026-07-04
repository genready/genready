import { getEntitlements } from '@shared/plans';
import { serializeReportForViewer } from '../services/reportSerializer';
import type { ReportSectionId } from '@shared/reportSections';

/**
 * Gate a `transformReportForApi` result by the key owner's plan entitlements.
 * Pure plan-based — no unlock grants via API (spec §3/§4).
 *
 * `transformReportForApi` recomputes scores/details straight from the report's
 * raw `deterministicData`/`aiPromptResults` (those sub-scores are 'open' per
 * shared/reportSections.ts), so the ORIGINAL report stays the input to that
 * transform. We use `serializeReportForViewer`'s `meta.locked` manifest as the
 * paywall-line signal to strip the gated substance that exists in the bespoke
 * API shape:
 *
 * - `recommendations` / `fixChecklist` (section: recommendations/fixChecklist)
 * - verbatim page-extracted text inside `scores.details` (section:
 *   contentDetail) — currently `ai_text.topTellPhrases` / `ai_text.topTellWords`,
 *   the same substance fixChecklistService quotes to explain the "AI Text" fix.
 *   Numeric signals (scores, counts, verdicts, ratios) stay open; extracted
 *   TEXT is what paid plans buy.
 */
export function gateApiReport<
  T extends { recommendations?: unknown; fixChecklist?: unknown; scores?: any },
>(
  report: Record<string, any>,
  transformed: T,
  plan: string,
): T & { locked: ReportSectionId[] } {
  const entitlements = getEntitlements(plan);
  const { locked } = serializeReportForViewer(report, entitlements).meta;

  const gated: T & { locked: ReportSectionId[] } = {
    ...transformed,
    recommendations: locked.includes('recommendations') ? [] : transformed.recommendations,
    fixChecklist: locked.includes('fixChecklist') ? null : transformed.fixChecklist,
    locked,
  };

  if (locked.includes('contentDetail')) {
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
