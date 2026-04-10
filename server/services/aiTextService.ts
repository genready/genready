/**
 * AI Text Detection Service
 *
 * Deterministic, fast detection of AI-generated text patterns.
 * Produces a 0-10 score (higher = more human-like) from 5 signal families:
 *   A. Punctuation patterns (15%)
 *   B. AI tell phrases (30%)
 *   C. AI vocabulary (20%)
 *   D. Structural uniformity (20%)
 *   E. Statistical patterns (15%)
 */

// ── Interpolation helper ────────────────────────────────────────────────────

function interpolateScore(value: number, points: [number, number][]): number {
  if (value <= points[0][0]) return points[0][1];
  if (value >= points[points.length - 1][0]) return points[points.length - 1][1];
  for (let i = 0; i < points.length - 1; i++) {
    const [x0, y0] = points[i];
    const [x1, y1] = points[i + 1];
    if (value >= x0 && value <= x1) {
      const t = (value - x0) / (x1 - x0);
      return y0 + t * (y1 - y0);
    }
  }
  return points[points.length - 1][1];
}

// ── Constants ───────────────────────────────────────────────────────────────

/** Page types that get academic/technical dampening */
const ACADEMIC_PAGE_TYPES = new Set([
  'ScholarlyArticle',
  'TechArticle',
  'Documentation',
  'MedicalWebPage',
  'AcademicArticle',
  'ResearchArticle',
]);

/**
 * AI tell phrases — specifically diagnostic of AI-generated text.
 * Phrases already in densityService FILLER_PHRASES are excluded to avoid
 * double-penalizing. These are phrases that humans almost never write
 * but AI produces constantly.
 */
const AI_TELL_PHRASES: string[] = [
  // Discourse markers (high signal)
  'delve into',
  'delve deeper',
  "let's delve",
  'delves into',
  'navigate the complexities',
  'navigate the landscape',
  'navigate this landscape',
  'stands as a testament',
  'serve as a testament',
  'tapestry of',
  'rich tapestry',
  'beacon of',
  'a beacon for',
  'landscape of',
  'the landscape of',
  'realm of possibility',
  'in the realm of',
  'embark on a journey',
  'embark on this journey',
  'poised to revolutionize',
  'poised to transform',
  'reshaping the way',
  'revolutionizing the way',
  'at the forefront of',
  'at the cutting edge of',
  'ushering in a new era',
  'dawn of a new era',

  // Superlative hedges (medium signal)
  'a wide range of',
  'a myriad of',
  'a plethora of',
  'plays a crucial role',
  'plays a pivotal role',
  'plays a vital role',
  'plays an important role',
  'plays a key role',
  'is a game-changer',
  'is a game changer',
  'game-changing',
  'is paramount',
  'is of paramount importance',
  'is indispensable',
  'remains indispensable',
  'cannot be overstated',
  "can't be overstated",

  // AI structural phrases
  'in this comprehensive guide',
  'this comprehensive guide',
  'without further ado',
  "let's dive in",
  "let's explore",
  "let's take a closer look",
  "let's break it down",
  "let's break down",
  "here's what you need to know",
  'what you need to know',
  'the short answer is',
  'in a nutshell',
  "whether you're a",
  'whether you are a',
  "you're not alone",
  'you are not alone',
  'rest assured',
  'fear not',

  // AI connective phrases (counted but domain-dampened)
  'it is also worth noting',
  'it bears mentioning',
  'equally important is',
  'not to mention',
  'on the other hand',
  'by the same token',
  "it's no surprise that",
  'it comes as no surprise',
  'this is particularly true',
  'this is especially true',
  'this raises the question',
  'this begs the question',
];

/**
 * Connective words that are legitimate in academic writing.
 * These get 70% dampening for academic/scholarly page types.
 */
const AI_CONNECTIVE_STARTERS: string[] = [
  'furthermore',
  'moreover',
  'additionally',
  'consequently',
  'nevertheless',
  'nonetheless',
  'subsequently',
  'conversely',
  'correspondingly',
  'likewise',
  'similarly',
  'alternatively',
  'notably',
  'importantly',
  'significantly',
  'interestingly',
  'remarkably',
  'undeniably',
  'undoubtedly',
  'inevitably',
];

/**
 * AI-overused vocabulary — words that appear far more frequently in
 * AI-generated text than in typical human web content.
 */
const AI_TELL_VOCABULARY: string[] = [
  // Adjectives
  'comprehensive',
  'robust',
  'seamless',
  'cutting-edge',
  'holistic',
  'nuanced',
  'pivotal',
  'multifaceted',
  'groundbreaking',
  'transformative',
  'innovative',
  'meticulous',
  'intricate',
  'unparalleled',
  'invaluable',
  'indispensable',
  'paramount',
  'versatile',
  'dynamic',
  'synergistic',
  'actionable',
  'scalable',
  'bespoke',
  'curated',
  // Verbs
  'leverage',
  'streamline',
  'foster',
  'bolster',
  'harness',
  'underscore',
  'facilitate',
  'empower',
  'elevate',
  'spearhead',
  'cultivate',
  'catalyze',
  'optimize',
  'orchestrate',
  'exemplify',
  // Adverbs
  'meticulously',
  'seamlessly',
  'holistically',
  'strategically',
  'inherently',
  'fundamentally',
  'ultimately',
];

// ── Signal computation functions ────────────────────────────────────────────

/**
 * A. Punctuation patterns — em dashes, semicolons, sentence-initial conjunctions
 */
function computePunctuationSignal(
  text: string,
  tokens: number,
  sentences: string[],
  isAcademic: boolean,
): {
  score: number;
  emDashDensity: number;
  semicolonDensity: number;
  conjunctionStartDensity: number;
} {
  if (tokens === 0)
    return { score: 0, emDashDensity: 0, semicolonDensity: 0, conjunctionStartDensity: 0 };

  const per1k = (count: number) => (count / tokens) * 1000;

  // Em dash: \u2014 and -- (but not --- which is a horizontal rule in markdown)
  const emDashCount =
    (text.match(/\u2014/g) || []).length + (text.match(/(?<!\-)\-\-(?!\-)/g) || []).length;
  const emDashDensity = per1k(emDashCount);

  // Semicolons
  const semicolonCount = (text.match(/;/g) || []).length;
  const semicolonDensity = per1k(semicolonCount);

  // Sentence-initial conjunctions
  let conjunctionStarts = 0;
  for (const s of sentences) {
    const firstWord = s
      .trim()
      .split(/\s+/)[0]
      ?.replace(/[^a-zA-Z]/g, '')
      .toLowerCase();
    if (firstWord && AI_CONNECTIVE_STARTERS.includes(firstWord)) {
      conjunctionStarts++;
    }
  }
  let conjunctionStartDensity = per1k(conjunctionStarts);

  // Domain dampening for academic content
  if (isAcademic) {
    conjunctionStartDensity *= 0.3; // 70% reduction
  }

  // Sub-scores (0-1 where 1 = maximally AI-like)
  // Em dash: any occurrence is suspicious. Curve maps density to 0-1.
  const emDashSignal = interpolateScore(emDashDensity, [
    [0, 0],
    [0.5, 0.3],
    [1, 0.5],
    [2, 0.7],
    [4, 1.0],
  ]);

  // Semicolons: >2 per 1k starts triggering
  const semicolonSignal = interpolateScore(semicolonDensity, [
    [0, 0],
    [1, 0.1],
    [2, 0.3],
    [4, 0.6],
    [8, 1.0],
  ]);

  // Sentence-initial conjunctions
  const conjunctionSignal = interpolateScore(conjunctionStartDensity, [
    [0, 0],
    [2, 0.1],
    [5, 0.3],
    [10, 0.6],
    [20, 1.0],
  ]);

  // Weighted blend: em dashes 50%, semicolons 25%, conjunctions 25%
  const score = emDashSignal * 0.5 + semicolonSignal * 0.25 + conjunctionSignal * 0.25;

  return { score, emDashDensity, semicolonDensity, conjunctionStartDensity };
}

/**
 * B. AI tell phrase detection
 */
function computePhraseSignal(
  textLower: string,
  tokens: number,
): { score: number; matchedPhrases: string[]; phraseDensity: number } {
  if (tokens === 0) return { score: 0, matchedPhrases: [], phraseDensity: 0 };

  const matchedPhrases: string[] = [];
  let totalMatches = 0;

  for (const phrase of AI_TELL_PHRASES) {
    const regex = new RegExp(
      `\\b${phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')}\\b`,
      'gi',
    );
    const matches = textLower.match(regex);
    if (matches && matches.length > 0) {
      matchedPhrases.push(phrase);
      totalMatches += matches.length;
    }
  }

  const phraseDensity = (totalMatches / tokens) * 1000;

  // Co-occurrence threshold: need 3+ distinct phrases before signal activates meaningfully
  if (matchedPhrases.length < 3) {
    const dampened = phraseDensity * (matchedPhrases.length / 3);
    const score = interpolateScore(dampened, [
      [0, 0],
      [0.5, 0.1],
      [1, 0.2],
      [2, 0.4],
      [4, 0.7],
      [8, 1.0],
    ]);
    return { score, matchedPhrases, phraseDensity };
  }

  const score = interpolateScore(phraseDensity, [
    [0, 0],
    [0.5, 0.15],
    [1, 0.3],
    [2, 0.5],
    [4, 0.75],
    [8, 1.0],
  ]);

  return { score, matchedPhrases, phraseDensity };
}

/**
 * C. AI vocabulary detection
 */
function computeVocabularySignal(
  textLower: string,
  tokens: number,
  isAcademic: boolean,
): { score: number; matchedWords: { word: string; count: number }[]; vocabDensity: number } {
  if (tokens === 0) return { score: 0, matchedWords: [], vocabDensity: 0 };

  const matchedWords: { word: string; count: number }[] = [];
  let totalMatches = 0;

  for (const word of AI_TELL_VOCABULARY) {
    const regex = new RegExp(`\\b${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi');
    const matches = textLower.match(regex);
    if (matches && matches.length > 0) {
      matchedWords.push({ word, count: matches.length });
      totalMatches += matches.length;
    }
  }

  let vocabDensity = (totalMatches / tokens) * 1000;

  // Domain dampening: 30% reduction for academic content
  if (isAcademic) {
    vocabDensity *= 0.7;
  }

  // Sort by count descending
  matchedWords.sort((a, b) => b.count - a.count);

  const score = interpolateScore(vocabDensity, [
    [0, 0],
    [1, 0.1],
    [2, 0.25],
    [5, 0.5],
    [10, 0.75],
    [15, 1.0],
  ]);

  return { score, matchedWords: matchedWords.slice(0, 10), vocabDensity };
}

/**
 * D. Structural uniformity — paragraph/sentence length variance, opening patterns
 */
function computeStructuralSignal(
  text: string,
  paragraphs: string[],
  sentences: string[],
): { score: number; paragraphCV: number; sentenceCV: number; openingUniformity: number } {
  // Paragraph length coefficient of variation
  const paraLengths = paragraphs.map((p) => p.trim().split(/\s+/).length).filter((len) => len > 3); // skip very short paras

  let paragraphCV = 1.0; // default high variance = human
  if (paraLengths.length >= 3) {
    const mean = paraLengths.reduce((s, v) => s + v, 0) / paraLengths.length;
    if (mean > 0) {
      const variance = paraLengths.reduce((s, v) => s + (v - mean) ** 2, 0) / paraLengths.length;
      paragraphCV = Math.sqrt(variance) / mean;
    }
  }

  // Sentence length CV
  const sentLengths = sentences.map((s) => s.trim().split(/\s+/).length).filter((len) => len > 2);

  let sentenceCV = 1.0;
  if (sentLengths.length >= 5) {
    const mean = sentLengths.reduce((s, v) => s + v, 0) / sentLengths.length;
    if (mean > 0) {
      const variance = sentLengths.reduce((s, v) => s + (v - mean) ** 2, 0) / sentLengths.length;
      sentenceCV = Math.sqrt(variance) / mean;
    }
  }

  // Opening word uniformity: what % of paragraphs start with the same word?
  let openingUniformity = 0;
  if (paraLengths.length >= 3) {
    const openingWords: Record<string, number> = {};
    for (const p of paragraphs) {
      const firstWord = p
        .trim()
        .split(/\s+/)[0]
        ?.toLowerCase()
        .replace(/[^a-z]/g, '');
      if (firstWord && firstWord.length > 1) {
        openingWords[firstWord] = (openingWords[firstWord] || 0) + 1;
      }
    }
    const maxCount = Math.max(...Object.values(openingWords), 0);
    openingUniformity = paragraphs.length > 0 ? maxCount / paragraphs.length : 0;
  }

  // Sub-scores (0-1 where 1 = AI-like)
  // Low CV = uniform = AI-like
  const paraCVSignal = interpolateScore(paragraphCV, [
    [0.1, 1.0],
    [0.2, 0.7],
    [0.3, 0.4],
    [0.5, 0.15],
    [0.8, 0],
  ]);

  const sentCVSignal = interpolateScore(sentenceCV, [
    [0.1, 1.0],
    [0.2, 0.7],
    [0.3, 0.4],
    [0.5, 0.15],
    [0.8, 0],
  ]);

  // High uniformity = AI-like
  const openingSignal = interpolateScore(openingUniformity, [
    [0.2, 0],
    [0.35, 0.2],
    [0.5, 0.5],
    [0.7, 0.8],
    [0.9, 1.0],
  ]);

  const score = paraCVSignal * 0.35 + sentCVSignal * 0.35 + openingSignal * 0.3;

  return { score, paragraphCV, sentenceCV, openingUniformity };
}

/**
 * E. Statistical patterns — hapax ratio, exclamation counter-signal
 */
function computeStatisticalSignal(
  text: string,
  tokens: number,
): { score: number; hapaxRatio: number; hasExclamations: boolean } {
  if (tokens < 50) return { score: 0, hapaxRatio: 0.5, hasExclamations: false };

  const words = text
    .toLowerCase()
    .replace(/[^a-z\s'-]/g, '')
    .split(/\s+/)
    .filter((w) => w.length > 1);
  const wordCounts: Record<string, number> = {};
  for (const w of words) {
    wordCounts[w] = (wordCounts[w] || 0) + 1;
  }

  const totalUnique = Object.keys(wordCounts).length;
  const hapaxCount = Object.values(wordCounts).filter((c) => c === 1).length;
  const hapaxRatio = totalUnique > 0 ? hapaxCount / totalUnique : 0.5;

  // Exclamation marks: presence is a counter-signal (more human)
  const hasExclamations = /!/.test(text);

  // Low hapax = AI-like (AI reuses vocabulary more uniformly)
  const hapaxSignal = interpolateScore(hapaxRatio, [
    [0.2, 1.0],
    [0.3, 0.7],
    [0.4, 0.4],
    [0.5, 0.15],
    [0.6, 0],
  ]);

  // Exclamation counter-signal: reduces AI fingerprint
  const exclamationReduction = hasExclamations ? 0.15 : 0;

  const score = Math.max(0, hapaxSignal - exclamationReduction);

  return { score, hapaxRatio, hasExclamations };
}

// ── Main analysis function ──────────────────────────────────────────────────

export interface AITextSignalDetails {
  punctuation: {
    score: number;
    emDashDensity: number;
    semicolonDensity: number;
    conjunctionStartDensity: number;
  };
  phrases: { score: number; matchedPhrases: string[]; phraseDensity: number };
  vocabulary: {
    score: number;
    matchedWords: { word: string; count: number }[];
    vocabDensity: number;
  };
  structure: { score: number; paragraphCV: number; sentenceCV: number; openingUniformity: number };
  statistical: { score: number; hapaxRatio: number; hasExclamations: boolean };
}

export interface AITextAnalysis {
  /** 0-10, higher = more human-like */
  score: number;
  /** 0-1, higher = more AI-like */
  aiFingerprint: number;
  /** Per-family signal details */
  signals: AITextSignalDetails;
  /** Top AI tell phrases found in text */
  topTellPhrases: string[];
  /** Top AI vocabulary words found with counts */
  topTellWords: { word: string; count: number }[];
  /** Confidence level */
  confidence: 'high' | 'medium' | 'low';
  /** Pass/Warn/Fail verdict */
  verdict: 'pass' | 'warn' | 'fail';
  /** Number of signal families that triggered (score > 0.3) */
  triggeredFamilies: number;
}

export function analyzeAIText(text: string, pageType?: string): AITextAnalysis {
  const tokens = text.split(/\s+/).filter((w) => w.length > 0).length;

  // Gate: too short for statistical significance
  if (tokens < 150) {
    return {
      score: -1,
      aiFingerprint: 0,
      signals: {
        punctuation: {
          score: 0,
          emDashDensity: 0,
          semicolonDensity: 0,
          conjunctionStartDensity: 0,
        },
        phrases: { score: 0, matchedPhrases: [], phraseDensity: 0 },
        vocabulary: { score: 0, matchedWords: [], vocabDensity: 0 },
        structure: { score: 0, paragraphCV: 0, sentenceCV: 0, openingUniformity: 0 },
        statistical: { score: 0, hapaxRatio: 0, hasExclamations: false },
      },
      topTellPhrases: [],
      topTellWords: [],
      confidence: 'low',
      verdict: 'pass',
      triggeredFamilies: 0,
    };
  }

  const isAcademic = !!(pageType && ACADEMIC_PAGE_TYPES.has(pageType));
  const textLower = text.toLowerCase();

  // Split text into sentences and paragraphs
  const sentences = text.split(/(?<=[.!?])\s+/).filter((s) => s.trim().length > 5);
  const paragraphs = text.split(/\n\s*\n/).filter((p) => p.trim().length > 10);

  // Compute all 5 signal families
  const punctuation = computePunctuationSignal(text, tokens, sentences, isAcademic);
  const phrases = computePhraseSignal(textLower, tokens);
  const vocabulary = computeVocabularySignal(textLower, tokens, isAcademic);
  const structure = computeStructuralSignal(text, paragraphs, sentences);
  const statistical = computeStatisticalSignal(text, tokens);

  // Composite AI fingerprint (0-1)
  const aiFingerprint =
    punctuation.score * 0.15 +
    phrases.score * 0.3 +
    vocabulary.score * 0.2 +
    structure.score * 0.2 +
    statistical.score * 0.15;

  // Count triggered families (score > 0.3)
  const familyScores = [
    punctuation.score,
    phrases.score,
    vocabulary.score,
    structure.score,
    statistical.score,
  ];
  const triggeredFamilies = familyScores.filter((s) => s > 0.3).length;

  // Multi-signal agreement: score only drops below 5 when 3+ families triggered
  let adjustedFingerprint = aiFingerprint;
  if (triggeredFamilies < 3 && aiFingerprint > 0.45) {
    // Cap the fingerprint so score doesn't drop below ~5 without multi-signal agreement
    adjustedFingerprint = Math.min(aiFingerprint, 0.4);
  }

  // Convert to 0-10 (higher = more human-like)
  const score = interpolateScore(adjustedFingerprint, [
    [0, 10],
    [0.15, 9],
    [0.3, 7],
    [0.45, 5],
    [0.6, 3],
    [0.8, 1],
  ]);

  // Determine confidence
  let confidence: 'high' | 'medium' | 'low';
  if (tokens >= 500 && triggeredFamilies >= 3) {
    confidence = 'high';
  } else if (tokens >= 300 || triggeredFamilies >= 2) {
    confidence = 'medium';
  } else {
    confidence = 'low';
  }

  // Determine verdict
  let verdict: 'pass' | 'warn' | 'fail';
  if (score >= 7) {
    verdict = 'pass';
  } else if (score >= 4) {
    verdict = 'warn';
  } else {
    verdict = 'fail';
  }

  return {
    score: Math.max(1, Math.min(10, score)),
    aiFingerprint: adjustedFingerprint,
    signals: { punctuation, phrases, vocabulary, structure, statistical },
    topTellPhrases: phrases.matchedPhrases.slice(0, 10),
    topTellWords: vocabulary.matchedWords.slice(0, 10),
    confidence,
    verdict,
    triggeredFamilies,
  };
}
