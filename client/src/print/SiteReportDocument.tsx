/**
 * The Site Health Report as a print document.
 *
 * Mirrors SingleReportDocument's shape: read params, parse branding, gate on
 * one honest `ready` flag from useSiteReportData, and compose the frame plus
 * the site-report blocks. All data mapping happens here; blocks stay pure.
 *
 * The previous-run delta (R23) comes from useSiteReportData too, not a query
 * this document owns: `ready` has to gate it exactly like every other query,
 * or the renderer can capture and cache a PDF while the delta request is
 * still in flight - the same half-rendered-PDF race this design exists to
 * prevent. See task-11-report.md for the endpoint's real envelope.
 */
import { useParams, useSearch } from 'wouter';
import { useSiteReportData } from '@/hooks/use-site-report-data';
import type { AggregatedIssue } from '@/lib/api-domains';
import {
  groupedSectionGrades,
  sectionLabel,
  verdictLine,
  type SectionPageInput,
} from '@shared/siteGrades';
import { isCheckError } from '@shared/siteChecks';
import { PrintDocumentFrame } from './PrintDocumentFrame';
import { parsePrintBranding } from './branding-context';
import { PrintCover } from './blocks/PrintCover';
import { PrintScoreCard } from './blocks/PrintScoreCard';
import { PrintSectionScores } from './blocks/PrintSectionScores';
import { PrintSiteChecks } from './blocks/PrintSiteChecks';
import { PrintFixPlan } from './blocks/PrintFixPlan';
import { PrintRankedPages } from './blocks/PrintRankedPages';

// Same severity ordering fixPlanService.ts uses to sort actions, applied
// here to pick the single worst finding for a page out of every issue whose
// sampled example pages happen to include it.
const SEVERITY_RANK: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };

function primaryIssueFor(url: string, issues: AggregatedIssue[]): string {
  let best: { rank: number; problem: string } | null = null;
  for (const issue of issues) {
    for (const example of issue.examplePages) {
      if (example.url !== url) continue;
      const rank = SEVERITY_RANK[example.severity] ?? 4;
      if (!best || rank < best.rank) best = { rank, problem: example.problem };
    }
  }
  // examplePages is a capped sample (25 per issue), so most pages will not
  // have a matching entry. That is a real gap in the underlying data, not a
  // rendering bug - say so rather than leaving the cell blank.
  return best?.problem ?? 'No specific issue recorded for this page.';
}

export default function SiteReportDocument() {
  const { analysisId } = useParams<{ analysisId: string }>();
  const branding = parsePrintBranding(useSearch());
  const { analysis, pages, domain, fixPlan, issues, delta, ready } = useSiteReportData(analysisId);

  const isComplete = analysis?.status === 'complete';
  const hostname = domain?.hostname ?? '';

  const score = Math.round(analysis?.aggregateScores?.overall ?? 0);
  const checks = analysis?.siteChecks ?? null;
  const agentDetectedCount =
    checks && !isCheckError(checks.agentStandards) ? checks.agentStandards.detectedCount : null;
  const verdict = verdictLine({
    content: analysis?.aggregateScores?.content ?? 0,
    crawlability: analysis?.aggregateScores?.crawlability ?? 0,
    agentDetectedCount,
  });

  // `delta` is the full SiteAnalysisDelta object (or null on a genuine first
  // run - no previous completed run exists). PrintScoreCard's prop is the
  // single overall-score delta, matching what the score ring itself shows -
  // aggregate.overall.delta, not content or crawlability.
  const scoreDelta = delta?.aggregate.overall.delta ?? null;

  const sectionInputs: SectionPageInput[] = pages.map((p) => ({
    url: p.url,
    overall: p.report?.finalScores?.overall ?? null,
    pageType: p.pageType,
  }));
  const grades = groupedSectionGrades(sectionInputs);
  const sections = grades.sections.map((s) => ({
    id: s.section,
    label: sectionLabel(s.section, grades.mode),
    score: Math.round(s.avgOverall),
    pageCount: s.pageCount,
  }));

  const actions = (fixPlan?.actions ?? []).map((a) => ({
    id: a.id,
    title: a.title,
    impactTier: a.impactTier,
    affectedPageCount: a.affectedPageCount,
    siteWide: a.source === 'site_check',
    fix: a.fix,
  }));

  // Only scored pages can be ranked honestly; a page with no report is not a
  // zero (see ranked-pages-table.tsx's identical reasoning).
  const rankedPages = pages
    .filter((p) => p.report?.finalScores?.overall != null)
    .map((p) => ({
      url: p.url,
      pageType: p.pageType,
      score: Math.round(p.report!.finalScores!.overall!),
      primaryIssue: primaryIssueFor(p.url, issues),
    }));

  return (
    <PrintDocumentFrame
      branding={branding}
      ready={ready}
      title={`Site Health Report - ${hostname}`}
    >
      {isComplete && analysis && analysisId && (
        <>
          <PrintCover
            url={hostname ? `https://${hostname}` : ''}
            jobId={analysisId}
            score={score}
            createdAt={analysis.completedAt}
            reportPath={domain ? `/domains/${domain.id}` : undefined}
            title="Site Health Report"
          />
          <PrintScoreCard
            score={score}
            verdict={verdict}
            delta={scoreDelta}
            failedPages={analysis.failedPages}
          />
          <PrintSectionScores sections={sections} />
          <PrintSiteChecks checks={checks} />
          <PrintFixPlan actions={actions} />
          <PrintRankedPages pages={rankedPages} total={rankedPages.length} />
        </>
      )}
    </PrintDocumentFrame>
  );
}
