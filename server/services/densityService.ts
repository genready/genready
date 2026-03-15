import nlp from 'compromise';
import { removeStopwords } from 'stopword';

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

  // 2. Noun chunks — filter out pronouns
  const allNouns: string[] = doc.nouns().out('array') || [];
  const filteredNouns = allNouns.filter(noun => {
    const lower = noun.toLowerCase().trim();
    // Filter single-word pronouns; keep multi-word noun chunks
    if (lower.split(/\s+/).length === 1 && PRONOUNS.has(lower)) return false;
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

  // --- Fluff/Bloat Penalty ---
  const adjectives = doc.adjectives().length;
  const adverbs = doc.adverbs().length;

  const lowerTokens = tokens.map(t => t.toLowerCase().replace(/[^a-z']/g, '')).filter(t => t.length > 0);
  const afterRemoval = removeStopwords(lowerTokens);
  const stopwordCount = lowerTokens.length - afterRemoval.length;

  let fluffPercentage = ((stopwordCount + adjectives + adverbs) / totalTokens) * 100;

  const sentences = text.split(/[.!?\n]+/).filter(s => s.trim().length > 0);
  if (sentences.length > 0) {
    const avgSentenceLength = totalTokens / sentences.length;
    if (avgSentenceLength > 35) {
      fluffPercentage += 5;
    }
  }

  const fluffScore = interpolateScore(fluffPercentage, [
    [0, 10],
    [15, 10],
    [20, 9],
    [30, 8],
    [40, 7],
    [50, 5],
    [60, 3],
    [70, 1],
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
  const fluffWords: { word: string; count: number }[] = [];
  const lowerText = text.toLowerCase();
  for (const word of FILLER_WORDS) {
    const regex = new RegExp(`\\b${word}\\b`, 'gi');
    const matches = lowerText.match(regex);
    if (matches && matches.length > 0) {
      fluffWords.push({ word, count: matches.length });
    }
  }
  fluffWords.sort((a, b) => b.count - a.count);
  const topFluffWords = fluffWords.slice(0, 15);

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
  };
}
