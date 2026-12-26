import { MAX_NLP_TEXT, nlpChunksInTurns } from '../utils/nlpText';

export interface AnaphoraAnalysis {
  score: number; // 1-10
  problematicParagraphs: number;
  totalParagraphs: number;
  ratio: number; // problematic / total
  examples: { text: string; pronounCount: number; hasEntity: boolean }[]; // top 3 worst
}

/**
 * Smooth interpolation between data points for score mapping.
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

// Pronouns that cause ambiguity when AI chunks text
const AMBIGUOUS_PRONOUNS = /\b(it|he|she|they|this|these|that|those|its|his|her|their)\b/gi;

/**
 * Analyze anaphora resolution difficulty.
 * Identifies paragraphs where pronouns are used without nearby entity re-statement,
 * making AI chunking ambiguous.
 */
export async function analyzeAnaphora(text: string): Promise<AnaphoraAnalysis> {
  const empty: AnaphoraAnalysis = {
    score: 5,
    problematicParagraphs: 0,
    totalParagraphs: 0,
    ratio: 0,
    examples: [],
  };

  if (!text || text.trim().length === 0) return empty;

  // Bounded like every NLP pass (audit run-3 batch 2).
  text = text.slice(0, MAX_NLP_TEXT);

  // Extract the page's main named entities
  const entitySet = new Set<string>();
  for await (const doc of nlpChunksInTurns(text)) {
    const topics: string[] = (doc as any).topics?.()?.out?.('array') || [];
    for (const t of topics) {
      const lower = t.toLowerCase().trim();
      if (lower.length > 1) entitySet.add(lower);
    }
  }

  // Split into paragraphs
  const paragraphs = text.split(/\n\s*\n/).filter((p) => p.trim().length > 0);

  const qualifiedParagraphs: { text: string; pronounCount: number; hasEntity: boolean }[] = [];
  let problematicCount = 0;

  for (const para of paragraphs) {
    const words = para.split(/\s+/).filter((w) => w.length > 0);
    if (words.length < 20) continue; // Skip very short paragraphs

    // Count ambiguous pronouns
    const matches = para.match(AMBIGUOUS_PRONOUNS) || [];
    const pronounCount = matches.length;

    // Check if any named entity appears in this paragraph
    const lowerPara = para.toLowerCase();
    let hasEntity = false;
    const entityArray = Array.from(entitySet);
    for (let j = 0; j < entityArray.length; j++) {
      if (lowerPara.includes(entityArray[j])) {
        hasEntity = true;
        break;
      }
    }

    qualifiedParagraphs.push({ text: para, pronounCount, hasEntity });

    // Problematic: high pronoun count AND no entity re-statement
    if (pronounCount > 3 && !hasEntity) {
      problematicCount++;
    }
  }

  const totalParagraphs = qualifiedParagraphs.length;
  if (totalParagraphs === 0) return empty;

  // Find top 3 worst examples (highest pronoun count without entities)
  const examples = qualifiedParagraphs
    .filter((p) => p.pronounCount > 3 && !p.hasEntity)
    .sort((a, b) => b.pronounCount - a.pronounCount)
    .slice(0, 3)
    .map((p) => ({
      text: p.text.substring(0, 200) + (p.text.length > 200 ? '…' : ''),
      pronounCount: p.pronounCount,
      hasEntity: p.hasEntity,
    }));

  const ratio = problematicCount / totalParagraphs;

  // Score based on % of non-problematic paragraphs (higher = better)
  const goodPct = ((totalParagraphs - problematicCount) / totalParagraphs) * 100;
  const score = interpolateScore(goodPct, [
    [0, 1],
    [40, 3],
    [60, 5],
    [75, 7],
    [90, 9],
    [100, 10],
  ]);

  return {
    score: Math.round(Math.max(1, Math.min(10, score)) * 100) / 100,
    problematicParagraphs: problematicCount,
    totalParagraphs,
    ratio: Math.round(ratio * 1000) / 1000,
    examples,
  };
}
