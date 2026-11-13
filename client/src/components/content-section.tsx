import { Card, CardContent } from '@/components/ui/card';
import { CircularProgress } from '@/components/ui/circular-progress';
import {
  CollapsibleMetric,
  getMetricStatus,
  byWorstFirst,
} from '@/components/ui/collapsible-metric';
import { ScoreRangeBar } from '@/components/ui/score-range-bar';
import { CompactToneAnalysis } from './compact-tone-analysis';
import { LearnMore } from '@/components/ui/learn-more-button';
import { contentCategories, type ContentScoreResult } from '@shared/scoring';
import {
  MIN_TOKENS_FOR_DIVERSITY,
  PASS_SCORE,
  diversityBands,
  diversityPct,
  expectedTtr,
  hasMattr as hasMattrSignal,
  scoreVocabularyDiversity,
  uniqueWordPct,
} from '@shared/contentRepetition';
import { getThinContentThreshold, thinContentImpact } from '@shared/thinContent';

// ── Helpers ────────────────────────────────────────────────────────────────

function getSignalStatus(
  value: number,
  goodThreshold: number,
  warnThreshold: number,
): 'good' | 'warn' | 'bad' {
  if (value >= goodThreshold) return 'good';
  if (value >= warnThreshold) return 'warn';
  return 'bad';
}

function getInverseSignalStatus(
  value: number,
  goodThreshold: number,
  warnThreshold: number,
): 'good' | 'warn' | 'bad' {
  if (value <= goodThreshold) return 'good';
  if (value <= warnThreshold) return 'warn';
  return 'bad';
}

function r(n: number | undefined | null, fallback = 0): number {
  return Math.round(n ?? fallback);
}

function parseToneData(report: any) {
  const toneAnalysis = (report.aiPromptResults as any)?.tone_analysis;
  if (!toneAnalysis?.result) return null;
  try {
    const parsed =
      typeof toneAnalysis.result === 'string'
        ? JSON.parse(toneAnalysis.result)
        : toneAnalysis.result;
    return { raw: toneAnalysis.result, data: parsed.audience_tone_analysis || parsed };
  } catch {
    return null;
  }
}

// ── Props ──────────────────────────────────────────────────────────────────

interface ContentSectionProps {
  report: any;
  contentScoreData: ContentScoreResult;
  contentVerdict?: string | null;
}

// ── Component ──────────────────────────────────────────────────────────────

export function ContentSection({ report, contentScoreData, contentVerdict }: ContentSectionProps) {
  const det = report.deterministicData as any;
  const ai = report.aiPromptResults as any;
  // Locked viewers (contentDetail feature) and pre-pivot reports fetched
  // without the raw blob both land here with det === null; scores still
  // come from the (possibly snapshot-derived) contentScoreData prop.
  const hasDeterministicData = !!report.deterministicData;

  // Written as an escape so the pre-commit em-dash hook doesn't rewrite it.
  const NO_DATA = '\u2014';
  /**
   * Headline value shown next to a metric name. Raw percentages/counts come
   * straight from the deterministic/AI blobs, which are nulled for locked
   * viewers - without this guard the `?? 0` defaults above would render as
   * fabricated "0%" values next to correct snapshot-derived status badges.
   */
  const rawOr = (value: string): string => (hasDeterministicData ? value : NO_DATA);

  // Build set of excluded metric names (categories with score -1)
  const excludedMetrics = new Set<string>();
  for (const cat of contentCategories) {
    const catResult = contentScoreData.categories[cat.name];
    if (!catResult) continue;

    // Whole category excluded for this page type.
    if (catResult.score === -1) {
      for (const m of cat.metrics) excludedMetrics.add(m.name);
      continue;
    }

    // A single metric the scorer skipped. `calculateDetailedContentScore`
    // drops a metric that reports itself unavailable and redistributes its
    // weight, so it never reaches `catResult.metrics`. Without this the row
    // still rendered, reading `score ?? 0` as a flat 0/10 - publishing a
    // measurement we had deliberately withheld. Semantic Cohesion does this
    // whenever the embedding provider is unavailable or uncalibrated, and AI
    // Text does it whenever the page is too short to judge.
    for (const m of cat.metrics) {
      if (!(m.name in catResult.metrics)) excludedMetrics.add(m.name);
    }
  }

  // Build flat metric score map from contentScoreData
  const metricScores: Record<string, number> = {};
  for (const catResult of Object.values(contentScoreData.categories)) {
    if (catResult.score === -1) continue;
    for (const [name, score] of Object.entries(catResult.metrics)) {
      metricScores[name] = score;
    }
  }

  // Overall score as percentage
  const overallPct = r(contentScoreData.overall * 10);

  // Description from AI
  const pageDescription = ai?.page_description?.result;

  // Tone data
  const toneInfo = parseToneData(report);
  const toneSuitability = toneInfo?.data?.suitability_assessment || '';

  // ── Metric data extraction ──────────────────────────────────────────────

  // 1. Entity-to-Token Ratio
  const entityRatio = det?.density_signals?.entityRatio ?? 0;
  const entityScore = metricScores['Entity-to-Token Ratio'] ?? 5;
  const entityCount = det?.density_signals?.entityCount ?? 0;
  const topicCount = det?.density_signals?.topicCount ?? 0;
  const nounPhraseCount = det?.density_signals?.nounChunkCount ?? 0;
  const numberDateCount = det?.density_signals?.numericCount ?? 0;
  const totalTokens =
    det?.density_signals?.totalTokens ?? det?.helpful_content_signals?.word_count ?? 0;
  const entityStatus = getSignalStatus(Math.round(entityScore), 8, 4);

  // 2. Filler Words (formerly Fluff/Bloat Penalty)
  const fluffPercentage = det?.density_signals?.fluffPercentage ?? 0;
  const fluffScore = metricScores['Filler Words'] ?? 5;
  const wordCount = det?.helpful_content_signals?.word_count ?? 0;
  const paragraphCount = det?.helpful_content_signals?.paragraphs_count ?? 0;
  const avgSentenceLength = det?.readability_metrics?.avg_sentence_length ?? 0;
  const readingEase = det?.readability_metrics?.flesch_reading_ease ?? 0;
  const gradeLevel = det?.readability_metrics?.flesch_kincaid_grade ?? 0;
  const complexWords = det?.readability_metrics?.complex_words_percentage ?? 0;
  const passiveVoice = det?.readability_metrics?.passive_voice_percentage ?? 0;
  const fluffStatus = getSignalStatus(Math.round(fluffScore), 8, 4);

  // 3. Outbound Citation Density
  const bodyExternalLinks = det?.factuality_signals?.body_external_links ?? 0;
  const bodyLinkDensity = det?.factuality_signals?.body_external_link_density ?? 0;
  const citationScore = metricScores['Outbound Citation Density'] ?? 5;
  const linkAnalysis = det?.structural_analysis?.link_analysis;
  const internalLinks = linkAnalysis?.internal_links ?? 0;
  const totalPageExternalLinks = linkAnalysis?.external_links ?? 0;
  // Display body-only links as "citations in content" - these are the real source references.
  // Whole-page count includes nav/footer links which aren't citations.
  const contentCitations = bodyExternalLinks;
  const citationStatus = getSignalStatus(Math.round(citationScore), 8, 4);

  // 5. Semantic Cohesion
  const vectorConsensus = ai?.vector_consensus;
  const cohesionScore = metricScores['Semantic Cohesion'] ?? 5;
  const cohesionRaw = vectorConsensus?.score ?? 0;
  const chunkCount = vectorConsensus?.chunkCount ?? 0;
  const topSimilarities = vectorConsensus?.topSimilarities ?? [];
  const bestSimilarity = topSimilarities.length > 0 ? Math.max(...topSimilarities) : 0;
  const cohesionStatus = getSignalStatus(Math.round(cohesionScore), 8, 4);

  // 6. DOM Heading Cleanliness
  const headingScore = metricScores['DOM Heading Cleanliness'] ?? 5;
  const headingStructure = det?.structural_analysis?.heading_structure;
  const h1Count = headingStructure?.h1_count ?? 0;
  const h2Count = headingStructure?.h2_count ?? 0;
  const h3Count = headingStructure?.h3_count ?? 0;
  const h4Count = headingStructure?.h4_count ?? 0;
  const h5Count = headingStructure?.h5_count ?? 0;
  const h6Count = headingStructure?.h6_count ?? 0;
  const totalHeadings = h1Count + h2Count + h3Count + h4Count + h5Count + h6Count;
  const properHierarchy = headingStructure?.proper_hierarchy ?? true;
  const headingViolations = det?.structural_signals?.heading_hierarchy_violations ?? 0;
  const duplicateCount = det?.structural_signals?.duplicate_heading_count ?? 0;
  const duplicateHeadings: string[] = det?.structural_signals?.duplicate_headings ?? [];
  const headingIssues: string[] = [];
  if (h1Count === 0) headingIssues.push('No H1 tag found');
  if (h1Count > 1) headingIssues.push(`Multiple H1 tags (${h1Count})`);
  if (headingViolations > 0)
    headingIssues.push(`${headingViolations} hierarchy skip${headingViolations > 1 ? 's' : ''}`);
  if (duplicateCount > 0)
    headingIssues.push(`${duplicateCount} duplicate heading${duplicateCount > 1 ? 's' : ''}`);

  // 7. Table/List Density
  const tableListDensity = det?.structural_signals?.table_list_density ?? 0;
  const tableListScore = metricScores['Table/List Density'] ?? 5;
  const listsCount = det?.helpful_content_signals?.lists_count ?? 0;
  const tableCount = det?.helpful_content_signals?.table_count ?? 0;
  const faqSections = det?.helpful_content_signals?.faq_sections ?? 0;
  const tableListStatus = getSignalStatus(Math.round(tableListScore), 8, 4);

  // 8. JSON-LD Schema
  const jsonLdScore = metricScores['JSON-LD Schema'] ?? 1;
  const enhancedSchema = det?.enhanced_schema_analysis;
  const basicSchema = det?.schema_analysis;
  const schemas = enhancedSchema?.schemas ?? [];
  const schemaTypes = schemas.map((s: any) => s?.['@type'] || s?.type).filter(Boolean);
  const validationErrors = enhancedSchema?.validationErrors ?? basicSchema?.schema_errors ?? [];
  const hasSchema = schemas.length > 0 || basicSchema?.structured_data_present;
  const jsonLdStatus = getSignalStatus(Math.round(jsonLdScore), 8, 4);
  const jsonLdRaw = !hasSchema ? 'Missing' : 'Present';
  const jsonLdMarker =
    jsonLdStatus === 'good' ? 'Valid' : jsonLdStatus === 'warn' ? 'Has errors' : 'No schema';

  // 10. Metadata Freshness
  const freshnessScore = metricScores['Metadata Freshness'] ?? 5;
  const publishedDate =
    report.contentPublishedDate || det?.enhanced_schema_analysis?.datePublished || '';
  const lastUpdatedDate =
    report.contentLastUpdatedDate || det?.enhanced_schema_analysis?.dateModified || '';
  const mostRecentDateStr = lastUpdatedDate || publishedDate;
  let daysSinceUpdate: number | null = null;
  if (mostRecentDateStr) {
    try {
      const d = new Date(mostRecentDateStr);
      if (!isNaN(d.getTime())) {
        daysSinceUpdate = Math.floor((Date.now() - d.getTime()) / (1000 * 60 * 60 * 24));
      }
    } catch {}
  }
  const formatDate = (dateStr: string) => {
    try {
      const d = new Date(dateStr);
      if (!isNaN(d.getTime())) {
        return d.toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' });
      }
    } catch {}
    return dateStr;
  };
  const freshnessRaw = mostRecentDateStr ? formatDate(mostRecentDateStr) : 'No date';
  const freshnessMarker = daysSinceUpdate != null ? `${daysSinceUpdate} days` : 'No date';
  const freshnessValue = daysSinceUpdate ?? 500;
  const freshnessStatus = getSignalStatus(Math.round(freshnessScore), 8, 4);

  // 11. Content Repetition
  const originalityScore = metricScores['Content Repetition'] ?? 5;
  const originalityStatus = getSignalStatus(Math.round(originalityScore), 8, 4);
  const uniquenessSignals = det?.uniqueness_signals;
  const duplicateSignals =
    det?.duplicate_signals ||
    det?.sentence_redundancy ||
    (report.aiPromptResults as any)?.sentence_redundancy;
  // `duplicatePct` is the current field; `redundantPct` is the pre-2026-09 name.
  const duplicatePct = duplicateSignals?.duplicatePct ?? duplicateSignals?.redundantPct ?? 0;
  const duplicatePairs: { sentenceA: string; sentenceB: string; similarity: number }[] =
    duplicateSignals?.pairs ?? [];
  const uniqueTokens = uniquenessSignals?.uniqueTokens ?? 0;
  const ttrTotalTokens = uniquenessSignals?.totalTokens ?? 0;
  const uniqueWordShare = uniqueWordPct(uniquenessSignals) ?? 0;
  // The number the score is actually computed from: MATTR where the page is long
  // enough for it, otherwise the plain unique-word share.
  const diversityShare = diversityPct(uniquenessSignals) ?? 0;
  const hasMattr = hasMattrSignal(uniquenessSignals);
  const diversityInsufficient =
    !!uniquenessSignals?.insufficientText || ttrTotalTokens < MIN_TOKENS_FOR_DIVERSITY;

  // True when the page would have scored better without its repeated sentences -
  // the fix is to merge them, not to reach for a thesaurus.
  const duplicateDominates =
    duplicatePct > 0 &&
    scoreVocabularyDiversity(uniquenessSignals) >= PASS_SCORE &&
    originalityScore < PASS_SCORE;

  /**
   * Red/amber/green bands for the Content Repetition bar, taken from the scorer
   * itself rather than written out by hand. The thresholds move with page length
   * and with the duplicate penalty, so hardcoding them is how the bar and the
   * badge drifted apart in the first place.
   */
  const repetitionBar = (() => {
    if (!ttrTotalTokens || diversityInsufficient) return null;
    // Normalised, because legacy reports store the penalty as `redundantPct`
    // and the scorer only reads `duplicatePct`.
    const { failBelow, passAbove } = diversityBands(uniquenessSignals, {
      duplicatePct,
      totalSentences: duplicateSignals?.totalSentences,
      error: duplicateSignals?.error,
    });
    // Frame the bands with margin on both sides, and keep the marker in view.
    const points = [failBelow, passAbove, diversityShare].filter((v): v is number => v != null);
    const min = Math.max(0, Math.floor((Math.min(...points) - 12) / 5) * 5);
    const max = Math.min(100, Math.ceil((Math.max(...points) + 12) / 5) * 5);
    const span = max - min;
    const frac = (from: number, to: number) => Math.max(0, (to - from) / span);

    const fail = Math.min(max, Math.max(min, failBelow));
    const pass = passAbove == null ? max : Math.min(max, Math.max(fail, passAbove));

    const segments = [
      { size: frac(min, fail), color: 'red' as const, label: `<${Math.round(fail)}%` },
      {
        size: frac(fail, pass),
        color: 'amber' as const,
        label: `${Math.round(fail)}-${Math.round(pass)}%`,
      },
      { size: frac(pass, max), color: 'green' as const, label: `${Math.round(pass)}%+` },
    ].filter((seg) => seg.size > 0.001);

    // A bar with one band has no boundary to name, and "<100%" under a solid red
    // rail reads as a threshold rather than as "nothing here passes".
    if (segments.length === 1) segments[0] = { ...segments[0], label: '' };

    return {
      min,
      max,
      segments,
      hasPassBand: passAbove != null,
      everythingFails: segments.length === 1 && segments[0].color === 'red',
      passBlockedBy: (duplicatePct > 0 ? 'duplicates' : 'length') as 'duplicates' | 'length',
    };
  })();

  // 12. AI Text Detection
  const aiTextSignals = det?.ai_text_signals;
  const aiTextScore = metricScores['AI Text'] ?? -1;
  const aiTextVerdict: 'pass' | 'warn' | 'fail' = aiTextSignals?.verdict ?? 'pass';
  const aiTextConfidence: string = aiTextSignals?.confidence ?? 'low';
  const aiTextTriggered: number = aiTextSignals?.triggeredFamilies ?? 0;
  const aiTextPhrases: string[] = aiTextSignals?.topTellPhrases ?? [];
  const aiTextWords: { word: string; count: number }[] = aiTextSignals?.topTellWords ?? [];

  // 13. Tone Analysis (score not from categories - use modifier or a fixed display)
  // Tone doesn't have a numeric metric score in contentCategories, treat as informational

  // ── Metric definitions for rendering ────────────────────────────────────

  type MetricDef = {
    name: string;
    rawValue: string;
    score: number;
    status: 'pass' | 'average' | 'fail';
    children: React.ReactNode;
  };

  // Map signal status to badge status
  function toBadge(s: 'good' | 'warn' | 'bad'): 'pass' | 'average' | 'fail' {
    return s === 'good' ? 'pass' : s === 'warn' ? 'average' : 'fail';
  }

  const allMetrics: MetricDef[] = [];

  // Helper for section headings in expanded content
  const SectionLabel = ({ children }: { children: React.ReactNode }) => (
    <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mt-4 mb-1 first:mt-0">
      {children}
    </p>
  );
  const YourResult = ({ children }: { children: React.ReactNode }) => (
    <p className="text-sm text-slate-600 mt-1">{children}</p>
  );
  const Detail = ({ label, value }: { label: string; value: React.ReactNode }) => (
    <div className="flex gap-1 text-xs text-slate-600">
      <span className="text-slate-500">{label}:</span>
      <span>{value}</span>
    </div>
  );
  const Tip = ({ children }: { children: React.ReactNode }) => (
    <li className="text-xs text-slate-500">{children}</li>
  );

  // 1. Entity-to-Token Ratio
  if (!excludedMetrics.has('Entity-to-Token Ratio')) {
    allMetrics.push({
      name: 'Facts & Details',
      rawValue: rawOr(`${r(entityRatio)}%`),
      score: entityScore,
      status: toBadge(entityStatus),
      children: (
        <>
          <SectionLabel>Why it matters</SectionLabel>
          <p className="text-xs text-slate-600">
            AI systems extract named entities (people, places, numbers) to build knowledge. A higher
            entity ratio means more citable facts per word.
          </p>
          <SectionLabel>Your score</SectionLabel>
          <ScoreRangeBar
            currentValue={Math.round(entityRatio)}
            markerLabel={`${r(entityRatio)}%`}
            min={0}
            max={25}
            segments={[
              { size: 0.2, color: 'red', label: '<5%' },
              { size: 0.2, color: 'amber', label: '5–10%' },
              { size: 0.6, color: 'green', label: '≥10%' },
            ]}
          />
          <YourResult>
            {entityStatus === 'good'
              ? 'Rich in real information - your content is packed with specific, citable entities.'
              : entityStatus === 'warn'
                ? 'Average information density - adding more specific names, numbers and dates would help.'
                : 'Low on facts - your content needs more specific entities, names, and data points.'}
          </YourResult>
          <SectionLabel>Details</SectionLabel>
          <div className="space-y-0.5">
            <Detail label="Entities found" value={entityCount} />
            {topicCount > 0 && <Detail label="Topics" value={topicCount} />}
            {nounPhraseCount > 0 && <Detail label="Noun phrases" value={nounPhraseCount} />}
            {numberDateCount > 0 && <Detail label="Numbers/dates" value={numberDateCount} />}
            <Detail label="Total tokens" value={totalTokens} />
          </div>

          <SectionLabel>How to improve</SectionLabel>
          <ul className="list-disc list-inside space-y-1">
            <Tip>Replace vague phrases like "experts say" with named sources</Tip>
            <Tip>Add specific statistics, percentages, and dates</Tip>
            <Tip>Mention real people, companies, and locations</Tip>
          </ul>
        </>
      ),
    });
  }

  // 2. Filler Words
  if (!excludedMetrics.has('Filler Words')) {
    allMetrics.push({
      name: 'Filler Words',
      rawValue: rawOr(`${r(fluffPercentage)}% filler`),
      score: fluffScore,
      status: toBadge(fluffStatus),
      children: (
        <>
          <SectionLabel>Why it matters</SectionLabel>
          <p className="text-xs text-slate-600">
            Filler words and padding phrases dilute your key messages. AI extracts information more
            efficiently from lean, focused content.
          </p>
          <SectionLabel>Your score</SectionLabel>
          <ScoreRangeBar
            currentValue={Math.round(fluffPercentage)}
            markerLabel={`${r(fluffPercentage)}% filler`}
            min={0}
            max={30}
            segments={[
              { size: 0.33, color: 'green', label: '≤6%' },
              { size: 0.34, color: 'amber', label: '6–15%' },
              { size: 0.33, color: 'red', label: '>15%' },
            ]}
          />
          <YourResult>
            {fluffStatus === 'good'
              ? 'Clean, concise writing with minimal filler words.'
              : fluffStatus === 'warn'
                ? 'Some filler detected - trimming padding phrases would sharpen your content.'
                : 'Too many filler words - padding phrases are diluting your key messages.'}
          </YourResult>
          <SectionLabel>Details</SectionLabel>
          <div className="space-y-0.5">
            <Detail label="Word count" value={wordCount} />
            {paragraphCount > 0 && <Detail label="Paragraphs" value={paragraphCount} />}
            <Detail
              label="Avg sentence length"
              value={
                <>
                  {r(avgSentenceLength)} words
                  {avgSentenceLength > 25 ? (
                    <span className="text-amber-600 ml-1">(long - aim for under 25)</span>
                  ) : avgSentenceLength < 10 ? (
                    <span className="text-amber-600 ml-1">(very short)</span>
                  ) : (
                    <span className="text-emerald-700 ml-1">(good)</span>
                  )}
                </>
              }
            />
            <Detail
              label="Reading ease"
              value={
                <>
                  {r(readingEase)}/100{' '}
                  <span className="text-slate-400">
                    (
                    {readingEase >= 80
                      ? 'very easy'
                      : readingEase >= 60
                        ? 'standard'
                        : readingEase >= 30
                          ? 'difficult'
                          : 'very difficult'}
                    )
                  </span>
                </>
              }
            />
            <Detail
              label="Grade level"
              value={
                <>
                  {r(gradeLevel)}{' '}
                  <span className="text-slate-400">
                    (
                    {gradeLevel <= 8
                      ? 'general audience'
                      : gradeLevel <= 12
                        ? 'high school'
                        : 'academic'}
                    )
                  </span>
                </>
              }
            />
            {complexWords > 15 && (
              <Detail
                label="Complex words"
                value={
                  <>
                    <span className="text-amber-600">{r(complexWords)}%</span>{' '}
                    <span className="text-slate-400">(aim for under 15%)</span>
                  </>
                }
              />
            )}
            {passiveVoice > 10 && (
              <Detail
                label="Passive voice"
                value={
                  <>
                    <span className="text-amber-600">{r(passiveVoice)}%</span>{' '}
                    <span className="text-slate-400">(aim for under 10%)</span>
                  </>
                }
              />
            )}
          </div>
          {(() => {
            const fluffWords = det?.density_signals?.fluffWords as
              { word: string; count: number }[] | undefined;
            if (fluffWords && fluffWords.length > 0) {
              return (
                <>
                  <SectionLabel>Filler words found</SectionLabel>
                  <div className="flex flex-wrap gap-1.5">
                    {fluffWords.map((fw) => (
                      <span
                        key={fw.word}
                        className="inline-flex items-center gap-1 px-2 py-0.5 text-xs rounded-full bg-amber-100 text-amber-800"
                      >
                        {fw.word} <span className="font-semibold">({fw.count})</span>
                      </span>
                    ))}
                  </div>
                </>
              );
            }
            return null;
          })()}
          <SectionLabel>How to improve</SectionLabel>
          <ul className="list-disc list-inside space-y-1">
            <Tip>Cut unnecessary qualifiers: "very", "really", "extremely"</Tip>
            <Tip>Replace vague descriptions with specific data</Tip>
            <Tip>Break long sentences into shorter, punchier ones</Tip>
          </ul>
        </>
      ),
    });
  }

  // 3. Outbound Citation Density
  if (!excludedMetrics.has('Outbound Citation Density')) {
    allMetrics.push({
      name: 'Links to Sources',
      rawValue: rawOr(`${contentCitations} in content`),
      score: citationScore,
      status: toBadge(citationStatus as 'good' | 'warn' | 'bad'),
      children: (
        <>
          <SectionLabel>Why it matters</SectionLabel>
          <p className="text-xs text-slate-600">
            Outbound links to credible sources signal well-researched content. AI trusts pages that
            cite their sources.
          </p>
          <SectionLabel>Your score</SectionLabel>
          <ScoreRangeBar
            currentValue={contentCitations}
            markerLabel={`${contentCitations} source links`}
            min={0}
            max={10}
            segments={[
              { size: 0.1, color: 'red', label: '0' },
              { size: 0.2, color: 'amber', label: '1–2' },
              { size: 0.7, color: 'green', label: '≥3' },
            ]}
          />
          <YourResult>
            {citationStatus === 'good'
              ? 'Good citation practice - your content links to external sources.'
              : citationStatus === 'warn'
                ? 'Few citations - adding more source links would boost credibility.'
                : 'No outbound citations - AI may see your claims as unsupported.'}
          </YourResult>
          <SectionLabel>Details</SectionLabel>
          <div className="space-y-0.5">
            <Detail
              label="Source links in content"
              value={`${contentCitations}${totalTokens > 0 ? ` (${r(bodyLinkDensity)} per 1,000 words)` : ''}`}
            />
            {totalPageExternalLinks > contentCitations && (
              <Detail
                label="External links on page (incl. nav/footer)"
                value={totalPageExternalLinks}
              />
            )}
            <Detail label="Internal links" value={internalLinks} />
          </div>
          <SectionLabel>How to improve</SectionLabel>
          <ul className="list-disc list-inside space-y-1">
            <Tip>Link to original sources when citing statistics</Tip>
            <Tip>Reference published studies, reports, or official documentation</Tip>
            <Tip>Add links to authoritative industry sources</Tip>
          </ul>
        </>
      ),
    });
  }

  // 5. Semantic Cohesion
  if (!excludedMetrics.has('Semantic Cohesion')) {
    allMetrics.push({
      name: 'Topic Focus',
      rawValue: rawOr(`${r(cohesionRaw)}/10`),
      score: cohesionScore,
      status: toBadge(cohesionStatus),
      children: (
        <>
          <SectionLabel>Why it matters</SectionLabel>
          <p className="text-xs text-slate-600">
            AI checks whether your body content delivers on what the title promises. High cohesion
            means confident topic matching.
          </p>
          <SectionLabel>Your score</SectionLabel>
          <ScoreRangeBar
            currentValue={Math.round(cohesionRaw)}
            markerLabel={`${r(cohesionRaw)}/10`}
            min={0}
            max={10}
            segments={[
              { size: 0.4, color: 'red', label: '<4' },
              { size: 0.4, color: 'amber', label: '4–8' },
              { size: 0.2, color: 'green', label: '≥8' },
            ]}
          />
          <YourResult>
            {cohesionStatus === 'good'
              ? 'Excellent alignment between your title and content.'
              : cohesionStatus === 'warn'
                ? 'Moderate cohesion - some sections may drift from the main topic.'
                : 'Low cohesion - your content may not deliver on what the title promises.'}
          </YourResult>
          <SectionLabel>Details</SectionLabel>
          <div className="space-y-0.5">
            <Detail label="Chunks analyzed" value={chunkCount} />
            {vectorConsensus?.median != null && (
              <Detail
                label="Median similarity"
                value={`${Math.round(vectorConsensus.median * 100)}%`}
              />
            )}
            {bestSimilarity > 0 && (
              <Detail
                label="Best chunk-to-title similarity"
                value={`${r(bestSimilarity * 100)}%`}
              />
            )}
          </div>
          {(() => {
            const drifting = vectorConsensus?.driftingChunks as
              { text: string; similarity: number }[] | undefined;
            if (drifting && drifting.length > 0) {
              return (
                <>
                  <SectionLabel>Off-topic sections</SectionLabel>
                  <div className="space-y-2">
                    {drifting.map((chunk: { text: string; similarity: number }, i: number) => (
                      <div key={i} className="p-2 bg-amber-50 rounded border border-amber-100">
                        <p className="text-xs text-slate-600 line-clamp-2">
                          &quot;{chunk.text}&quot;
                        </p>
                        <p className="text-[10px] text-amber-700 mt-1">
                          {Math.round(chunk.similarity * 100)}% relevance to title
                        </p>
                      </div>
                    ))}
                  </div>
                </>
              );
            }
            return null;
          })()}
          <SectionLabel>How to improve</SectionLabel>
          <ul className="list-disc list-inside space-y-1">
            <Tip>Ensure every section relates back to your main topic</Tip>
            <Tip>Remove tangential content that drifts from the title's promise</Tip>
            <Tip>Make your title accurately reflect the article's scope</Tip>
          </ul>
        </>
      ),
    });
  }

  // 6. DOM Heading Cleanliness
  if (!excludedMetrics.has('DOM Heading Cleanliness')) {
    allMetrics.push({
      name: 'Heading Structure',
      rawValue: `${r(headingScore)}/10`,
      score: headingScore,
      status: headingScore >= 8 ? 'pass' : headingScore >= 4 ? 'average' : 'fail',
      children: (
        <>
          <SectionLabel>Why it matters</SectionLabel>
          <p className="text-xs text-slate-600">
            AI uses heading hierarchy to understand your content's structure. Clean H1→H2→H3 order
            helps AI parse and cite specific sections.
          </p>
          <SectionLabel>Your score</SectionLabel>
          <ScoreRangeBar
            currentValue={Math.round(headingScore)}
            markerLabel={`${r(headingScore)}/10`}
            min={0}
            max={10}
            segments={[
              { size: 0.4, color: 'red', label: 'Broken' },
              { size: 0.4, color: 'amber', label: 'Minor issues' },
              { size: 0.2, color: 'green', label: 'Clean' },
            ]}
          />
          <YourResult>
            {headingIssues.length === 0
              ? 'Clean heading hierarchy - well-structured for AI parsing.'
              : `Found ${headingIssues.length} issue${headingIssues.length > 1 ? 's' : ''} with your heading structure.`}
          </YourResult>
          <SectionLabel>Details</SectionLabel>
          <div className="space-y-0.5">
            <Detail label="H1 tags" value={h1Count} />
            <Detail label="H2 tags" value={h2Count} />
            <Detail label="H3 tags" value={h3Count} />
            {(h4Count > 0 || h5Count > 0 || h6Count > 0) && (
              <Detail label="H4–H6 tags" value={h4Count + h5Count + h6Count} />
            )}
            <Detail label="Total headings" value={totalHeadings} />
            <Detail
              label="Proper hierarchy"
              value={properHierarchy && headingViolations === 0 ? 'Yes' : 'No'}
            />
            {headingViolations > 0 && (
              <Detail
                label="Hierarchy violations"
                value={
                  <>
                    <span className="text-amber-600">{headingViolations}</span>{' '}
                    <span className="text-slate-400">(e.g., H1 → H3 skips H2)</span>
                  </>
                }
              />
            )}
            {duplicateCount > 0 && (
              <Detail
                label="Duplicate headings"
                value={<span className="text-amber-600">{duplicateCount}</span>}
              />
            )}
          </div>
          {(() => {
            const headingDetailsData = det?.structural_signals?.heading_details as
              { level: number; text: string; issue?: string }[] | undefined;
            if (headingDetailsData && headingDetailsData.length > 0) {
              const issueHeadings = headingDetailsData.filter((h) => h.issue);
              if (issueHeadings.length === 0) {
                return (
                  <p className="text-xs text-emerald-700 mt-2">
                    All headings are properly structured
                  </p>
                );
              }
              return (
                <div className="mt-2 space-y-0.5">
                  {issueHeadings.map((h, i) => (
                    <div key={i} className="flex items-center gap-1.5 text-xs">
                      <span className="text-slate-600 font-mono">H{h.level}:</span>
                      <span className="text-slate-600 truncate">"{h.text}"</span>
                      {h.issue === 'duplicate' && (
                        <span className="shrink-0 px-1.5 py-0.5 rounded text-[10px] font-medium bg-amber-100 text-amber-700">
                          duplicate
                        </span>
                      )}
                      {h.issue === 'hierarchy_skip' && (
                        <span className="shrink-0 px-1.5 py-0.5 rounded text-[10px] font-medium bg-red-100 text-red-700">
                          hierarchy skip
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              );
            }
            return null;
          })()}
          <SectionLabel>How to improve</SectionLabel>
          <ul className="list-disc list-inside space-y-1">
            <Tip>Use exactly one H1 tag for the page title</Tip>
            <Tip>Follow H1→H2→H3 order without skipping levels</Tip>
            <Tip>Remove duplicate headings - each should be unique</Tip>
          </ul>
        </>
      ),
    });
  }

  // 7. Table/List Density
  if (!excludedMetrics.has('Table/List Density')) {
    allMetrics.push({
      name: 'Tables and Lists',
      rawValue: rawOr(`${r(tableListDensity)}%`),
      score: tableListScore,
      status: toBadge(tableListStatus),
      children: (
        <>
          <SectionLabel>Why it matters</SectionLabel>
          <p className="text-xs text-slate-600">
            Tables and lists are easy for AI to parse and extract into direct answers. Structured
            content gets cited more often.
          </p>
          <SectionLabel>Your score</SectionLabel>
          <ScoreRangeBar
            currentValue={Math.round(tableListDensity)}
            markerLabel={`${r(tableListDensity)}%`}
            min={0}
            max={25}
            segments={[
              { size: 0.2, color: 'red', label: '<5%' },
              { size: 0.2, color: 'amber', label: '5–10%' },
              { size: 0.6, color: 'green', label: '≥10%' },
            ]}
          />
          <YourResult>
            {tableListStatus === 'good'
              ? 'Good use of structured elements - tables and lists help AI extract your content.'
              : tableListStatus === 'warn'
                ? 'Some structured content - adding more lists or tables would help.'
                : 'Very little structured content - AI struggles to extract specific data from plain paragraphs.'}
          </YourResult>
          <SectionLabel>Details</SectionLabel>
          <div className="space-y-0.5">
            <Detail label="Structured content" value={`${r(tableListDensity)}% of words`} />
            <Detail label="Lists found" value={listsCount} />
            <Detail label="Tables found" value={tableCount} />
            {faqSections > 0 && <Detail label="FAQ sections" value={faqSections} />}
          </div>
          <SectionLabel>How to improve</SectionLabel>
          <ul className="list-disc list-inside space-y-1">
            <Tip>Convert comparisons into HTML tables</Tip>
            <Tip>Use ordered lists for step-by-step processes</Tip>
            <Tip>Add a summary table for data-heavy sections</Tip>
          </ul>
        </>
      ),
    });
  }

  // 8. JSON-LD Schema
  if (!excludedMetrics.has('JSON-LD Schema')) {
    allMetrics.push({
      name: 'Schema Markup',
      rawValue: rawOr(jsonLdRaw),
      score: jsonLdScore,
      status: toBadge(jsonLdStatus as 'good' | 'warn' | 'bad'),
      children: (
        <>
          <SectionLabel>Why it matters</SectionLabel>
          <p className="text-xs text-slate-600">
            JSON-LD structured data tells AI exactly what your content is about, who wrote it, and
            when - without guessing.
          </p>
          <SectionLabel>Your score</SectionLabel>
          <ScoreRangeBar
            currentValue={jsonLdScore}
            markerLabel={jsonLdMarker}
            min={0}
            max={10}
            segments={[
              { size: 0.4, color: 'red', label: 'No schema' },
              { size: 0.2, color: 'amber', label: 'Has errors' },
              { size: 0.4, color: 'green', label: 'Valid' },
            ]}
          />
          <YourResult>
            {jsonLdStatus === 'good'
              ? 'Valid structured data found - AI can parse your content metadata with confidence.'
              : jsonLdStatus === 'warn'
                ? 'Schema found but has validation errors that may confuse AI parsers.'
                : 'No structured data - AI has to guess your content type, author, and dates.'}
          </YourResult>
          <SectionLabel>Details</SectionLabel>
          <div className="space-y-0.5">
            {schemaTypes.length > 0 && (
              <Detail label="Schemas found" value={schemaTypes.join(', ')} />
            )}
            {validationErrors.length > 0 && (
              <>
                <p className="text-xs text-slate-400 mt-1 mb-0.5">Validation errors:</p>
                <ul className="list-disc list-inside space-y-0.5">
                  {validationErrors.slice(0, 5).map((err: any, i: number) => (
                    <li key={i} className="text-xs text-red-500">
                      {typeof err === 'string' ? err : err?.message || JSON.stringify(err)}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
          <SectionLabel>How to improve</SectionLabel>
          <ul className="list-disc list-inside space-y-1">
            <Tip>Add Article or WebPage JSON-LD schema with author, datePublished, headline</Tip>
            <Tip>
              Use Google's Rich Results Test or the Schema Markup Validator to check your markup
            </Tip>
            <Tip>Fix any validation errors shown above</Tip>
          </ul>
        </>
      ),
    });
  }

  // 10. Metadata Freshness
  if (!excludedMetrics.has('Metadata Freshness')) {
    allMetrics.push({
      name: 'Freshness',
      rawValue: freshnessRaw,
      score: freshnessScore,
      status: toBadge(freshnessStatus as 'good' | 'warn' | 'bad'),
      children: (
        <>
          <SectionLabel>Why it matters</SectionLabel>
          <p className="text-xs text-slate-600">
            AI systems prefer recent content. Clear publication and update dates help AI assess
            whether your information is current.
          </p>
          <SectionLabel>Your score</SectionLabel>
          {daysSinceUpdate != null ? (
            <ScoreRangeBar
              currentValue={freshnessValue}
              markerLabel={freshnessMarker}
              min={0}
              max={500}
              segments={[
                { size: 0.18, color: 'green', label: '≤90 days' },
                { size: 0.55, color: 'amber', label: '90–365 days' },
                { size: 0.27, color: 'red', label: '>365 days' },
              ]}
            />
          ) : (
            <p className="text-xs text-slate-500 italic py-2">
              No publication or update date detected in page metadata
            </p>
          )}
          <YourResult>
            {freshnessStatus === 'good'
              ? 'Recently updated - AI will treat this as current content.'
              : freshnessStatus === 'warn'
                ? 'Getting stale - consider updating to signal freshness to AI.'
                : daysSinceUpdate == null
                  ? 'No date found - AI cannot assess how fresh your content is.'
                  : 'Outdated - AI may skip this in favor of newer sources.'}
          </YourResult>
          <SectionLabel>Details</SectionLabel>
          <div className="space-y-0.5">
            <Detail
              label="Published"
              value={publishedDate ? formatDate(publishedDate) : 'Not found'}
            />
            <Detail
              label="Last updated"
              value={lastUpdatedDate ? formatDate(lastUpdatedDate) : 'Not found'}
            />
            {daysSinceUpdate != null && (
              <Detail label="Days since update" value={daysSinceUpdate} />
            )}
          </div>
          {(() => {
            const tempRefs = det?.freshness_signals?.temporal_references ?? 0;
            if (tempRefs > 0) {
              return <Detail label="Time references in text" value={tempRefs} />;
            }
            return null;
          })()}
          <SectionLabel>How to improve</SectionLabel>
          <ul className="list-disc list-inside space-y-1">
            <Tip>Add article:published_time and article:modified_time OG meta tags</Tip>
            <Tip>Include datePublished and dateModified in JSON-LD schema</Tip>
            <Tip>Regularly review and update content to keep dates current</Tip>
          </ul>
        </>
      ),
    });
  }

  // 11. Content Repetition
  // Duplicate-sentence data is only meaningful when the detector actually ran
  const hasDuplicateData = !!(
    duplicateSignals &&
    !duplicateSignals.error &&
    duplicateSignals.totalSentences
  );

  if (!excludedMetrics.has('Content Repetition')) {
    allMetrics.push({
      name: 'Content Repetition',
      rawValue: rawOr(
        diversityInsufficient
          ? 'Too little text'
          : hasDuplicateData && duplicatePct > 0
            ? `${r(diversityShare)}% ${hasMattr ? 'varied' : 'distinct'}, ${r(duplicatePct)}% repeated`
            : `${r(diversityShare)}% ${hasMattr ? 'varied wording' : 'distinct words'}`,
      ),
      score: originalityScore,
      status: toBadge(originalityStatus),
      children: (
        <>
          <SectionLabel>Why it matters</SectionLabel>
          <p className="text-xs text-slate-600">
            AI systems deprioritize content that circles the same wording instead of adding
            something new. The score measures how much fresh vocabulary each stretch of the page
            brings
            {hasMattr
              ? ' (measured over rolling 100-word windows, so length does not skew it)'
              : ''}
            , then penalizes sentences repeated near-verbatim elsewhere on the page.
          </p>
          <SectionLabel>Your score</SectionLabel>
          {repetitionBar && (
            <ScoreRangeBar
              currentValue={diversityShare}
              markerLabel={`${r(diversityShare)}% ${hasMattr ? 'varied' : 'distinct'}`}
              min={repetitionBar.min}
              max={repetitionBar.max}
              segments={repetitionBar.segments}
            />
          )}
          {!hasMattr && ttrTotalTokens > 0 && (
            // Under 100 words there is no rolling window to average, so the score
            // compares the unique-word share against what pages of this length
            // normally reach - which is why the bands above sit where they do.
            <p className="text-xs text-slate-600">
              Too short for a rolling-window reading, so this is the share of the{' '}
              {ttrTotalTokens.toLocaleString()} words on the page that are distinct, judged against
              the {r(expectedTtr(ttrTotalTokens) * 100)}% a page this length normally reaches.
            </p>
          )}
          {repetitionBar && !repetitionBar.hasPassBand && (
            <p className="text-xs text-slate-600">
              {repetitionBar.everythingFails
                ? 'The repeated sentences alone hold this metric below a pass, so no amount of vocabulary change fixes it on its own - merge them first.'
                : repetitionBar.passBlockedBy === 'duplicates'
                  ? 'Repeated sentences cost this page enough points that varied wording alone cannot lift it to a pass - merge the duplicates first.'
                  : 'At this length the reading is too small a sample to certify either way, so this metric caps at average however varied the wording is.'}
            </p>
          )}
          <YourResult>
            {diversityInsufficient
              ? 'Too little text on the page to judge repetition either way.'
              : originalityStatus === 'good'
                ? 'Varied wording throughout - the page keeps adding new language as it goes.'
                : duplicateDominates
                  ? `Repeated sentences are what cost this page - ${r(duplicatePct)}% of them restate another sentence, and merging those is worth more here than changing vocabulary.`
                  : originalityStatus === 'warn'
                    ? 'Some recycled wording - vary phrasing and merge sentences that make the same point.'
                    : 'The page reuses the same words and phrasing heavily, which reads as templated to AI systems.'}
          </YourResult>
          <SectionLabel>Details</SectionLabel>
          <div className="space-y-0.5">
            {hasMattr && (
              <Detail label="Varied wording (rolling 100 words)" value={`${r(diversityShare)}%`} />
            )}
            <Detail
              label="Distinct words on page"
              value={
                ttrTotalTokens > 0
                  ? `${r(uniqueWordShare)}% (${uniqueTokens.toLocaleString()} of ${ttrTotalTokens.toLocaleString()})`
                  : 'N/A'
              }
            />
            {hasDuplicateData && (
              <Detail
                label="Repeated sentences"
                value={`${r(duplicatePct)}% of ${duplicateSignals.totalSentences}`}
              />
            )}
          </div>
          {duplicatePairs.length > 0 && (
            <>
              <SectionLabel>Repeated sentences</SectionLabel>
              <div className="space-y-2">
                {duplicatePairs.slice(0, 3).map((pair, i) => (
                  <div
                    key={i}
                    className="bg-orange-50 border border-orange-200 rounded-lg p-3 text-xs"
                  >
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="font-medium text-orange-700">Pair {i + 1}</span>
                      <span className="text-orange-600 font-mono">
                        {(pair.similarity * 100).toFixed(1)}% similar
                      </span>
                    </div>
                    <p className="text-slate-600 italic mb-1">
                      "
                      {pair.sentenceA.length > 120
                        ? pair.sentenceA.slice(0, 120) + '…'
                        : pair.sentenceA}
                      "
                    </p>
                    <p className="text-slate-600 italic">
                      "
                      {pair.sentenceB.length > 120
                        ? pair.sentenceB.slice(0, 120) + '…'
                        : pair.sentenceB}
                      "
                    </p>
                  </div>
                ))}
              </div>
            </>
          )}
          <SectionLabel>How to improve</SectionLabel>
          <ul className="list-disc list-inside space-y-1">
            <Tip>Each sentence should introduce new information</Tip>
            <Tip>Use synonyms instead of repeating the same terms</Tip>
            <Tip>Merge or remove sentences that say the same thing</Tip>
          </ul>
        </>
      ),
    });
  }

  // 12. AI Text Detection
  if (!excludedMetrics.has('AI Text') && aiTextSignals && aiTextScore >= 0) {
    const aiTextBadge =
      aiTextVerdict === 'pass' ? 'pass' : aiTextVerdict === 'warn' ? 'average' : 'fail';
    const confidenceLabel =
      aiTextConfidence === 'high'
        ? 'High confidence'
        : aiTextConfidence === 'medium'
          ? 'Medium confidence'
          : 'Low confidence';
    const confidenceSubtitle =
      aiTextTriggered > 0
        ? `${confidenceLabel} \u00B7 ${aiTextTriggered} signal type${aiTextTriggered !== 1 ? 's' : ''} flagged`
        : confidenceLabel;

    allMetrics.push({
      name: 'AI Text',
      rawValue:
        aiTextVerdict === 'pass'
          ? 'Natural'
          : aiTextVerdict === 'warn'
            ? 'Some AI-style'
            : 'AI-style text',
      score: aiTextScore,
      status: aiTextBadge,
      children: (
        <>
          <SectionLabel>Why it matters</SectionLabel>
          <p className="text-xs text-slate-600">
            AI search engines quote pages that say something clear and specific. Stock phrases and
            uniform sentences say little per word, so they give an engine fewer reasons to cite the
            page. This check looks for writing patterns. It cannot tell who or what wrote the text.
          </p>
          <SectionLabel>Your score</SectionLabel>
          <ScoreRangeBar
            currentValue={Math.round(aiTextScore * 10)}
            markerLabel={`${r(aiTextScore)}/10`}
            min={0}
            max={100}
            segments={[
              { size: 0.4, color: 'red', label: 'AI-style' },
              { size: 0.3, color: 'amber', label: 'Mixed' },
              { size: 0.3, color: 'green', label: 'Natural' },
            ]}
          />
          <YourResult>
            {aiTextVerdict === 'pass'
              ? 'The text reads naturally, with few patterns common in AI-generated writing.'
              : aiTextVerdict === 'warn'
                ? 'The text has some patterns common in AI-generated writing. Review the flagged phrases.'
                : 'This text has many patterns common in AI-generated writing. Rewrite the flagged phrases in plain, specific words.'}
          </YourResult>

          {/* Confidence badge */}
          <div className="mt-3 mb-1">
            <span
              className={`inline-flex items-center text-xs font-medium px-2.5 py-1 rounded-full ${
                aiTextConfidence === 'high'
                  ? 'bg-slate-100 text-slate-700'
                  : aiTextConfidence === 'medium'
                    ? 'bg-slate-50 text-slate-600'
                    : 'bg-slate-50 text-slate-500'
              }`}
            >
              {confidenceSubtitle}
            </span>
          </div>

          {/* Detected phrases */}
          {aiTextPhrases.length > 0 && (
            <>
              <SectionLabel>AI-typical phrases found</SectionLabel>
              <div className="flex flex-wrap gap-1.5">
                {aiTextPhrases.slice(0, 8).map((phrase, i) => (
                  <span
                    key={i}
                    className="inline-flex text-xs bg-red-50 text-red-700 border border-red-200 rounded px-2 py-0.5"
                  >
                    "{phrase}"
                  </span>
                ))}
              </div>
            </>
          )}

          {/* Detected vocabulary */}
          {aiTextWords.length > 0 && (
            <>
              <SectionLabel>AI-overused vocabulary</SectionLabel>
              <div className="flex flex-wrap gap-1.5">
                {aiTextWords.slice(0, 8).map((item, i) => (
                  <span
                    key={i}
                    className="inline-flex text-xs bg-amber-50 text-amber-700 border border-amber-200 rounded px-2 py-0.5"
                  >
                    {item.word} ({item.count}x)
                  </span>
                ))}
              </div>
            </>
          )}

          <SectionLabel>How to improve</SectionLabel>
          <ul className="list-disc list-inside space-y-1">
            <Tip>Replace AI-typical phrases with your own natural voice</Tip>
            <Tip>Add personal experience, anecdotes, and original insights</Tip>
            <Tip>Use varied sentence structure and conversational tone</Tip>
            <Tip>Include specific examples from your own expertise</Tip>
          </ul>
        </>
      ),
    });
  }

  // 13. Thin Content
  /**
   * The domain analysis has always listed this as an issue; the report it
   * links to did not, so a page called out as thin showed nothing about it
   * when you opened it. It is not part of the content score - no category
   * owns it - so this is a display-only row, and the threshold comes from
   * shared/ so the two pages cannot disagree about what counts as thin.
   *
   * Skipped for locked viewers: word count lives only in the raw blob they
   * do not receive, and a default of 0 would render a confident "0 words -
   * fail" on a page that may be perfectly substantial.
   */
  const extractedWords: number | null = hasDeterministicData
    ? (det?.extractedWordCount ?? det?.helpful_content_signals?.word_count ?? null)
    : null;

  if (extractedWords != null) {
    const thinPageType = det?.enhanced_schema_analysis?.likelyPageType ?? 'Unknown';
    const thinThreshold = getThinContentThreshold(thinPageType);
    const thinGap = thinThreshold - extractedWords;
    const isThin = thinGap > 0;
    // Only a big shortfall is a fail. Missing the bar by 50 words is real but
    // it is not the same page as one missing it by 300.
    const thinStatus: 'pass' | 'average' | 'fail' = !isThin
      ? 'pass'
      : thinContentImpact(thinGap) === 'high'
        ? 'fail'
        : 'average';

    allMetrics.push({
      name: 'Thin Content',
      rawValue: rawOr(`${extractedWords.toLocaleString()} words`),
      score: isThin ? (thinContentImpact(thinGap) === 'high' ? 2 : 5) : 9,
      status: thinStatus,
      children: (
        <>
          <SectionLabel>Why it matters</SectionLabel>
          <p className="text-xs text-slate-600">
            AI systems quote passages, so a page has to contain enough extractable text to have
            something quotable in it. Below a few hundred words there is rarely enough context for
            an engine to answer a question from your page rather than someone else's.
          </p>
          <SectionLabel>Your score</SectionLabel>
          <ScoreRangeBar
            currentValue={Math.min(extractedWords, thinThreshold * 2)}
            markerLabel={`${extractedWords.toLocaleString()}`}
            min={0}
            max={thinThreshold * 2}
            segments={[
              { size: 0.25, color: 'red', label: `<${Math.round(thinThreshold / 2)}` },
              { size: 0.25, color: 'amber', label: `to ${thinThreshold}` },
              { size: 0.5, color: 'green', label: `≥${thinThreshold}` },
            ]}
          />
          <YourResult>
            {!isThin
              ? `Enough substance to work with - ${extractedWords.toLocaleString()} words clears the ${thinThreshold}-word bar for this page type.`
              : `Only ${extractedWords.toLocaleString()} words of extractable content. A ${String(
                  thinPageType,
                ).toLowerCase()} page typically needs at least ${thinThreshold} for reliable citation context, so this one is about ${thinGap} short.`}
          </YourResult>
          <SectionLabel>Details</SectionLabel>
          <div className="space-y-0.5">
            <Detail label="Extractable words" value={extractedWords.toLocaleString()} />
            <Detail label="Page type" value={String(thinPageType)} />
            <Detail label="Expected for this type" value={`${thinThreshold}+ words`} />
            {isThin && <Detail label="Shortfall" value={`${thinGap} words`} />}
          </div>

          <SectionLabel>How to improve</SectionLabel>
          <ul className="list-disc list-inside space-y-1">
            <Tip>Answer the questions a reader arrives with, one section each</Tip>
            <Tip>Add specifics - numbers, dates, named examples - rather than more adjectives</Tip>
            <Tip>
              If the page is thin because the text is rendered by JavaScript, check the Crawlability
              section: the words may exist but never reach a crawler
            </Tip>
          </ul>
        </>
      ),
    });
  }

  // 14. Tone Analysis
  if (toneInfo) {
    allMetrics.push({
      name: 'Writing Style Match',
      rawValue: toneSuitability || 'Analyzed',
      score:
        toneSuitability.toLowerCase().includes('excellent') ||
        toneSuitability.toLowerCase().includes('perfect')
          ? 9
          : toneSuitability.toLowerCase().includes('good') ||
              toneSuitability.toLowerCase().includes('suitable')
            ? 7
            : toneSuitability.toLowerCase().includes('fair') ||
                toneSuitability.toLowerCase().includes('moderate')
              ? 5
              : toneSuitability.toLowerCase().includes('poor') ||
                  toneSuitability.toLowerCase().includes('mismatch')
                ? 2
                : 5,
      status:
        toneSuitability.toLowerCase().includes('excellent') ||
        toneSuitability.toLowerCase().includes('perfect') ||
        toneSuitability.toLowerCase().includes('good') ||
        toneSuitability.toLowerCase().includes('suitable')
          ? 'pass'
          : toneSuitability.toLowerCase().includes('fair') ||
              toneSuitability.toLowerCase().includes('moderate')
            ? 'average'
            : 'fail',
      children: (
        <>
          <SectionLabel>Why it matters</SectionLabel>
          <p className="text-xs text-slate-600">
            AI evaluates whether your writing tone matches your target audience. Mismatched tone
            reduces citation confidence.
          </p>
          <CompactToneAnalysis data={toneInfo.raw} />
        </>
      ),
    });
  }

  // ── Render ──────────────────────────────────────────────────────────────

  return (
    <Card className="mb-10 border-0 shadow-lg shadow-slate-200/50 rounded-2xl overflow-hidden">
      <CardContent className="p-0">
        {/* Header */}
        <div className="flex items-center gap-4 p-5 sm:p-6 pb-4">
          <CircularProgress
            value={overallPct}
            label={`${overallPct}`}
            size="sm"
            showLabel={false}
          />
          <div>
            <h2 className="text-lg font-semibold text-slate-900">Content Analysis</h2>
            <p className="text-xs text-slate-500">
              How well your content performs across AI readiness signals
            </p>
          </div>
        </div>

        {/* Content Verdict */}
        {contentVerdict && (
          <div className="mx-5 sm:mx-6 mb-4 p-3 bg-blue-50/50 rounded-lg border border-blue-100">
            <p className="text-sm text-slate-700 leading-relaxed">{contentVerdict}</p>
          </div>
        )}

        {/* Locked viewers (and any report missing the raw analysis blob) still
            get accurate scores via finalScores.snapshot, but the per-metric
            "Details" numbers below (word counts, entity counts, etc.) come
            straight from deterministicData - flag when that's unavailable so
            the 0s below don't read as "your content has zero of this." */}
        {!hasDeterministicData && (
          <div className="mx-5 sm:mx-6 mb-4 p-3 bg-slate-50 rounded-lg border border-slate-100">
            <p className="text-xs text-slate-500">
              Detailed signal data (word counts, specific phrases, etc.) isn't available for this
              report. The scores above reflect the original analysis.
            </p>
          </div>
        )}

        {/* Divider */}
        <div className="flex items-center gap-2 px-5 sm:px-6 mb-1">
          <div className="flex-1 h-px bg-slate-200" />
        </div>

        {/* Metrics. `allMetrics` is built in importance order; sorting it
            worst-first puts the failures where the eye lands, and the sort is
            stable, so importance still decides ties within a status. */}
        <div>
          {[...allMetrics].sort(byWorstFirst).map((metric) => (
            <CollapsibleMetric
              key={metric.name}
              status={metric.status}
              name={metric.name}
              rawValue={metric.rawValue}
            >
              {metric.children}
              <LearnMore metricKey={metric.name} />
            </CollapsibleMetric>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}
