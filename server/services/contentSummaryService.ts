/**
 * Content Summary Service
 *
 * Generates a natural-language summary of content analysis signals
 * for display in the Content Analysis section of reports.
 */

import type { DensityAnalysis } from './densityService';
import type { AITextAnalysis } from './aiTextService';
import { quote, type SentenceExample } from './quickWinExamples';
import { englishOnlyNote, isNonEnglish } from '@shared/pageLanguage';
import { getThinContentThreshold, thinContentImpact } from '@shared/thinContent';
import {
  scoreVocabularyDiversity,
  uniqueWordPct,
  type UniquenessSignals,
} from '@shared/contentRepetition';

export interface ContentPageSummary {
  verdict: string;
  topIssues: Array<{
    type: string;
    count: number;
    description: string;
    impact: 'high' | 'medium' | 'low';
  }>;
  quickWins: string[];
  pageTypeNote: string;
  stats: {
    totalSentences: number;
    highCount: number;
    mediumCount: number;
    lowCount: number;
    topFillerWords: string[];
    avgClaimScore: number;
    sentencesWithNoEntities: number;
    sentencesWithHedging: number;
    sentencesOverLength: number;
  };
}

interface BuildContentSummaryParams {
  densitySignals: DensityAnalysis;
  structuralSignals: {
    table_list_density: number;
    heading_hierarchy_violations: number;
    duplicate_heading_count: number;
  };
  freshnessSignals: { temporal_word_density: number };
  uniquenessSignals: UniquenessSignals;
  factualitySignals: { body_external_link_density: number };
  frontLoadedDensity: { score: number };
  extractedWordCount: number;
  rawStaticWordCount: number;
  pageType: string;
  aiTextSignals?: AITextAnalysis;
  /** Declared language (see shared/pageLanguage.ts). */
  pageLanguage?: string | null;
}

/** Score thresholds for impact classification */
function impactLevel(score: number): 'high' | 'medium' | 'low' {
  if (score < 4) return 'high';
  if (score < 7) return 'medium';
  return 'low';
}

/**
 * Vocabulary diversity as a 0-10 score. Delegates to the shared scorer so the
 * summary, the report card and the API all describe the same measurement.
 */
function ttrScore(us: UniquenessSignals): number {
  return scoreVocabularyDiversity(us);
}

function freshnessScore(temporalDensity: number): number {
  // temporal_word_density of 5+ per 1000 tokens is good
  return Math.min(10, temporalDensity * 2);
}

function externalLinkScore(density: number): number {
  // body_external_link_density of 5+ per 1000 tokens is good
  return Math.min(10, density * 2);
}

function headingScore(params: BuildContentSummaryParams['structuralSignals']): number {
  let score = 10;
  score -= params.heading_hierarchy_violations * 1.5;
  score -= params.duplicate_heading_count * 1;
  return Math.max(0, Math.min(10, score));
}

function tableListScore(density: number): number {
  if (density >= 10) return 10;
  if (density >= 5) return 7;
  if (density >= 2) return 5;
  return 2;
}

function wordCountScore(wordCount: number): number {
  if (wordCount >= 800) return 10;
  if (wordCount >= 500) return 7;
  if (wordCount >= 300) return 5;
  if (wordCount >= 150) return 3;
  return 1;
}

/** Get page type expectations */
function getPageTypeNote(pageType: string, params: BuildContentSummaryParams): string {
  const wc = params.extractedWordCount;
  const pt = pageType.toLowerCase();

  if (pt.includes('homepage') || pt === 'home') {
    return `As a homepage, factual density expectations are lower. Focus on clear value propositions and structured navigation. ${wc} words detected.`;
  }
  if (pt.includes('article') || pt.includes('blog')) {
    return `Articles should be citation-heavy with strong factual density and external references. ${wc} words detected, which is ${wc >= 800 ? 'solid' : wc >= 500 ? 'adequate' : 'thin'} for an article.`;
  }
  if (pt.includes('product')) {
    return `Product pages should emphasize specs, comparisons, and concrete details over narrative. ${wc} words of content detected.`;
  }
  if (pt.includes('landing')) {
    return `Landing pages balance persuasion with specifics. AI systems value concrete claims over marketing language. ${wc} words detected.`;
  }
  if (
    pt.includes('documentation') ||
    pt.includes('docs') ||
    pt.includes('guide') ||
    pt.includes('tutorial')
  ) {
    return `Documentation pages benefit from structured content with code examples, tables, and step-by-step details. ${wc} words detected.`;
  }
  if (pt.includes('faq') || pt.includes('help')) {
    return `FAQ pages work well for AI citation when each answer is self-contained with specific details. ${wc} words detected.`;
  }
  return `${pageType} page with ${wc} words of extracted content. Focus on specificity and concrete details for AI readability.`;
}

/** Build the top issues list from all available signals */
function buildTopIssues(params: BuildContentSummaryParams): ContentPageSummary['topIssues'] {
  const {
    densitySignals,
    structuralSignals,
    freshnessSignals,
    uniquenessSignals,
    factualitySignals,
    extractedWordCount,
    pageType,
  } = params;

  const issues: ContentPageSummary['topIssues'] = [];

  // Entity density
  if (densitySignals.entityScore < 7) {
    const impact = impactLevel(densitySignals.entityScore);
    issues.push({
      type: 'Facts & Details',
      count: densitySignals.entityCount,
      description: `Only ${densitySignals.entityCount} specific details found (ratio: ${densitySignals.entityRatio.toFixed(1)} per 100 tokens). AI systems prefer content rich with specific facts, numbers, and concrete terms.`,
      impact,
    });
  }

  // Fluff/filler
  if (densitySignals.fluffScore < 7) {
    const impact = impactLevel(densitySignals.fluffScore);
    const topFluff = densitySignals.fluffWords
      .slice(0, 3)
      .map((f) => `"${f.word}"`)
      .join(', ');
    issues.push({
      type: 'Filler Words',
      count: densitySignals.fluffWords.reduce((sum, f) => sum + f.count, 0),
      description: `Filler words make up ${densitySignals.fluffPercentage.toFixed(1)}% of content. Top offenders: ${topFluff || 'various vague terms'}. These dilute signal density for AI crawlers.`,
      impact,
    });
  }

  // Word count (thin content) - page-type-aware threshold
  const thinThreshold = getThinContentThreshold(pageType);
  if (extractedWordCount < thinThreshold) {
    const gap = thinThreshold - extractedWordCount;
    const thinImpact = thinContentImpact(gap);
    issues.push({
      type: 'Thin Content',
      count: extractedWordCount,
      description: `Only ${extractedWordCount} words of extractable content for a ${pageType || 'general'} page. This page type typically needs at least ${thinThreshold} words for reliable AI citation context.`,
      impact: thinImpact,
    });
  }

  // Heading issues
  const hScore = headingScore(structuralSignals);
  if (hScore < 7) {
    const parts: string[] = [];
    if (structuralSignals.heading_hierarchy_violations > 0) {
      parts.push(
        `${structuralSignals.heading_hierarchy_violations} heading level skip${structuralSignals.heading_hierarchy_violations > 1 ? 's' : ''}`,
      );
    }
    if (structuralSignals.duplicate_heading_count > 0) {
      parts.push(
        `${structuralSignals.duplicate_heading_count} duplicate heading${structuralSignals.duplicate_heading_count > 1 ? 's' : ''}`,
      );
    }
    issues.push({
      type: 'Heading Structure',
      count:
        structuralSignals.heading_hierarchy_violations + structuralSignals.duplicate_heading_count,
      description: `Heading issues: ${parts.join(', ')}. Clean headings help AI understand your content structure.`,
      impact: impactLevel(hScore),
    });
  }

  // Tables and lists (separate from headings)
  const tlScore = tableListScore(structuralSignals.table_list_density);
  if (tlScore < 7) {
    issues.push({
      type: 'Tables and Lists',
      count: Math.round(structuralSignals.table_list_density),
      description: `Only ${structuralSignals.table_list_density.toFixed(0)}% of content uses tables or lists. Structured content is easier for AI to extract and cite.`,
      impact: impactLevel(tlScore),
    });
  }

  // Vocabulary diversity
  const ttr = ttrScore(uniquenessSignals);
  if (ttr < 5) {
    const realUniquePct = Math.round(uniqueWordPct(uniquenessSignals) ?? 0);
    issues.push({
      type: 'Vocabulary Diversity',
      count: realUniquePct,
      description: `The page keeps reusing the same words as it goes (${realUniquePct}% of its ${(uniquenessSignals.totalTokens ?? 0).toLocaleString()} words are distinct). Varied vocabulary helps AI distinguish your content from generic sources.`,
      impact: impactLevel(ttr),
    });
  }

  // Freshness signals
  const fScore = freshnessScore(freshnessSignals.temporal_word_density);
  if (fScore < 4) {
    issues.push({
      type: 'Freshness Signals',
      count: Math.round(freshnessSignals.temporal_word_density * 10) / 10,
      description: `Very few temporal references detected (density: ${freshnessSignals.temporal_word_density.toFixed(1)} per 1000 tokens). Adding dates, timeframes, and recent references helps AI assess content currency.`,
      impact: 'medium',
    });
  }

  // External citations
  const elScore = externalLinkScore(factualitySignals.body_external_link_density);
  if (elScore < 4) {
    issues.push({
      type: 'External Citations',
      count: Math.round(factualitySignals.body_external_link_density * 10) / 10,
      description: `Low external link density (${factualitySignals.body_external_link_density.toFixed(1)} per 1000 tokens). Citing authoritative sources strengthens credibility for AI systems.`,
      impact: 'medium',
    });
  }

  // AI Text detection
  const aiText = params.aiTextSignals;
  if (aiText && aiText.score >= 0 && aiText.score < 6) {
    const phraseList = aiText.topTellPhrases
      .slice(0, 3)
      .map((p) => `"${p}"`)
      .join(', ');
    const wordList = aiText.topTellWords
      .slice(0, 3)
      .map((w) => `"${w.word}"`)
      .join(', ');
    const parts: string[] = [];
    if (phraseList) parts.push(`AI-typical phrases like ${phraseList}`);
    if (wordList) parts.push(`overused vocabulary like ${wordList}`);
    issues.push({
      type: 'AI-Generated Text',
      count: aiText.triggeredFamilies,
      description: `Content shows signs of AI generation${parts.length > 0 ? ': ' + parts.join(', and ') : ''}. AI search engines like Google and Perplexity deprioritize AI-generated content in favor of human expertise.`,
      impact: aiText.verdict === 'fail' ? 'high' : 'medium',
    });
  }

  // Claim density
  if (densitySignals.claimDensity && densitySignals.claimDensity.score < 5) {
    issues.push({
      type: 'Claim Strength',
      count: Math.round(densitySignals.claimDensity.highClaimPct),
      description: `Only ${densitySignals.claimDensity.highClaimPct.toFixed(0)}% of sentences score as high-claim. Average claim score is ${densitySignals.claimDensity.avgScore.toFixed(2)}, meaning most sentences lack citable substance.`,
      impact: impactLevel(densitySignals.claimDensity.score),
    });
  }

  // Sort by impact severity, then return top 4
  const impactOrder = { high: 0, medium: 1, low: 2 };
  issues.sort((a, b) => impactOrder[a.impact] - impactOrder[b.impact]);
  return issues.slice(0, 4);
}

/** Generate specific, actionable quick wins based on weak signals */
function buildQuickWins(
  params: BuildContentSummaryParams,
  issues: ContentPageSummary['topIssues'],
): string[] {
  const {
    densitySignals,
    structuralSignals,
    freshnessSignals,
    factualitySignals,
    extractedWordCount,
  } = params;
  const wins: string[] = [];

  // Each tip quotes a real sentence from the page when there is one, so the
  // owner knows exactly what to change. Each sentence is quoted only once.
  const examples = densitySignals.examples;
  const used = new Set<string>();
  const take = (pick: (s: SentenceExample) => boolean): SentenceExample | undefined => {
    const found = examples?.weakSentences.find((s) => !used.has(s.text) && pick(s));
    if (found) used.add(found.text);
    return found;
  };

  // Filler word specific advice
  if (densitySignals.fluffScore < 7 && densitySignals.fluffWords.length > 0) {
    const topTwo = densitySignals.fluffWords.slice(0, 2);
    const example = take((s) => s.fillerWords.includes(topTwo[0].word));
    const forExample = example ? ` For example: ${quote(example.text)}` : '';
    if (topTwo.length >= 2) {
      wins.push(
        `Remove or replace "${topTwo[0].word}" (${topTwo[0].count}x) and "${topTwo[1].word}" (${topTwo[1].count}x) with specific details.${forExample}`,
      );
    } else if (topTwo.length === 1) {
      wins.push(
        `Replace "${topTwo[0].word}" (used ${topTwo[0].count} times) with concrete facts or named examples.${forExample}`,
      );
    }
  }

  // Entity density advice
  if (densitySignals.entityScore < 7) {
    const example = take((s) => !s.hasEntities);
    if (densitySignals.numericCount < 3) {
      wins.push(
        example
          ? `Add specific numbers or data points, starting with ${quote(example.text)} Quantified claims are more citable than qualitative ones.`
          : 'Add specific numbers, percentages, or data points. Quantified claims are more citable than qualitative ones.',
      );
    } else {
      wins.push(
        example
          ? `Replace vague references with specific names, companies, or sources, starting with ${quote(example.text)}`
          : 'Replace vague references like "industry leaders" or "experts agree" with specific names, companies, or sources.',
      );
    }
  }

  // Structural advice
  if (structuralSignals.heading_hierarchy_violations > 0) {
    wins.push(
      `Fix ${structuralSignals.heading_hierarchy_violations} heading hierarchy skip${structuralSignals.heading_hierarchy_violations > 1 ? 's' : ''} (e.g., jumping from H2 to H4). Consistent hierarchy helps AI parse content sections.`,
    );
  }
  if (structuralSignals.table_list_density < 2 && densitySignals.totalTokens > 200) {
    wins.push(
      'Add a comparison table or bulleted list of key points. Structured data is easier for AI to extract and cite.',
    );
  }

  // Freshness advice, dated from the scan, not a year written into the code.
  if (freshnessSignals.temporal_word_density < 2) {
    const asOf = new Date().toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    wins.push(
      examples?.undatedTimeSentence
        ? `Add dates to time-bound claims like ${quote(examples.undatedTimeSentence)} (for example "as of ${asOf}").`
        : `Add dates to your most recent claims, for example "as of ${asOf}", to improve freshness signals.`,
    );
  }

  // External citation advice
  if (factualitySignals.body_external_link_density < 2) {
    wins.push(
      examples?.topClaimSentence
        ? `Link to 2-3 authoritative external sources that back up your key claims, starting with ${quote(examples.topClaimSentence)}`
        : 'Link to 2-3 authoritative external sources that back up your key claims. This builds credibility with AI systems.',
    );
  }

  // Thin content advice
  const thinThreshold = getThinContentThreshold(params.pageType);
  if (extractedWordCount < thinThreshold) {
    wins.push(
      `Expand content from ${extractedWordCount} to at least ${thinThreshold} words. Add specific examples, case studies, or data to give AI systems enough context.`,
    );
  }

  // AI text advice
  const aiText = params.aiTextSignals;
  if (aiText && aiText.score >= 0 && aiText.score < 6) {
    if (aiText.topTellPhrases.length > 0) {
      const topPhrase = aiText.topTellPhrases[0];
      wins.push(
        `Replace AI-typical phrases like "${topPhrase}" with your own natural voice. AI search engines reward authentic human writing.`,
      );
    }
    if (aiText.topTellWords.length > 0 && aiText.topTellWords[0].count >= 2) {
      const topWord = aiText.topTellWords[0];
      wins.push(
        `The word "${topWord.word}" appears ${topWord.count} times — a hallmark of AI writing. Use more specific, varied language.`,
      );
    }
  }

  // Claim density advice: the weakest sentence left, with its own fix.
  if (densitySignals.claimDensity && densitySignals.claimDensity.avgScore < 0.4) {
    const example = take(() => true);
    wins.push(
      example
        ? `Rewrite this sentence: ${quote(example.text)} ${example.suggestion}.`
        : 'Rewrite vague sentences to include at least one specific fact, name, or number each. Every sentence should carry citable information.',
    );
  }

  return wins.slice(0, 4);
}

/** Estimate sentence-level stats from available signals */
function buildStats(params: BuildContentSummaryParams): ContentPageSummary['stats'] {
  const { densitySignals, extractedWordCount } = params;

  // Estimate sentence count from word count (average sentence ~15-20 words)
  const estimatedSentences = Math.max(1, Math.round(extractedWordCount / 17));

  // Derive high/medium/low from claim density if available
  let highCount = 0;
  let mediumCount = 0;
  let lowCount = 0;

  if (densitySignals.claimDensity) {
    highCount = Math.round((estimatedSentences * densitySignals.claimDensity.highClaimPct) / 100);
    // Estimate medium as sentences with moderate claim scores
    const remainingSentences = estimatedSentences - highCount;
    if (densitySignals.claimDensity.avgScore >= 0.4) {
      mediumCount = Math.round(remainingSentences * 0.6);
      lowCount = remainingSentences - mediumCount;
    } else {
      mediumCount = Math.round(remainingSentences * 0.3);
      lowCount = remainingSentences - mediumCount;
    }
  } else {
    // Fallback: estimate from entity score
    if (densitySignals.entityScore >= 7) {
      highCount = Math.round(estimatedSentences * 0.4);
      mediumCount = Math.round(estimatedSentences * 0.35);
      lowCount = estimatedSentences - highCount - mediumCount;
    } else if (densitySignals.entityScore >= 4) {
      highCount = Math.round(estimatedSentences * 0.2);
      mediumCount = Math.round(estimatedSentences * 0.4);
      lowCount = estimatedSentences - highCount - mediumCount;
    } else {
      highCount = Math.round(estimatedSentences * 0.1);
      mediumCount = Math.round(estimatedSentences * 0.2);
      lowCount = estimatedSentences - highCount - mediumCount;
    }
  }

  // Estimate sentences with no entities
  const entityCoverage = Math.min(1, densitySignals.entityRatio / 15); // 15 per 100 tokens = full coverage
  const sentencesWithNoEntities = Math.round(estimatedSentences * (1 - entityCoverage));

  // Estimate hedging from fluff
  const hedgingRatio = Math.min(0.5, densitySignals.fluffPercentage / 20);
  const sentencesWithHedging = Math.round(estimatedSentences * hedgingRatio);

  // Estimate over-length sentences
  const avgWordsPerSentence = extractedWordCount / estimatedSentences;
  const overLengthRatio =
    avgWordsPerSentence > 25 ? Math.min(0.4, (avgWordsPerSentence - 25) / 30) : 0;
  const sentencesOverLength = Math.round(estimatedSentences * overLengthRatio);

  return {
    totalSentences: estimatedSentences,
    highCount,
    mediumCount,
    lowCount,
    topFillerWords: densitySignals.fluffWords.slice(0, 5).map((f) => f.word),
    avgClaimScore: densitySignals.claimDensity?.avgScore ?? 0,
    sentencesWithNoEntities,
    sentencesWithHedging,
    sentencesOverLength,
  };
}

/** Build the verdict string from signals */
function buildVerdict(params: BuildContentSummaryParams): string {
  const {
    densitySignals,
    structuralSignals,
    factualitySignals,
    uniquenessSignals,
    frontLoadedDensity,
    extractedWordCount,
  } = params;

  // Thin content gets a direct call-out, against the threshold for this page
  // type: a contact page was told it "needs at least 500 words" while its
  // Thin Content issue said 60.
  const thinThreshold = getThinContentThreshold(params.pageType);
  if (extractedWordCount < Math.min(200, thinThreshold)) {
    return `This page has thin content with only ${extractedWordCount} words of extractable text. A page like this needs at least ${thinThreshold} words to give AI systems enough context for citation, so expanding with specific details should be the first priority.`;
  }

  // Collect scored signals for ranking
  const signals: { name: string; score: number; posMsg: string; negMsg: string }[] = [
    {
      name: 'entity',
      score: densitySignals.entityScore,
      posMsg: `Your content is packed with specific facts and data points, with strong factual density at ${densitySignals.entityRatio.toFixed(1)} per 100 tokens`,
      negMsg: `Your content has few specific facts and details, with only ${densitySignals.entityRatio.toFixed(1)} per 100 tokens and ${densitySignals.entityCount} unique details found`,
    },
    {
      name: 'fluff',
      score: densitySignals.fluffScore,
      posMsg: `The writing is clean and direct with minimal filler words (${densitySignals.fluffPercentage.toFixed(1)}%)`,
      negMsg: `Filler words at ${densitySignals.fluffPercentage.toFixed(1)}% dilute the signal for AI crawlers`,
    },
    {
      name: 'headings',
      score: headingScore(structuralSignals),
      posMsg: 'Clean heading structure that AI can easily follow',
      negMsg: `Heading structure needs work, with ${structuralSignals.heading_hierarchy_violations} heading issue${structuralSignals.heading_hierarchy_violations !== 1 ? 's' : ''}${structuralSignals.duplicate_heading_count > 0 ? ` and ${structuralSignals.duplicate_heading_count} duplicate heading${structuralSignals.duplicate_heading_count !== 1 ? 's' : ''}` : ''}`,
    },
    {
      name: 'tablesLists',
      score: tableListScore(structuralSignals.table_list_density),
      posMsg: `Good use of tables and lists (${structuralSignals.table_list_density.toFixed(0)}% of content)`,
      negMsg: `Low use of tables and lists (${structuralSignals.table_list_density.toFixed(0)}% of content). Structured content is easier for AI to pick up`,
    },
    {
      name: 'citations',
      score: externalLinkScore(factualitySignals.body_external_link_density),
      posMsg: 'Good use of external citations to back up claims',
      negMsg: 'Few external citations to establish credibility with AI systems',
    },
    {
      name: 'vocabulary',
      score: ttrScore(uniquenessSignals),
      posMsg: `Diverse vocabulary with ${Math.round(uniqueWordPct(uniquenessSignals) ?? 0)}% unique words`,
      negMsg: `Low vocabulary diversity (${Math.round(uniqueWordPct(uniquenessSignals) ?? 0)}% unique words) makes content harder for AI to distinguish`,
    },
    {
      name: 'frontLoading',
      score: frontLoadedDensity.score,
      posMsg: 'Key information is well front-loaded in sections',
      negMsg: 'Important details are buried deep in sections instead of front-loaded',
    },
  ];

  // Add claim density if available
  if (densitySignals.claimDensity) {
    signals.push({
      name: 'claims',
      score: densitySignals.claimDensity.score,
      posMsg: `${densitySignals.claimDensity.highClaimPct.toFixed(0)}% of sentences carry strong, citable claims`,
      negMsg: `Only ${densitySignals.claimDensity.highClaimPct.toFixed(0)}% of sentences carry strong claims`,
    });
  }

  // Sort: best first
  signals.sort((a, b) => b.score - a.score);
  const best = signals[0];
  const worst = signals[signals.length - 1];

  // Build verdict based on overall quality
  const avgScore = signals.reduce((s, sig) => s + sig.score, 0) / signals.length;

  if (avgScore >= 7) {
    // Strong overall
    const secondBest = signals[1];
    let verdict = `${best.posMsg}. ${secondBest.score >= 7 ? secondBest.posMsg + '.' : ''}`;
    if (worst.score < 7) {
      verdict += ` The main opportunity is: ${worst.negMsg.charAt(0).toLowerCase() + worst.negMsg.slice(1)}.`;
    }
    return verdict.trim();
  }

  if (avgScore >= 4) {
    // Mixed
    let verdict = '';
    if (best.score >= 7) {
      verdict = `${best.posMsg}. `;
    } else {
      verdict = `Your content has room to grow. `;
    }
    verdict += `The biggest gap: ${worst.negMsg.charAt(0).toLowerCase() + worst.negMsg.slice(1)}.`;
    // Add a second issue if there is one
    const secondWorst = signals[signals.length - 2];
    if (secondWorst && secondWorst.score < 5) {
      verdict += ` Also, ${secondWorst.negMsg.charAt(0).toLowerCase() + secondWorst.negMsg.slice(1)}.`;
    }
    return verdict.trim();
  }

  // Weak overall
  let verdict = `This content needs significant improvement for AI readiness. ${worst.negMsg}, and ${signals[signals.length - 2]?.negMsg ? signals[signals.length - 2].negMsg.charAt(0).toLowerCase() + signals[signals.length - 2].negMsg.slice(1) : 'overall signal strength is low'}.`;
  if (extractedWordCount < getThinContentThreshold(params.pageType)) {
    verdict += ` With only ${extractedWordCount} words, expanding the content with specific facts should be the top priority.`;
  }
  return verdict.trim();
}

export function buildContentSummary(params: BuildContentSummaryParams): ContentPageSummary {
  const topIssues = buildTopIssues(params);
  const quickWins = buildQuickWins(params, topIssues);
  const typeNote = getPageTypeNote(params.pageType, params);
  const pageTypeNote =
    params.pageLanguage && isNonEnglish(params.pageLanguage)
      ? `${englishOnlyNote(params.pageLanguage)} ${typeNote}`.trim()
      : typeNote;
  const stats = buildStats(params);
  const verdict = buildVerdict(params);

  return {
    verdict,
    topIssues,
    quickWins,
    pageTypeNote,
    stats,
  };
}
