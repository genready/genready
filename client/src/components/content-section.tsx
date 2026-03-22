import { Card, CardContent } from "@/components/ui/card";
import { CircularProgress } from "@/components/ui/circular-progress";
import { CollapsibleMetric, getMetricStatus } from "@/components/ui/collapsible-metric";
import { ScoreRangeBar } from "@/components/ui/score-range-bar";
import { CompactToneAnalysis } from "./compact-tone-analysis";
import { useHelpPanel } from "@/components/ui/help-panel";
import { metricHelpContent } from "@/lib/metric-help";
import { contentCategories, type ContentScoreResult } from "@/lib/scoring";
import { HelpCircle } from "lucide-react";

// ── Helpers ────────────────────────────────────────────────────────────────

function getSignalStatus(value: number, goodThreshold: number, warnThreshold: number): 'good' | 'warn' | 'bad' {
  if (value >= goodThreshold) return 'good';
  if (value >= warnThreshold) return 'warn';
  return 'bad';
}

function getInverseSignalStatus(value: number, goodThreshold: number, warnThreshold: number): 'good' | 'warn' | 'bad' {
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
    const parsed = typeof toneAnalysis.result === 'string' ? JSON.parse(toneAnalysis.result) : toneAnalysis.result;
    return { raw: toneAnalysis.result, data: parsed.audience_tone_analysis || parsed };
  } catch { return null; }
}

// ── Props ──────────────────────────────────────────────────────────────────

interface ContentSectionProps {
  report: any;
  contentScoreData: ContentScoreResult;
}

// ── Component ──────────────────────────────────────────────────────────────

export function ContentSection({ report, contentScoreData }: ContentSectionProps) {
  const { openHelp } = useHelpPanel();
  const det = report.deterministicData as any;
  const ai = report.aiPromptResults as any;

  // Build set of excluded metric names (categories with score -1)
  const excludedMetrics = new Set<string>();
  for (const cat of contentCategories) {
    const catResult = contentScoreData.categories[cat.name];
    if (catResult && catResult.score === -1) {
      for (const m of cat.metrics) excludedMetrics.add(m.name);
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
  const totalTokens = det?.density_signals?.totalTokens ?? det?.helpful_content_signals?.word_count ?? 0;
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

  // 2c. Front-Loaded Density
  const frontLoadedData = det?.front_loaded_density;
  const frontLoadedScore = metricScores['Front-Loaded Density'] ?? 5;
  const frontLoadedStatus = getSignalStatus(Math.round(frontLoadedScore), 8, 4);

  // 2d. Anaphora Resolution (Entity Clarity)
  const anaphoraData = det?.anaphora_resolution;
  const anaphoraScore = metricScores['Pronoun-to-Entity Ratio'] ?? 5;
  const anaphoraStatus = getSignalStatus(Math.round(anaphoraScore), 8, 4);

  // 3. Outbound Citation Density
  const bodyExternalLinks = det?.factuality_signals?.body_external_links ?? 0;
  const citationScore = metricScores['Outbound Citation Density'] ?? 5;
  const linkAnalysis = det?.structural_analysis?.link_analysis;
  const internalLinks = linkAnalysis?.internal_links ?? 0;
  const externalLinks = linkAnalysis?.external_links ?? 0;
  // Use the higher count — body-only detection can miss links when content area detection fails
  const effectiveCitations = Math.max(bodyExternalLinks, externalLinks);
  const citationDensityPer1k = totalTokens > 0 ? (effectiveCitations / totalTokens) * 1000 : 0;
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
  if (headingViolations > 0) headingIssues.push(`${headingViolations} hierarchy skip${headingViolations > 1 ? 's' : ''}`);
  if (duplicateCount > 0) headingIssues.push(`${duplicateCount} duplicate heading${duplicateCount > 1 ? 's' : ''}`);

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
  const jsonLdMarker = jsonLdStatus === 'good' ? 'Valid' : jsonLdStatus === 'warn' ? 'Has errors' : 'No schema';

  // 9. Metadata Quality
  const metadataScore = metricScores['Metadata Quality'] ?? 5;
  const metaDescPresent = det?.technical_trust_signals?.meta_description_present ?? false;
  const metaDescLength = det?.technical_trust_signals?.meta_description_length ?? 0;
  const ogCompleteness = det?.technical_trust_signals?.og_completeness;
  const ogPresent = [
    ogCompleteness?.has_og_title,
    ogCompleteness?.has_og_description,
    ogCompleteness?.has_og_image,
    ogCompleteness?.has_og_url,
    ogCompleteness?.has_og_type,
  ];
  const ogCount = ogPresent.filter(Boolean).length;
  const missingOgTags: string[] = [];
  const ogLabels = ['og:title', 'og:description', 'og:image', 'og:url', 'og:type'];
  ogPresent.forEach((present, i) => { if (!present) missingOgTags.push(ogLabels[i]); });
  const semElements = det?.structural_analysis?.semantic_elements;
  const multimedia = det?.structural_analysis?.multimedia_analysis;
  const imagesCount = multimedia?.image_count ?? 0;
  const altCoverage = r(multimedia?.alt_text_coverage ?? 0);
  const videosCount = multimedia?.video_count ?? 0;
  const brokenLinks = linkAnalysis?.broken_links ?? 0;
  const hasCanonical = det?.technical_trust_signals?.canonical_tag_present ?? false;
  const hasTitle = det?.technical_trust_signals?.title_tag_present ?? false;
  const hasTwitterCard = ogCompleteness?.has_twitter_card ?? false;
  const metadataStatus = getSignalStatus(Math.round(metadataScore), 8, 4);

  // 10. Metadata Freshness
  const freshnessScore = metricScores['Metadata Freshness'] ?? 5;
  const publishedDate = report.contentPublishedDate || det?.enhanced_schema_analysis?.datePublished || '';
  const lastUpdatedDate = report.contentLastUpdatedDate || det?.enhanced_schema_analysis?.dateModified || '';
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

  // 11. Temporal Word Density
  const temporalRefs = det?.freshness_signals?.temporal_references ?? 0;
  const temporalScore = metricScores['Temporal Word Density'] ?? 2;
  const temporalDensity = totalTokens > 0 ? (temporalRefs / totalTokens) * 1000 : 0;
  const temporalStatus = getSignalStatus(Math.round(temporalScore), 8, 4);

  // 12. Lexical Diversity
  const ttr = det?.uniqueness_signals?.ttr ?? 0;
  const ttrPct = ttr * 100;
  const lexicalScore = metricScores['Lexical Diversity (TTR)'] ?? 5;
  const uniqueWords = det?.uniqueness_signals?.uniqueTokens ?? 0;
  const totalWords = det?.uniqueness_signals?.totalTokens ?? wordCount;
  const lexicalStatus = getSignalStatus(Math.round(lexicalScore), 8, 4);

  // 13. Sentence Redundancy
  const sentenceRedundancy = det?.sentence_redundancy || (report.aiPromptResults as any)?.sentence_redundancy;
  const srRedundantPct = sentenceRedundancy?.redundantPct ?? 0;
  const srRedundantCount = sentenceRedundancy?.redundantCount ?? 0;
  const srTotalSentences = sentenceRedundancy?.totalSentences ?? 0;
  const srAvgSimilarity = sentenceRedundancy?.avgSimilarity ?? 0;
  const srPairs: { sentenceA: string; sentenceB: string; similarity: number }[] = sentenceRedundancy?.pairs ?? [];
  const srScore = metricScores['Sentence Redundancy'] ?? 5;
  const srStatus = getSignalStatus(Math.round(srScore), 8, 4);

  // 14. Tone Analysis (score not from categories — use modifier or a fixed display)
  // Tone doesn't have a numeric metric score in contentCategories, treat as informational

  // ── Help link helper ─────────────────────────────────────────────────────

  function LearnMore({ metricName }: { metricName: string }) {
    if (!metricHelpContent[metricName]) return null;
    return (
      <button
        onClick={() => openHelp(metricName)}
        className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 hover:text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-full px-3 py-1.5 mt-3 transition-colors"
      >
        <HelpCircle className="w-3.5 h-3.5" />
        Learn more
      </button>
    );
  }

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
    <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mt-4 mb-1 first:mt-0">{children}</p>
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
      rawValue: `${r(entityRatio)}%`,
      score: entityScore,
      status: toBadge(entityStatus),
      children: (
        <>
          <SectionLabel>Why it matters</SectionLabel>
          <p className="text-xs text-slate-600">AI systems extract named entities (people, places, numbers) to build knowledge. A higher entity ratio means more citable facts per word.</p>
          <SectionLabel>Your score</SectionLabel>
          <ScoreRangeBar
            currentValue={Math.round(entityRatio)}
            markerLabel={`${r(entityRatio)}%`}
            min={0}
            max={25}
            segments={[
              { size: 0.20, color: 'red', label: '<5%' },
              { size: 0.20, color: 'amber', label: '5–10%' },
              { size: 0.60, color: 'green', label: '≥10%' },
            ]}
          />
          <YourResult>
            {entityStatus === 'good' ? 'Rich in real information — your content is packed with specific, citable entities.' :
             entityStatus === 'warn' ? 'Average information density — adding more specific names, numbers and dates would help.' :
             'Low on facts — your content needs more specific entities, names, and data points.'}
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
      rawValue: `${r(fluffPercentage)}% filler`,
      score: fluffScore,
      status: toBadge(fluffStatus),
      children: (
        <>
          <SectionLabel>Why it matters</SectionLabel>
          <p className="text-xs text-slate-600">Filler words and padding phrases dilute your key messages. AI extracts information more efficiently from lean, focused content.</p>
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
            {fluffStatus === 'good' ? 'Clean, concise writing with minimal filler words.' :
             fluffStatus === 'warn' ? 'Some filler detected — trimming padding phrases would sharpen your content.' :
             'Too many filler words — padding phrases are diluting your key messages.'}
          </YourResult>
          <SectionLabel>Details</SectionLabel>
          <div className="space-y-0.5">
            <Detail label="Word count" value={wordCount} />
            {paragraphCount > 0 && <Detail label="Paragraphs" value={paragraphCount} />}
            <Detail label="Avg sentence length" value={<>{r(avgSentenceLength)} words{avgSentenceLength > 25 ? <span className="text-amber-600 ml-1">(long — aim for under 25)</span> : avgSentenceLength < 10 ? <span className="text-amber-600 ml-1">(very short)</span> : <span className="text-emerald-600 ml-1">(good)</span>}</>} />
            <Detail label="Reading ease" value={<>{r(readingEase)}/100 <span className="text-slate-400">({readingEase >= 80 ? 'very easy' : readingEase >= 60 ? 'standard' : readingEase >= 30 ? 'difficult' : 'very difficult'})</span></>} />
            <Detail label="Grade level" value={<>{r(gradeLevel)} <span className="text-slate-400">({gradeLevel <= 8 ? 'general audience' : gradeLevel <= 12 ? 'high school' : 'academic'})</span></>} />
            {complexWords > 15 && <Detail label="Complex words" value={<><span className="text-amber-600">{r(complexWords)}%</span> <span className="text-slate-400">(aim for under 15%)</span></>} />}
            {passiveVoice > 10 && <Detail label="Passive voice" value={<><span className="text-amber-600">{r(passiveVoice)}%</span> <span className="text-slate-400">(aim for under 10%)</span></>} />}
          </div>
          {(() => {
            const fluffWords = det?.density_signals?.fluffWords as { word: string; count: number }[] | undefined;
            if (fluffWords && fluffWords.length > 0) {
              return (
                <>
                  <SectionLabel>Filler words found</SectionLabel>
                  <div className="flex flex-wrap gap-1.5">
                    {fluffWords.map((fw) => (
                      <span key={fw.word} className="inline-flex items-center gap-1 px-2 py-0.5 text-xs rounded-full bg-amber-100 text-amber-800">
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

  // 2b. Sentence Information Density
  const sentenceDensityData = det?.density_signals?.sentenceDensity;
  const sentDensityScore = metricScores['Sentence Information Density'] ?? 5;
  const sentDensityStatus = getSignalStatus(Math.round(sentDensityScore), 8, 4);
  if (!excludedMetrics.has('Sentence Information Density') && sentenceDensityData) {
    allMetrics.push({
      name: 'Detail Per Sentence',
      rawValue: `${r(sentenceDensityData.highPct)}% high`,
      score: sentDensityScore,
      status: toBadge(sentDensityStatus),
      children: (
        <>
          <SectionLabel>Why it matters</SectionLabel>
          <p className="text-xs text-slate-600">AI systems extract facts from information-dense sentences. A higher percentage of high-density sentences means more extractable knowledge per paragraph.</p>
          <SectionLabel>Your score</SectionLabel>
          <ScoreRangeBar
            currentValue={Math.round(sentenceDensityData.highPct)}
            markerLabel={`${r(sentenceDensityData.highPct)}% high-density`}
            min={0}
            max={60}
            segments={[
              { size: 0.33, color: 'red', label: '<20%' },
              { size: 0.34, color: 'amber', label: '20–40%' },
              { size: 0.33, color: 'green', label: '≥40%' },
            ]}
          />
          <YourResult>
            {sentDensityStatus === 'good' ? 'Most sentences are packed with extractable information.' :
             sentDensityStatus === 'warn' ? 'Mixed density — some sentences carry information while others are thin.' :
             'Low information density — most sentences lack specific facts or entities.'}
          </YourResult>
          <SectionLabel>Breakdown</SectionLabel>
          <div className="space-y-0.5">
            <Detail label="High density" value={<><span className="text-emerald-600 font-medium">{r(sentenceDensityData.highPct)}%</span> <span className="text-slate-400">(≥0.25 entities/word)</span></>} />
            <Detail label="Medium density" value={<><span className="text-amber-600 font-medium">{r(sentenceDensityData.mediumPct)}%</span> <span className="text-slate-400">(0.10–0.25)</span></>} />
            <Detail label="Low density" value={<><span className="text-red-500 font-medium">{r(sentenceDensityData.lowPct)}%</span> <span className="text-slate-400">({'<'}0.10)</span></>} />
            <Detail label="Avg density" value={sentenceDensityData.avgDensity.toFixed(3)} />
          </div>
          <SectionLabel>How to improve</SectionLabel>
          <ul className="list-disc list-inside space-y-1">
            <Tip>Replace vague sentences with ones containing specific names, numbers, or facts</Tip>
            <Tip>Merge thin filler sentences into adjacent information-rich ones</Tip>
            <Tip>Add data points, statistics, or named entities to low-density sections</Tip>
          </ul>
        </>
      ),
    });
  }

  // 2c. Front-Loaded Density (Lead Paragraph Quality)
  if (!excludedMetrics.has('Front-Loaded Density') && frontLoadedData) {
    const flTotalSections = frontLoadedData.totalSections ?? 0;
    const flFrontLoaded = frontLoadedData.frontLoadedSections ?? 0;
    const flPct = flTotalSections > 0 ? Math.round((flFrontLoaded / flTotalSections) * 100) : 0;
    const flSections: { heading: string; q1Density: number; restDensity: number; frontLoaded: boolean }[] = frontLoadedData.sections ?? [];

    allMetrics.push({
      name: 'Key Facts First',
      rawValue: `${flFrontLoaded}/${flTotalSections} sections`,
      score: frontLoadedScore,
      status: toBadge(frontLoadedStatus),
      children: (
        <>
          <SectionLabel>Why it matters</SectionLabel>
          <p className="text-xs text-slate-600">AI search engines often prioritize the first 2-3 sentences of a section during retrieval. If key facts are buried at the bottom, AI may miss them entirely.</p>
          <SectionLabel>Your score</SectionLabel>
          <ScoreRangeBar
            currentValue={flPct}
            markerLabel={`${flPct}% front-loaded`}
            min={0}
            max={100}
            segments={[
              { size: 0.40, color: 'red', label: '<40%' },
              { size: 0.30, color: 'amber', label: '40–70%' },
              { size: 0.30, color: 'green', label: '≥70%' },
            ]}
          />
          <YourResult>
            {frontLoadedStatus === 'good' ? 'Most sections lead with their key information — great for AI extraction.' :
             frontLoadedStatus === 'warn' ? 'Some sections bury key facts later in the text. Move important data up.' :
             'Most sections don\'t lead with their main point — AI may miss key information.'}
          </YourResult>
          <SectionLabel>Breakdown</SectionLabel>
          <div className="space-y-0.5">
            <Detail label="Front-loaded sections" value={<><span className="font-medium">{flFrontLoaded}</span> of {flTotalSections}</>} />
          </div>
          {flSections.length > 0 && (
            <div className="mt-2 space-y-1">
              {flSections.slice(0, 8).map((sec, i) => (
                <div key={i} className="flex items-center gap-1.5 text-xs">
                  <span className={`shrink-0 w-2 h-2 rounded-full ${sec.frontLoaded ? 'bg-emerald-500' : 'bg-red-400'}`} />
                  <span className="text-slate-600 truncate flex-1" title={sec.heading}>"{sec.heading}"</span>
                  <span className="text-slate-400 shrink-0">Q1: {sec.q1Density.toFixed(2)} vs rest: {sec.restDensity.toFixed(2)}</span>
                </div>
              ))}
              {flSections.length > 8 && <p className="text-xs text-slate-400">…and {flSections.length - 8} more sections</p>}
            </div>
          )}
          <SectionLabel>How to improve</SectionLabel>
          <ul className="list-disc list-inside space-y-1">
            <Tip>Put your key facts and data in the first 1-2 sentences of each section</Tip>
            <Tip>Lead with the answer, then provide context</Tip>
            <Tip>Avoid long introductory sentences before the main point</Tip>
          </ul>
        </>
      ),
    });
  }

  // 3. Outbound Citation Density
  if (!excludedMetrics.has('Outbound Citation Density')) {
    allMetrics.push({
      name: 'Links to Sources',
      rawValue: `${effectiveCitations} links`,
      score: citationScore,
      status: toBadge(citationStatus as 'good' | 'warn' | 'bad'),
      children: (
        <>
          <SectionLabel>Why it matters</SectionLabel>
          <p className="text-xs text-slate-600">Outbound links to credible sources signal well-researched content. AI trusts pages that cite their sources.</p>
          <SectionLabel>Your score</SectionLabel>
          <ScoreRangeBar
            currentValue={effectiveCitations}
            markerLabel={`${effectiveCitations} links`}
            min={0}
            max={10}
            segments={[
              { size: 0.10, color: 'red', label: '0' },
              { size: 0.20, color: 'amber', label: '1–2' },
              { size: 0.70, color: 'green', label: '≥3' },
            ]}
          />
          <YourResult>
            {citationStatus === 'good' ? 'Good citation practice — your content links to external sources.' :
             citationStatus === 'warn' ? 'Few citations — adding more source links would boost credibility.' :
             'No outbound citations — AI may see your claims as unsupported.'}
          </YourResult>
          <SectionLabel>Details</SectionLabel>
          <div className="space-y-0.5">
            <Detail label="Citation density" value={`${r(citationDensityPer1k)} per 1,000 tokens`} />
            <Detail label="Internal links" value={internalLinks} />
            <Detail label="External links" value={externalLinks} />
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
      rawValue: `${r(cohesionRaw)}/10`,
      score: cohesionScore,
      status: toBadge(cohesionStatus),
      children: (
        <>
          <SectionLabel>Why it matters</SectionLabel>
          <p className="text-xs text-slate-600">AI checks whether your body content delivers on what the title promises. High cohesion means confident topic matching.</p>
          <SectionLabel>Your score</SectionLabel>
          <ScoreRangeBar
            currentValue={Math.round(cohesionRaw)}
            markerLabel={`${r(cohesionRaw)}/10`}
            min={0}
            max={10}
            segments={[
              { size: 0.40, color: 'red', label: '<4' },
              { size: 0.40, color: 'amber', label: '4–8' },
              { size: 0.20, color: 'green', label: '≥8' },
            ]}
          />
          <YourResult>
            {cohesionStatus === 'good' ? 'Excellent alignment between your title and content.' :
             cohesionStatus === 'warn' ? 'Moderate cohesion — some sections may drift from the main topic.' :
             'Low cohesion — your content may not deliver on what the title promises.'}
          </YourResult>
          <SectionLabel>Details</SectionLabel>
          <div className="space-y-0.5">
            <Detail label="Chunks analyzed" value={chunkCount} />
            {bestSimilarity > 0 && <Detail label="Best chunk-to-title similarity" value={`${r(bestSimilarity * 100)}%`} />}
          </div>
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

  // 5b. Entity Clarity (Anaphora Resolution)
  if (!excludedMetrics.has('Pronoun-to-Entity Ratio') && anaphoraData) {
    const arTotal = anaphoraData.totalParagraphs ?? 0;
    const arProblematic = anaphoraData.problematicParagraphs ?? 0;
    const arGoodPct = arTotal > 0 ? Math.round(((arTotal - arProblematic) / arTotal) * 100) : 100;
    const arExamples: { text: string; pronounCount: number; hasEntity: boolean }[] = anaphoraData.examples ?? [];

    allMetrics.push({
      name: 'Clear Subjects',
      rawValue: `${arProblematic} issues`,
      score: anaphoraScore,
      status: toBadge(anaphoraStatus),
      children: (
        <>
          <SectionLabel>Why it matters</SectionLabel>
          <p className="text-xs text-slate-600">When AI chunks text, pronouns like "It" or "They" without a nearby entity re-statement make chunks ambiguous. AI can't resolve what "It" refers to if the named entity was in a different chunk.</p>
          <SectionLabel>Your score</SectionLabel>
          <ScoreRangeBar
            currentValue={arGoodPct}
            markerLabel={`${arGoodPct}% clear`}
            min={0}
            max={100}
            segments={[
              { size: 0.40, color: 'red', label: '<60%' },
              { size: 0.30, color: 'amber', label: '60–85%' },
              { size: 0.30, color: 'green', label: '≥85%' },
            ]}
          />
          <YourResult>
            {anaphoraStatus === 'good' ? 'Most paragraphs re-state their subject — AI can understand each chunk independently.' :
             anaphoraStatus === 'warn' ? 'Some paragraphs rely too heavily on pronouns without naming the subject.' :
             'Many paragraphs use pronouns without re-stating the entity — AI chunks will be ambiguous.'}
          </YourResult>
          <SectionLabel>Details</SectionLabel>
          <div className="space-y-0.5">
            <Detail label="Problematic paragraphs" value={<><span className={arProblematic > 0 ? 'text-amber-600 font-medium' : 'text-emerald-600 font-medium'}>{arProblematic}</span> of {arTotal}</>} />
            <Detail label="Clear paragraphs" value={`${arGoodPct}%`} />
          </div>
          {arExamples.length > 0 && (
            <>
              <SectionLabel>Worst examples</SectionLabel>
              <div className="space-y-2">
                {arExamples.map((ex, i) => (
                  <div key={i} className="p-2 bg-amber-50 rounded border border-amber-100">
                    <p className="text-xs text-slate-600 line-clamp-2">"{ex.text}"</p>
                    <p className="text-[10px] text-amber-700 mt-1">{ex.pronounCount} pronouns, no named entity</p>
                  </div>
                ))}
              </div>
            </>
          )}
          <SectionLabel>How to improve</SectionLabel>
          <ul className="list-disc list-inside space-y-1">
            <Tip>Re-state the subject name at least once per paragraph</Tip>
            <Tip>Avoid starting paragraphs with "It" or "This" without context</Tip>
            <Tip>AI chunks text by paragraphs — each chunk should be self-contained</Tip>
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
          <p className="text-xs text-slate-600">AI uses heading hierarchy to understand your content's structure. Clean H1→H2→H3 order helps AI parse and cite specific sections.</p>
          <SectionLabel>Your score</SectionLabel>
          <ScoreRangeBar
            currentValue={Math.round(headingScore)}
            markerLabel={`${r(headingScore)}/10`}
            min={0}
            max={10}
            segments={[
              { size: 0.40, color: 'red', label: 'Broken' },
              { size: 0.40, color: 'amber', label: 'Minor issues' },
              { size: 0.20, color: 'green', label: 'Clean' },
            ]}
          />
          <YourResult>
            {headingIssues.length === 0 ? 'Clean heading hierarchy — well-structured for AI parsing.' :
             `Found ${headingIssues.length} issue${headingIssues.length > 1 ? 's' : ''} with your heading structure.`}
          </YourResult>
          <SectionLabel>Details</SectionLabel>
          <div className="space-y-0.5">
            <Detail label="H1 tags" value={h1Count} />
            <Detail label="H2 tags" value={h2Count} />
            <Detail label="H3 tags" value={h3Count} />
            {(h4Count > 0 || h5Count > 0 || h6Count > 0) && <Detail label="H4–H6 tags" value={h4Count + h5Count + h6Count} />}
            <Detail label="Total headings" value={totalHeadings} />
            <Detail label="Proper hierarchy" value={properHierarchy && headingViolations === 0 ? 'Yes' : 'No'} />
            {headingViolations > 0 && <Detail label="Hierarchy violations" value={<><span className="text-amber-600">{headingViolations}</span> <span className="text-slate-400">(e.g., H1 → H3 skips H2)</span></>} />}
            {duplicateCount > 0 && <Detail label="Duplicate headings" value={<span className="text-amber-600">{duplicateCount}</span>} />}
          </div>
          {(() => {
            const headingDetailsData = det?.structural_signals?.heading_details as { level: number; text: string; issue?: string }[] | undefined;
            if (headingDetailsData && headingDetailsData.length > 0) {
              const issueHeadings = headingDetailsData.filter(h => h.issue);
              if (issueHeadings.length === 0) {
                return <p className="text-xs text-emerald-600 mt-2">All headings are properly structured</p>;
              }
              return (
                <div className="mt-2 space-y-0.5">
                  {issueHeadings.map((h, i) => (
                    <div key={i} className="flex items-center gap-1.5 text-xs">
                      <span className="text-slate-600 font-mono">H{h.level}:</span>
                      <span className="text-slate-600 truncate">"{h.text}"</span>
                      {h.issue === 'duplicate' && <span className="shrink-0 px-1.5 py-0.5 rounded text-[10px] font-medium bg-amber-100 text-amber-700">duplicate</span>}
                      {h.issue === 'hierarchy_skip' && <span className="shrink-0 px-1.5 py-0.5 rounded text-[10px] font-medium bg-red-100 text-red-700">hierarchy skip</span>}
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
            <Tip>Remove duplicate headings — each should be unique</Tip>
          </ul>
        </>
      ),
    });
  }

  // 7. Table/List Density
  if (!excludedMetrics.has('Table/List Density')) {
    allMetrics.push({
      name: 'Tables and Lists',
      rawValue: `${r(tableListDensity)}%`,
      score: tableListScore,
      status: toBadge(tableListStatus),
      children: (
        <>
          <SectionLabel>Why it matters</SectionLabel>
          <p className="text-xs text-slate-600">Tables and lists are easy for AI to parse and extract into direct answers. Structured content gets cited more often.</p>
          <SectionLabel>Your score</SectionLabel>
          <ScoreRangeBar
            currentValue={Math.round(tableListDensity)}
            markerLabel={`${r(tableListDensity)}%`}
            min={0}
            max={25}
            segments={[
              { size: 0.20, color: 'red', label: '<5%' },
              { size: 0.20, color: 'amber', label: '5–10%' },
              { size: 0.60, color: 'green', label: '≥10%' },
            ]}
          />
          <YourResult>
            {tableListStatus === 'good' ? 'Good use of structured elements — tables and lists help AI extract your content.' :
             tableListStatus === 'warn' ? 'Some structured content — adding more lists or tables would help.' :
             'Very little structured content — AI struggles to extract specific data from plain paragraphs.'}
          </YourResult>
          <SectionLabel>Details</SectionLabel>
          <div className="space-y-0.5">
            <Detail label="Density" value={`${r(tableListDensity)}%`} />
            <Detail label="Lists found" value={listsCount} />
            <Detail label="Tables found" value={tableCount} />
            {faqSections > 0 && <Detail label="FAQ sections" value={faqSections} />}
            {totalTokens > 0 && <Detail label="Structured content" value={`${r(tableListDensity * totalTokens / 100)} words out of ${totalTokens} total (${r(tableListDensity)}%)`} />}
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
      rawValue: jsonLdRaw,
      score: jsonLdScore,
      status: toBadge(jsonLdStatus as 'good' | 'warn' | 'bad'),
      children: (
        <>
          <SectionLabel>Why it matters</SectionLabel>
          <p className="text-xs text-slate-600">JSON-LD structured data tells AI exactly what your content is about, who wrote it, and when — without guessing.</p>
          <SectionLabel>Your score</SectionLabel>
          <ScoreRangeBar
            currentValue={jsonLdScore}
            markerLabel={jsonLdMarker}
            min={0}
            max={10}
            segments={[
              { size: 0.40, color: 'red', label: 'No schema' },
              { size: 0.20, color: 'amber', label: 'Has errors' },
              { size: 0.40, color: 'green', label: 'Valid' },
            ]}
          />
          <YourResult>
            {jsonLdStatus === 'good' ? 'Valid structured data found — AI can parse your content metadata with confidence.' :
             jsonLdStatus === 'warn' ? 'Schema found but has validation errors that may confuse AI parsers.' :
             'No structured data — AI has to guess your content type, author, and dates.'}
          </YourResult>
          <SectionLabel>Details</SectionLabel>
          <div className="space-y-0.5">
            {schemaTypes.length > 0 && <Detail label="Schemas found" value={schemaTypes.join(', ')} />}
            {validationErrors.length > 0 && (
              <>
                <p className="text-xs text-slate-400 mt-1 mb-0.5">Validation errors:</p>
                <ul className="list-disc list-inside space-y-0.5">
                  {validationErrors.slice(0, 5).map((err: any, i: number) => (
                    <li key={i} className="text-xs text-red-500">{typeof err === 'string' ? err : err?.message || JSON.stringify(err)}</li>
                  ))}
                </ul>
              </>
            )}
          </div>
          <SectionLabel>How to improve</SectionLabel>
          <ul className="list-disc list-inside space-y-1">
            <Tip>Add Article or WebPage JSON-LD schema with author, datePublished, headline</Tip>
            <Tip>Use Google's Structured Data Testing Tool to validate your markup</Tip>
            <Tip>Fix any validation errors shown above</Tip>
          </ul>
        </>
      ),
    });
  }

  // 9. Metadata Quality
  if (!excludedMetrics.has('Metadata Quality')) {
    allMetrics.push({
      name: 'Meta Tags',
      rawValue: `${r(metadataScore)}/10`,
      score: metadataScore,
      status: toBadge(metadataStatus),
      children: (
        <>
          <SectionLabel>Why it matters</SectionLabel>
          <p className="text-xs text-slate-600">Complete metadata (description, OG tags, semantic HTML) helps AI understand your content before reading the body.</p>
          <SectionLabel>Your score</SectionLabel>
          <ScoreRangeBar
            currentValue={Math.round(metadataScore)}
            markerLabel={`${r(metadataScore)}/10`}
            min={0}
            max={10}
            segments={[
              { size: 0.40, color: 'red', label: 'Poor' },
              { size: 0.40, color: 'amber', label: 'Partial' },
              { size: 0.20, color: 'green', label: 'Complete' },
            ]}
          />
          <YourResult>
            {metadataStatus === 'good' ? 'Complete metadata — AI has rich context about your page.' :
             metadataStatus === 'warn' ? 'Partial metadata — some important tags are missing.' :
             'Poor metadata — AI has very little context about your page.'}
          </YourResult>
          <SectionLabel>Details</SectionLabel>
          <div className="space-y-0.5">
            <Detail label="Title tag" value={hasTitle ? <span className="text-emerald-600">Present</span> : <span className="text-red-600">Missing</span>} />
            <Detail label="Meta description" value={
              !metaDescPresent ? <span className="text-red-600">Missing</span> :
              metaDescLength < 50 ? <>{metaDescLength} chars <span className="text-amber-600">(too short — aim for 120–160)</span></> :
              metaDescLength > 160 ? <>{metaDescLength} chars <span className="text-amber-600">(too long — trim to 160)</span></> :
              <>{metaDescLength} chars <span className="text-emerald-600">(good length)</span></>
            } />
            <Detail label="Canonical tag" value={hasCanonical ? <span className="text-emerald-600">Present</span> : <span className="text-amber-600">Missing</span>} />
            <Detail label="OG tags" value={`${ogCount}/5`} />
            {hasTwitterCard && <Detail label="Twitter Card" value={<span className="text-emerald-600">Present</span>} />}
            {!hasTwitterCard && <Detail label="Twitter Card" value={<span className="text-amber-600">Missing</span>} />}
            {missingOgTags.length > 0 && (
              <div className="mt-1">
                <p className="text-xs text-slate-400 mb-0.5">Missing OG tags:</p>
                <div className="flex flex-wrap gap-1">
                  {missingOgTags.map((tag) => (
                    <button
                      key={tag}
                      onClick={() => openHelp('Meta Tags')}
                      className="text-xs text-blue-600 hover:text-blue-800 underline"
                    >
                      {tag}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {semElements && (
              <Detail label="Semantic HTML" value={
                [
                  semElements.article_count > 0 && 'article',
                  semElements.section_count > 0 && 'section',
                  semElements.figure_count > 0 && 'figure',
                  semElements.aside_count > 0 && 'aside',
                ].filter(Boolean).join(', ') || 'None'
              } />
            )}
            <Detail label="Images" value={`${imagesCount} (${altCoverage}% with alt text)`} />
            {videosCount > 0 && <Detail label="Videos" value={videosCount} />}
            {brokenLinks > 0 && <Detail label="Broken links" value={<span className="text-red-500">{brokenLinks}</span>} />}
          </div>
          <SectionLabel>How to improve</SectionLabel>
          <ul className="list-disc list-inside space-y-1">
            <Tip>Add a meta description between 120–160 characters</Tip>
            <Tip>Include all 5 OG tags: title, description, image, url, type</Tip>
            <Tip>Use semantic HTML elements (article, section, main)</Tip>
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
          <p className="text-xs text-slate-600">AI systems prefer recent content. Clear publication and update dates help AI assess whether your information is current.</p>
          <SectionLabel>Your score</SectionLabel>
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
          <YourResult>
            {freshnessStatus === 'good' ? 'Recently updated — AI will treat this as current content.' :
             freshnessStatus === 'warn' ? 'Getting stale — consider updating to signal freshness to AI.' :
             daysSinceUpdate == null ? 'No date found — AI cannot assess how fresh your content is.' :
             'Outdated — AI may skip this in favor of newer sources.'}
          </YourResult>
          <SectionLabel>Details</SectionLabel>
          <div className="space-y-0.5">
            <Detail label="Published" value={publishedDate ? formatDate(publishedDate) : 'Not found'} />
            <Detail label="Last updated" value={lastUpdatedDate ? formatDate(lastUpdatedDate) : 'Not found'} />
            {daysSinceUpdate != null && <Detail label="Days since update" value={daysSinceUpdate} />}
          </div>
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

  // 11. Temporal Word Density
  if (!excludedMetrics.has('Temporal Word Density')) {
    allMetrics.push({
      name: 'Recent References',
      rawValue: `${temporalRefs} refs`,
      score: temporalScore,
      status: toBadge(temporalStatus as 'good' | 'warn' | 'bad'),
      children: (
        <>
          <SectionLabel>Why it matters</SectionLabel>
          <p className="text-xs text-slate-600">References to dates, years, and time-related words help AI determine whether your content discusses current information.</p>
          <SectionLabel>Your score</SectionLabel>
          <ScoreRangeBar
            currentValue={temporalRefs}
            markerLabel={`${temporalRefs} refs`}
            min={0}
            max={10}
            segments={[
              { size: 0.10, color: 'red', label: '0' },
              { size: 0.20, color: 'amber', label: '1–2' },
              { size: 0.70, color: 'green', label: '≥3' },
            ]}
          />
          <YourResult>
            {temporalStatus === 'good' ? 'Good temporal context — your content anchors information in time.' :
             temporalStatus === 'warn' ? 'Few time references — adding dates and years would help AI assess freshness.' :
             'No temporal references — AI cannot tell when this information applies.'}
          </YourResult>
          <SectionLabel>Details</SectionLabel>
          <div className="space-y-0.5">
            <Detail label="References found" value={temporalRefs} />
            <Detail label="Density" value={`${r(temporalDensity)} per 1,000 tokens`} />
          </div>
          <SectionLabel>How to improve</SectionLabel>
          <ul className="list-disc list-inside space-y-1">
            <Tip>Reference specific dates when citing statistics</Tip>
            <Tip>Mention the current year when discussing trends</Tip>
            <Tip>Use phrases like "as of March 2024" to anchor information</Tip>
          </ul>
        </>
      ),
    });
  }

  // 12. Lexical Diversity (TTR)
  if (!excludedMetrics.has('Lexical Diversity (TTR)')) {
    allMetrics.push({
      name: 'Word Variety',
      rawValue: `${r(ttrPct)}%`,
      score: lexicalScore,
      status: toBadge(lexicalStatus),
      children: (
        <>
          <SectionLabel>Why it matters</SectionLabel>
          <p className="text-xs text-slate-600">Vocabulary richness signals original, naturally-written content. AI uses lexical diversity to distinguish quality content from repetitive or generated text.</p>
          <SectionLabel>Your score</SectionLabel>
          <ScoreRangeBar
            currentValue={Math.round(ttrPct)}
            markerLabel={`${r(ttrPct)}%`}
            min={0}
            max={80}
            segments={[
              { size: 0.31, color: 'red', label: '<25%' },
              { size: 0.19, color: 'amber', label: '25–40%' },
              { size: 0.50, color: 'green', label: '≥40%' },
            ]}
          />
          <YourResult>
            {lexicalStatus === 'good' ? 'Rich vocabulary — your writing shows natural variety and originality.' :
             lexicalStatus === 'warn' ? 'Moderate diversity — try varying your word choices more.' :
             'Low vocabulary diversity — repetitive language may signal low-quality content to AI.'}
          </YourResult>
          <SectionLabel>Details</SectionLabel>
          <div className="space-y-0.5">
            <Detail label="Unique words" value={uniqueWords} />
            <Detail label="Total words" value={totalWords} />
            <Detail label="TTR" value={`${r(ttrPct)}%`} />
          </div>
          <SectionLabel>How to improve</SectionLabel>
          <ul className="list-disc list-inside space-y-1">
            <Tip>Use synonyms instead of repeating the same terms</Tip>
            <Tip>Vary sentence structure and word choices</Tip>
            <Tip>Write naturally rather than optimizing for keyword density</Tip>
          </ul>
        </>
      ),
    });
  }

  // 13. Sentence Redundancy (Content Repetition)
  if (!excludedMetrics.has('Sentence Redundancy') && sentenceRedundancy && !sentenceRedundancy.error) {
    allMetrics.push({
      name: 'Content Repetition',
      rawValue: `${r(srRedundantPct)}%`,
      score: srScore,
      status: toBadge(srStatus),
      children: (
        <>
          <SectionLabel>Why it matters</SectionLabel>
          <p className="text-xs text-slate-600">Adjacent sentences that say the same thing waste the reader's time and signal low-quality content to AI. Each sentence should add new information.</p>
          <SectionLabel>Your score</SectionLabel>
          <ScoreRangeBar
            currentValue={Math.round(srRedundantPct)}
            markerLabel={`${r(srRedundantPct)}%`}
            min={0}
            max={50}
            segments={[
              { size: 0.20, color: 'green', label: '0–10%' },
              { size: 0.40, color: 'amber', label: '10–20%' },
              { size: 0.40, color: 'red', label: '>20%' },
            ]}
          />
          <YourResult>
            {srStatus === 'good' ? 'Minimal repetition — your sentences each contribute unique information.' :
             srStatus === 'warn' ? 'Some repetition detected — consider merging or cutting similar sentences.' :
             'High repetition — many consecutive sentences convey the same information.'}
          </YourResult>
          <SectionLabel>Details</SectionLabel>
          <div className="space-y-0.5">
            <Detail label="Redundant sentences" value={`${srRedundantCount} / ${srTotalSentences}`} />
            <Detail label="Redundancy rate" value={`${r(srRedundantPct)}%`} />
            <Detail label="Avg. adjacent similarity" value={`${(srAvgSimilarity * 100).toFixed(1)}%`} />
          </div>
          {srPairs.length > 0 && (
            <>
              <SectionLabel>Most similar pairs</SectionLabel>
              <div className="space-y-2">
                {srPairs.map((pair, i) => (
                  <div key={i} className="bg-orange-50 border border-orange-200 rounded-lg p-3 text-xs">
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="font-medium text-orange-700">Pair {i + 1}</span>
                      <span className="text-orange-600 font-mono">{(pair.similarity * 100).toFixed(1)}% similar</span>
                    </div>
                    <p className="text-slate-600 italic mb-1">"{pair.sentenceA.length > 120 ? pair.sentenceA.slice(0, 120) + '…' : pair.sentenceA}"</p>
                    <p className="text-slate-600 italic">"{pair.sentenceB.length > 120 ? pair.sentenceB.slice(0, 120) + '…' : pair.sentenceB}"</p>
                  </div>
                ))}
              </div>
            </>
          )}
          <SectionLabel>How to improve</SectionLabel>
          <ul className="list-disc list-inside space-y-1">
            <Tip>Each sentence should introduce new information</Tip>
            <Tip>Avoid rephrasing the same point in consecutive sentences</Tip>
            <Tip>If two sentences say the same thing, merge them or cut one</Tip>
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
      score: toneSuitability.toLowerCase().includes('excellent') || toneSuitability.toLowerCase().includes('perfect') ? 9 :
             toneSuitability.toLowerCase().includes('good') || toneSuitability.toLowerCase().includes('suitable') ? 7 :
             toneSuitability.toLowerCase().includes('fair') || toneSuitability.toLowerCase().includes('moderate') ? 5 :
             toneSuitability.toLowerCase().includes('poor') || toneSuitability.toLowerCase().includes('mismatch') ? 2 : 5,
      status: toneSuitability.toLowerCase().includes('excellent') || toneSuitability.toLowerCase().includes('perfect') || toneSuitability.toLowerCase().includes('good') || toneSuitability.toLowerCase().includes('suitable') ? 'pass' :
              toneSuitability.toLowerCase().includes('fair') || toneSuitability.toLowerCase().includes('moderate') ? 'average' : 'fail',
      children: (
        <>
          <SectionLabel>Why it matters</SectionLabel>
          <p className="text-xs text-slate-600">AI evaluates whether your writing tone matches your target audience. Mismatched tone reduces citation confidence.</p>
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
            color={overallPct >= 70 ? 'emerald' : overallPct >= 40 ? 'amber' : 'red'}
          />
          <div>
            <h2 className="text-lg font-semibold text-slate-900">Content Analysis</h2>
            <p className="text-xs text-slate-500">How well your content performs across AI readiness signals</p>
          </div>
        </div>

        {/* AI Description */}
        {pageDescription && (
          <div className="mx-5 sm:mx-6 mb-4 p-3 bg-slate-50 rounded-lg border border-slate-100">
            <p className="text-xs font-medium text-slate-500 mb-1">How AI understands your page</p>
            <p className="text-sm text-slate-700 leading-relaxed">{pageDescription}</p>
          </div>
        )}

        {/* Divider */}
        <div className="flex items-center gap-2 px-5 sm:px-6 mb-1">
          <div className="flex-1 h-px bg-slate-200" />
          <span className="text-[11px] text-slate-400 font-medium uppercase tracking-wider">Ordered by importance</span>
          <div className="flex-1 h-px bg-slate-200" />
        </div>

        {/* Metrics */}
        <div>
          {allMetrics.map((metric) => (
            <CollapsibleMetric
              key={metric.name}
              status={metric.status}
              name={metric.name}
              rawValue={metric.rawValue}
            >
              {metric.children}
              <LearnMore metricName={metric.name} />
            </CollapsibleMetric>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}
