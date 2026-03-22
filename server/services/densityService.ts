import nlp from 'compromise';

export interface DensityAnalysis {
  entityRatio: number;
  entityScore: number;
  fluffPercentage: number;
  fluffScore: number;
  totalTokens: number;
  entityCount: number;        // unique deduplicated entities
  topicCount: number;         // named entities from topics()
  nounChunkCount: number;     // filtered noun chunks
  numericCount: number;       // numbers, %, currencies, dates
  fluffWords: { word: string; count: number }[]; // top filler words found, sorted by count desc
  sentenceDensity?: {
    highPct: number;
    mediumPct: number;
    lowPct: number;
    avgDensity: number;
    sentences: {
      text: string;
      density: number;
      class: 'high' | 'medium' | 'low';
      entities: string[];
      fillerWords: string[];
      suggestion?: string;
      claimScore: number;
    }[];
  };
  claimDensity?: {
    avgScore: number;
    highClaimPct: number;
    score: number;
  };
}

const PRONOUNS = new Set([
  'i', 'me', 'my', 'mine', 'myself',
  'you', 'your', 'yours', 'yourself', 'yourselves',
  'he', 'him', 'his', 'himself',
  'she', 'her', 'hers', 'herself',
  'it', 'its', 'itself',
  'we', 'us', 'our', 'ours', 'ourselves',
  'they', 'them', 'their', 'theirs', 'themselves',
  'this', 'that', 'these', 'those',
  'which', 'who', 'whom', 'whose', 'what',
  'something', 'anything', 'everything', 'nothing',
  'someone', 'anyone', 'everyone', 'nobody',
  'one', 'ones', 'other', 'others', 'another',
]);

/** Generic/vague nouns that shouldn't count as entities — they carry no citable information */
const GENERIC_NOUNS = new Set([
  // Time / frequency
  'time', 'times', 'moment', 'day', 'days', 'week', 'weeks', 'month', 'months',
  'year', 'years', 'today', 'tomorrow', 'yesterday', 'sometimes', 'always', 'never',
  'often', 'usually', 'now', 'then', 'soon', 'later', 'recently', 'currently',
  // Vague references
  'thing', 'things', 'stuff', 'way', 'ways', 'kind', 'kinds', 'type', 'types',
  'sort', 'sorts', 'lot', 'lots', 'bit', 'bits', 'part', 'parts', 'piece', 'pieces',
  'point', 'points', 'case', 'cases', 'fact', 'facts', 'issue', 'issues',
  // Generic actions / states
  'example', 'examples', 'reason', 'reasons', 'result', 'results', 'effect', 'effects',
  'change', 'changes', 'problem', 'problems', 'question', 'questions',
  'answer', 'answers', 'idea', 'ideas', 'option', 'options', 'choice', 'choices',
  // Relational / structural
  'place', 'places', 'area', 'areas', 'side', 'sides', 'end', 'ends',
  'top', 'bottom', 'beginning', 'middle', 'rest', 'start',
  'number', 'numbers', 'amount', 'amounts', 'level', 'levels', 'rate', 'rates',
  // People (generic)
  'people', 'person', 'someone', 'everyone', 'anyone', 'nobody',
  'user', 'users', 'reader', 'readers', 'visitor', 'visitors',
  // Web / content (generic)
  'page', 'pages', 'site', 'sites', 'website', 'websites', 'content', 'post', 'posts',
  'article', 'articles', 'section', 'sections', 'link', 'links', 'list', 'lists',
  'image', 'images', 'text', 'texts', 'word', 'words', 'line', 'lines',
  'form', 'forms', 'button', 'buttons', 'feature', 'features',
  // Process / meta
  'step', 'steps', 'process', 'method', 'approach', 'way', 'manner',
  'need', 'needs', 'use', 'uses', 'help', 'work', 'order',
]);

/**
 * Smooth interpolation between data points for score mapping.
 * Points should be sorted by x ascending.
 */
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

/**
 * Analyze text density: entity-to-token ratio and fluff/bloat penalty.
 */
export function analyzeDensity(text: string): DensityAnalysis {
  const empty: DensityAnalysis = {
    entityRatio: 0,
    entityScore: 1,
    fluffPercentage: 0,
    fluffScore: 5,
    totalTokens: 0,
    entityCount: 0,
    topicCount: 0,
    nounChunkCount: 0,
    numericCount: 0,
    fluffWords: [],
  };

  if (!text || text.trim().length === 0) return empty;

  const tokens = text.split(/\s+/).filter(w => w.length > 0);
  const totalTokens = tokens.length;
  if (totalTokens === 0) return empty;

  const doc = nlp(text);

  // --- Sophisticated Entity Extraction ---

  // 1. Named entities (topics: people, places, orgs, brands)
  const topics: string[] = (doc as any).topics?.()?.out?.('array') || [];
  const topicCount = topics.length;

  // 2. Noun chunks — filter out pronouns and generic nouns
  const allNouns: string[] = doc.nouns().out('array') || [];
  const filteredNouns = allNouns.filter(noun => {
    const lower = noun.toLowerCase().trim();
    const words = lower.split(/\s+/);
    // Filter single-word pronouns and generic nouns; keep multi-word noun chunks if head noun is specific
    if (words.length === 1 && (PRONOUNS.has(lower) || GENERIC_NOUNS.has(lower))) return false;
    // For multi-word chunks, filter if the head noun (last word) is generic and no word is capitalized
    if (words.length > 1) {
      const headWord = words[words.length - 1];
      const hasProperNoun = noun.split(/\s+/).some(w => /^[A-Z]/.test(w));
      if (!hasProperNoun && GENERIC_NOUNS.has(headWord)) return false;
    }
    return true;
  });
  const nounChunkCount = filteredNouns.length;

  // 3. Numbers, dates, percentages, currencies
  const numbers: string[] = doc.numbers().out('array') || [];
  const dates: string[] = (doc as any).dates?.()?.out?.('array') || [];
  const percentages = text.match(/\d+(\.\d+)?%/g) || [];
  const currencies = text.match(/[$€£¥]\d[\d,.]+|\d[\d,.]+\s*(USD|EUR|GBP|dollars|euros)/gi) || [];

  const numericCount = numbers.length + dates.length + percentages.length + currencies.length;

  // 4. Deduplicate all into a single Set (lowercase normalized)
  const entitySet = new Set<string>();
  for (const t of topics) entitySet.add(t.toLowerCase().trim());
  for (const n of filteredNouns) entitySet.add(n.toLowerCase().trim());
  for (const num of numbers) entitySet.add(num.toLowerCase().trim());
  for (const d of dates) entitySet.add(d.toLowerCase().trim());
  for (const p of percentages) entitySet.add(p.toLowerCase().trim());
  for (const c of currencies) entitySet.add(c.toLowerCase().trim());

  const entityCount = entitySet.size;
  const entityRatio = (entityCount / totalTokens) * 100;

  // Score mapping: adjusted for proper entity extraction (lower ratios expected)
  const entityScore = interpolateScore(entityRatio, [
    [0, 1],
    [3, 3],
    [6, 5],
    [10, 7],
    [15, 9],
    [20, 10],
  ]);

  // --- Filler/Fluff Word Detection ---
  const FILLER_WORDS = [
    'very', 'really', 'just', 'actually', 'basically', 'literally', 'absolutely',
    'definitely', 'certainly', 'quite', 'rather', 'somewhat', 'extremely', 'incredibly',
    'simply', 'truly', 'totally', 'completely', 'utterly', 'highly', 'greatly',
    'deeply', 'strongly', 'clearly', 'obviously', 'essentially', 'virtually',
    'practically', 'perhaps', 'maybe', 'probably', 'possibly', 'apparently',
    'seemingly', 'arguably',
  ];
  const FILLER_PHRASES = [
    'in order to', 'as a matter of fact', 'it is important to note',
    'at the end of the day', 'the fact that', 'due to the fact that',
    'in terms of', 'when it comes to', 'it should be noted that',
    'needless to say', 'it goes without saying', 'for all intents and purposes',
  ];

  const fluffWords: { word: string; count: number }[] = [];
  const lowerText = text.toLowerCase();
  let fillerTokenCount = 0;

  // Count multi-word filler phrases first
  for (const phrase of FILLER_PHRASES) {
    const regex = new RegExp(`\\b${phrase.replace(/\s+/g, '\\s+')}\\b`, 'gi');
    const matches = lowerText.match(regex);
    if (matches && matches.length > 0) {
      fluffWords.push({ word: phrase, count: matches.length });
      fillerTokenCount += matches.length * phrase.split(/\s+/).length;
    }
  }

  // Count single filler words
  for (const word of FILLER_WORDS) {
    const regex = new RegExp(`\\b${word}\\b`, 'gi');
    const matches = lowerText.match(regex);
    if (matches && matches.length > 0) {
      fluffWords.push({ word, count: matches.length });
      fillerTokenCount += matches.length;
    }
  }
  fluffWords.sort((a, b) => b.count - a.count);
  const topFluffWords = fluffWords.slice(0, 15);

  // --- Filler Words (fluff based on filler words only) ---
  let fluffPercentage = (fillerTokenCount / totalTokens) * 100;

  const sentences = text.split(/[.!?\n]+/).filter(s => s.trim().length > 0);
  if (sentences.length > 0) {
    const avgSentenceLength = totalTokens / sentences.length;
    if (avgSentenceLength > 35) {
      fluffPercentage += 3;
    }
  }

  const fluffScore = interpolateScore(fluffPercentage, [
    [0, 10],
    [3, 9],
    [6, 8],
    [10, 7],
    [15, 5],
    [20, 3],
    [30, 1],
  ]);

  // --- Sentence-Level Information Density ---
  const sentenceTexts: string[] = doc.sentences().out('array') || [];
  const sentenceData: {
    text: string;
    density: number;
    class: 'high' | 'medium' | 'low';
    entities: string[];
    fillerWords: string[];
    suggestion?: string;
    claimScore: number;
  }[] = [];

  // --- Claim Density Regexes ---
  // Quantifiers: numbers with meaningful units, currencies, percentages, multipliers, fractions
  const RE_QUANTIFIER = /\d+(\.\d+)?\s*(%|percent|px|em|rem|kg|lb|lbs|mi|km|mph|kph|gb|tb|mb|hours?|days?|weeks?|months?|years?|users?|customers?|employees?|subscribers?|dollars?|usd|eur|gbp|billion|million|thousand|trillion)|\$\d[\d,.]*|€\d[\d,.]*|£\d[\d,.]*|\d+(\.\d+)?%|\d+(\.\d+)?x\b|\b(one|two|three|four|five|six|seven|eight|nine|ten)[\s-](third|quarter|half|fifth|sixth|seventh|eighth|ninth|tenth)s?\b|\b\d+\s*(billion|million|thousand|trillion)\b|(january|february|march|april|may|june|july|august|september|october|november|december)\s+\d{4}|\bQ[1-4]\s+\d{4}\b/i;

  // Attribution: phrases indicating sourced/cited information
  const RE_ATTRIBUTION = /\b(according to|reported by|as reported by|found that|showed that|revealed that|confirmed that|demonstrated that|estimated that|published in|published by|study by|a study from|research from|a report by|a report from|findings from|evidence from|data from|survey by|analysis by|cited by|noted by|as noted by|researchers at|scientists at|analysts at|based on|as per)\b/i;

  // Causation/comparison: words indicating measurable relationships or comparisons
  const RE_CAUSATION = /\b(increased by|decreased by|grew by|declined by|dropped by|rose by|fell by|surged|plummeted|versus|compared to|compared with|leads to|results in|resulted in|caused by|due to|faster than|slower than|higher than|lower than|outperformed|surpassed|exceeded|ranked|correlates with|accounts for|represents|constitutes|comprises)\b/i;

  // Imperative verbs: CTA/instructional language (not claims)
  const IMPERATIVE_VERBS = new Set([
    'click', 'visit', 'learn', 'try', 'get', 'sign', 'subscribe', 'download',
    'read', 'check', 'see', 'go', 'start', 'join', 'explore', 'discover',
    'find', 'buy', 'shop', 'order', 'call', 'contact', 'submit', 'enter',
    'select', 'choose', 'watch', 'listen', 'follow', 'share', 'create',
    'make', 'build', 'add', 'remove', 'open', 'enable', 'disable',
  ]);

  const RE_VERSION = /v?\d+\.\d+/;

  // Hedging: vague/uncertain language that weakens claims
  // Note: "may" excluded as standalone — too many false positives with month name "May"
  const RE_HEDGING = /\b(might|could|possibly|perhaps|maybe|seemingly|arguably|probably|likely|unlikely|roughly|approximately|generally|typically)\b|\b(some say|it seems|tend to|tends to|appears to|in some cases|to some extent|sort of|kind of|more or less|may not|may be|may have)\b/i;

  // Definitional patterns: "X is a Y", "X refers to", etc. — highly citable
  const RE_DEFINITION = /\b(is a|is an|is the|are the|refers to|is defined as|is known as|known as|stands for|means that|describes)\b/i;

  // Temporal anchoring: specific time references that make claims more citable
  const RE_TEMPORAL = /\b(in \d{4}|since \d{4}|as of \d{4}|as of (january|february|march|april|may|june|july|august|september|october|november|december)|last quarter|this quarter|last year|this year|year-over-year|quarter-over-quarter|month-over-month|YoY|QoQ|MoM)\b/i;

  for (const sent of sentenceTexts) {
    const sentDoc = nlp(sent);
    const sentWords = sent.split(/\s+/).filter(w => w.length > 0);
    const wordCount = sentWords.length;
    if (wordCount === 0) continue;

    const nouns: string[] = sentDoc.nouns().out('array') || [];
    const filteredSentNouns = nouns.filter(n => {
      const lower = n.toLowerCase().trim();
      const words = lower.split(/\s+/);
      if (words.length === 1 && (PRONOUNS.has(lower) || GENERIC_NOUNS.has(lower))) return false;
      if (words.length > 1) {
        const headWord = words[words.length - 1];
        const hasProperNoun = n.split(/\s+/).some(w => /^[A-Z]/.test(w));
        if (!hasProperNoun && GENERIC_NOUNS.has(headWord)) return false;
      }
      return true;
    });
    const sentTopics: string[] = (sentDoc as any).topics?.()?.out?.('array') || [];
    const sentNumbers: string[] = sentDoc.numbers().out('array') || [];

    const entityItems = new Set<string>();
    for (const n of filteredSentNouns) entityItems.add(n.toLowerCase().trim());
    for (const t of sentTopics) entityItems.add(t.toLowerCase().trim());
    for (const num of sentNumbers) entityItems.add(num.toLowerCase().trim());

    // Collect unique entity strings as they appear (for highlighting)
    const entityList = Array.from(entityItems);

    // Detect filler words in this sentence
    const sentLower = sent.toLowerCase();
    const sentFillers: string[] = [];
    for (const phrase of FILLER_PHRASES) {
      const regex = new RegExp(`\\b${phrase.replace(/\s+/g, '\\s+')}\\b`, 'gi');
      if (regex.test(sentLower)) sentFillers.push(phrase);
    }
    for (const word of FILLER_WORDS) {
      const regex = new RegExp(`\\b${word}\\b`, 'gi');
      if (regex.test(sentLower)) sentFillers.push(word);
    }

    // --- Claim Score Computation ---
    let claimScore = 0;

    // Named entity present (+0.15)
    if (entityItems.size > 0) claimScore += 0.15;

    // Quantifier/stat present (+0.20)
    if (RE_QUANTIFIER.test(sent)) claimScore += 0.20;

    // Attribution phrase (+0.15)
    if (RE_ATTRIBUTION.test(sent)) claimScore += 0.15;

    // Causation/comparison (+0.10)
    if (RE_CAUSATION.test(sent)) claimScore += 0.10;

    // Declarative form (+0.10): not a question and not imperative
    const trimmedSent = sent.trim();
    const isQuestion = trimmedSent.endsWith('?');
    const firstWord = (sentWords[0] || '').toLowerCase().replace(/[^a-z]/g, '');
    const isImperative = IMPERATIVE_VERBS.has(firstWord);
    if (!isQuestion && !isImperative) claimScore += 0.10;

    // Specificity markers (+0.15): proper nouns mid-sentence, version numbers, place names from topics
    // Only count capitalized words that aren't after sentence-ending punctuation or "I"
    const hasProperNounMidSentence = sentWords.slice(1).some((w, i) => {
      if (w === 'I' || w === 'I\'m' || w === 'I\'ve' || w === 'I\'ll' || w === 'I\'d') return false;
      // Skip words right after sentence-ending punctuation (likely new sentence in same chunk)
      const prevWord = sentWords[i]; // i is offset by 1 from slice
      if (prevWord && /[.!?:"]$/.test(prevWord)) return false;
      return /^[A-Z][a-z]/.test(w);
    });
    const hasVersionNumber = RE_VERSION.test(sent);
    const hasPlaceNames = sentTopics.length > 0;
    if (hasProperNounMidSentence || hasVersionNumber || hasPlaceNames) claimScore += 0.15;

    // Definitional pattern (+0.10): "X is a Y", "refers to", etc.
    if (RE_DEFINITION.test(sent)) claimScore += 0.10;

    // Temporal anchoring (+0.05): "in 2024", "since 2020", "year-over-year"
    if (RE_TEMPORAL.test(sent)) claimScore += 0.05;

    // Hedging penalty (-0.15)
    if (RE_HEDGING.test(sent)) claimScore -= 0.15;

    // Filler penalty (-0.10 if ≥2, -0.05 if 1)
    if (sentFillers.length >= 2) claimScore -= 0.10;
    else if (sentFillers.length === 1) claimScore -= 0.05;

    // Clamp to 0–1
    claimScore = Math.max(0, Math.min(1, claimScore));
    claimScore = Math.round(claimScore * 1000) / 1000;

    const density = entityItems.size / wordCount;
    const cls: 'high' | 'medium' | 'low' = density >= 0.25 ? 'high' : density >= 0.15 ? 'medium' : 'low';

    // Generate micro-suggestion for low/medium density sentences
    let suggestion: string | undefined;
    if (cls === 'low') {
      if (entityItems.size === 0 && sentFillers.length > 0) {
        suggestion = `Filler-heavy: remove ${sentFillers.slice(0, 3).map(w => `"${w}"`).join(', ')}`;
      } else if (entityItems.size === 0) {
        suggestion = 'No named entities found — add specific names, data, or facts';
      } else if (sentFillers.length > 0) {
        suggestion = `Low signal with fillers: remove ${sentFillers.slice(0, 3).map(w => `"${w}"`).join(', ')}`;
      } else {
        // Check if mostly pronouns
        const pronounCount = sentWords.filter(w => PRONOUNS.has(w.toLowerCase().replace(/[.,!?;:]/g, ''))).length;
        if (pronounCount >= wordCount * 0.3) {
          suggestion = 'Pronoun-heavy — replace with specific names or references';
        } else {
          suggestion = 'Low entity density — add specifics, data points, or named references';
        }
      }
    } else if (cls === 'medium' && sentFillers.length >= 2) {
      suggestion = `Could be stronger: remove ${sentFillers.slice(0, 2).map(w => `"${w}"`).join(', ')}`;
    }

    sentenceData.push({
      text: sent,
      density: Math.round(density * 1000) / 1000,
      class: cls,
      entities: entityList,
      fillerWords: sentFillers,
      suggestion,
      claimScore,
    });
  }

  const totalSentences = sentenceData.length;
  const highCount = sentenceData.filter(s => s.class === 'high').length;
  const mediumCount = sentenceData.filter(s => s.class === 'medium').length;
  const lowCount = sentenceData.filter(s => s.class === 'low').length;
  const avgDensity = totalSentences > 0 ? sentenceData.reduce((s, d) => s + d.density, 0) / totalSentences : 0;

  const sentenceDensity = totalSentences > 0 ? {
    highPct: Math.round((highCount / totalSentences) * 100 * 10) / 10,
    mediumPct: Math.round((mediumCount / totalSentences) * 100 * 10) / 10,
    lowPct: Math.round((lowCount / totalSentences) * 100 * 10) / 10,
    avgDensity: Math.round(avgDensity * 1000) / 1000,
    sentences: sentenceData,
  } : undefined;

  // --- Claim Density Aggregate ---
  let claimDensity: DensityAnalysis['claimDensity'];
  if (totalSentences > 0) {
    const avgClaimScore = sentenceData.reduce((s, d) => s + d.claimScore, 0) / totalSentences;
    const highClaimCount = sentenceData.filter(d => d.claimScore >= 0.6).length;
    const highClaimPct = Math.round((highClaimCount / totalSentences) * 100 * 10) / 10;
    const claimDensityScore = interpolateScore(avgClaimScore, [
      [0, 1], [0.15, 3], [0.30, 5], [0.45, 7], [0.60, 9], [0.75, 10],
    ]);
    claimDensity = {
      avgScore: Math.round(avgClaimScore * 1000) / 1000,
      highClaimPct,
      score: Math.round(Math.max(1, Math.min(10, claimDensityScore)) * 100) / 100,
    };
  }

  return {
    entityRatio: Math.round(entityRatio * 100) / 100,
    entityScore: Math.round(Math.max(1, Math.min(10, entityScore)) * 100) / 100,
    fluffPercentage: Math.round(fluffPercentage * 100) / 100,
    fluffScore: Math.round(Math.max(1, Math.min(10, fluffScore)) * 100) / 100,
    totalTokens,
    entityCount,
    topicCount,
    nounChunkCount,
    numericCount,
    fluffWords: topFluffWords,
    sentenceDensity,
    claimDensity,
  };
}
