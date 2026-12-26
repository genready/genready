import { loadHtml } from '../../utils/htmlDepth';
import { giveTurn } from '../../utils/eventLoopTurns';
import { capWhitespaceRuns, countWords, TextBudget } from '../../utils/boundedText';
import { MAX_NLP_TEXT, nlpChunksInTurns } from '../../utils/nlpText';
import { analyzeDensity, type DensityAnalysis } from '../../services/densityService';
import { analyzeAnaphora, type AnaphoraAnalysis } from '../../services/anaphoraService';
import { analyzeAIText, type AITextAnalysis } from '../../services/aiTextService';
import {
  analyzeInvisibleChars,
  type InvisibleCharAnalysis,
} from '../../services/invisibleCharService';
import { analyzeDuplicateSentences, analyzeUniqueness } from '../../services/textRepetitionService';
import type { DuplicateSignals, UniquenessSignals } from '@shared/contentRepetition';

/**
 * Compute all content pillar signals: density, factuality, freshness, uniqueness, structural.
 */
export interface ContentSignals {
  densitySignals: DensityAnalysis;
  factualitySignals: { body_external_links: number; body_external_link_density: number };
  structuralSignals: {
    table_list_density: number;
    heading_hierarchy_violations: number;
    duplicate_heading_count: number;
    duplicate_headings: string[];
    heading_details: { level: number; text: string; issue?: string }[];
  };
  freshnessSignals: { temporal_word_density: number; temporal_references: number };
  uniquenessSignals: UniquenessSignals;
  duplicateSignals: DuplicateSignals;
  frontLoadedDensity: {
    score: number;
    sections: { heading: string; q1Density: number; restDensity: number; frontLoaded: boolean }[];
    totalSections: number;
    frontLoadedSections: number;
  };
  anaphoraResolution: AnaphoraAnalysis;
  aiTextSignals: AITextAnalysis;
  invisibleCharSignals: InvisibleCharAnalysis;
}

/**
 * Bounds on the text read from the page itself, where one element can hold
 * the text of many others. A heading is a line, and a section a chapter: past
 * these lengths only the start of it counts.
 */
const MAX_HEADING_TEXT = 50_000;
const MAX_ALL_HEADINGS_TEXT = 5_000_000;
const MAX_SECTION_TEXT = 1_000_000;
const MAX_ALL_SECTIONS_TEXT = 10_000_000;

export async function computeContentSignals(
  extractedText: string,
  pageHtml: string,
  url: string,
  readabilityMarkdown?: string,
  pageType?: string,
): Promise<ContentSignals> {
  const safeExtractedText = capWhitespaceRuns(extractedText || '');

  // 1. Density signals (entity ratio + fluff penalty)
  const hasMarkdown = !!readabilityMarkdown && readabilityMarkdown.trim().length > 0;
  const densitySignals = await analyzeDensity(
    hasMarkdown ? readabilityMarkdown! : safeExtractedText,
  );

  await giveTurn();

  // 2. Factuality signals: body external link density
  const factualitySignals = (() => {
    const $f = loadHtml(pageHtml);
    $f('nav, header, footer, aside').remove();
    const contentArea = $f('main, article, [role="main"]');
    const searchIn = contentArea.length > 0 ? contentArea : $f('body');
    const baseDomain = (() => {
      try {
        return new URL(url).hostname;
      } catch {
        return '';
      }
    })();
    let bodyExternalLinks = 0;
    searchIn.find('a[href]').each((_: number, el: any) => {
      const href = $f(el).attr('href');
      if (!href || href.startsWith('/') || href.startsWith('#')) return;
      try {
        if (new URL(href).hostname !== baseDomain) bodyExternalLinks++;
      } catch {}
    });
    const totalTokens = densitySignals.totalTokens || 1;
    const density = (bodyExternalLinks / totalTokens) * 1000;
    return { body_external_links: bodyExternalLinks, body_external_link_density: density };
  })();

  await giveTurn();

  // 3. Structural signals: table/list density + heading hierarchy violations
  const structuralSignals = (() => {
    const $s = loadHtml(pageHtml);
    const structuredWords = countWords($s('table, ul, ol').toArray());
    const totalTokens = densitySignals.totalTokens || 1;
    const tableListDensity = (structuredWords / totalTokens) * 100;

    const headings = $s('h1, h2, h3, h4, h5, h6').toArray();
    const headingBudget = new TextBudget(MAX_ALL_HEADINGS_TEXT);
    let violations = 0;
    let prevLevel = 0;
    const headingTexts: string[] = [];
    const headingDetails: { level: number; text: string; issue?: string }[] = [];
    for (const h of headings) {
      const level = parseInt(h.tagName.charAt(1));
      const start = headingBudget.read(h, MAX_HEADING_TEXT);
      const hText = start.trim();
      const issue = prevLevel > 0 && level > prevLevel + 1 ? 'hierarchy_skip' : undefined;
      if (prevLevel > 0 && level > prevLevel + 1) violations++;
      prevLevel = level;
      // Two headings with the same start are not the same heading.
      if (start.length < MAX_HEADING_TEXT) headingTexts.push(hText.toLowerCase());
      headingDetails.push({ level, text: hText.substring(0, 80), issue });
    }
    const textCount = new Map<string, number>();
    for (const t of headingTexts) {
      if (t) textCount.set(t, (textCount.get(t) || 0) + 1);
    }
    let dupeCount = 0;
    const duplicateHeadings: string[] = [];
    textCount.forEach((count, text) => {
      if (count > 1) {
        dupeCount += count - 1;
        duplicateHeadings.push(text);
      }
    });
    const dupeSet = new Set(duplicateHeadings);
    for (const hd of headingDetails) {
      if (dupeSet.has(hd.text.toLowerCase()) && !hd.issue) {
        hd.issue = 'duplicate';
      }
    }

    return {
      table_list_density: Math.round(Math.min(tableListDensity, 100) * 100) / 100,
      heading_hierarchy_violations: violations,
      duplicate_heading_count: dupeCount,
      duplicate_headings: duplicateHeadings.slice(0, 10),
      heading_details: headingDetails.slice(0, 30),
    };
  })();

  await giveTurn();

  // 4. Freshness signals: temporal word density
  const freshnessSignals = await (async () => {
    if (!safeExtractedText || safeExtractedText.length === 0) {
      return { temporal_word_density: 0, temporal_references: 0 };
    }

    // The same text the density pass counts its tokens on.
    let contentText = safeExtractedText.slice(0, MAX_NLP_TEXT);
    const footerIdx = contentText.search(/(?:copyright|©|all rights reserved)\s*/i);
    if (footerIdx > 0 && footerIdx > contentText.length * 0.5) {
      contentText = contentText.substring(0, footerIdx);
    }

    contentText = contentText.replace(/https?:\/\/[^\s]+/gi, '');
    contentText = contentText.replace(/\bv?\d+\.\d+(\.\d+)*/gi, '');
    contentText = contentText.replace(
      /\b(HTTP|TLS|SSL|Node|Python|Ruby|Go|PHP|Java)\s*\/?\s*\d+(\.\d+)*/gi,
      '',
    );

    let temporalRefs = 0;
    try {
      for await (const doc of nlpChunksInTurns(contentText) as AsyncGenerator<any>) {
        temporalRefs += (doc.dates?.() || doc.match('#Date')).length;
      }
    } catch {}

    const yearMatches = contentText.match(/\b(2024|2025|2026)\b/g);
    if (yearMatches) {
      const uniqueYears = new Set(yearMatches);
      temporalRefs += uniqueYears.size;
    }

    const recencyMatches = contentText.match(
      /\b(recently|updated|latest|new|current|today|this year|this month)\b/gi,
    );
    if (recencyMatches) temporalRefs += recencyMatches.length;

    const totalTokens = densitySignals.totalTokens || 1;
    const density = (temporalRefs / totalTokens) * 1000;
    return {
      temporal_word_density: Math.round(density * 100) / 100,
      temporal_references: temporalRefs,
    };
  })();

  await giveTurn();

  // 5. Uniqueness signals: vocabulary diversity (MATTR) + duplicate sentences
  const uniquenessSignals = analyzeUniqueness(safeExtractedText);
  const duplicateSignals = analyzeDuplicateSentences(safeExtractedText);

  await giveTurn();

  // 6. Front-loaded density (inverted pyramid): Q1 vs rest per section
  const frontLoadedDensity = await (async () => {
    const $fl = loadHtml(pageHtml);
    $fl('nav, header, footer, aside, script, style').remove();

    // Find content sections under H2/H3 headings
    const headingEls = $fl('h2, h3').toArray();
    const sections: {
      heading: string;
      q1Density: number;
      restDensity: number;
      frontLoaded: boolean;
    }[] = [];

    async function measureDensity(text: string): Promise<number> {
      const words = text.split(/\s+/).filter((w) => w.length > 0);
      if (words.length === 0) return 0;
      const entitySet = new Set<string>();
      for await (const doc of nlpChunksInTurns(text)) {
        for (const n of doc.nouns().out('array') || []) entitySet.add(n.toLowerCase().trim());
        for (const t of (doc as any).topics?.()?.out?.('array') || [])
          entitySet.add(t.toLowerCase().trim());
        for (const num of doc.numbers().out('array') || []) entitySet.add(num.toLowerCase().trim());
      }
      return entitySet.size / words.length;
    }

    // All sections together read no more text than one NLP pass (audit run-3 batch 2).
    let nlpBudget = MAX_NLP_TEXT;
    const headingBudget = new TextBudget(MAX_ALL_HEADINGS_TEXT);
    const sectionBudget = new TextBudget(MAX_ALL_SECTIONS_TEXT);

    for (let i = 0; i < headingEls.length; i++) {
      if (sectionBudget.isSpent) break;
      await giveTurn();
      const headingText = headingBudget.read(headingEls[i], MAX_HEADING_TEXT).trim();
      if (!headingText) continue;

      // Collect text between this heading and the next heading
      let sectionText = '';
      let el = $fl(headingEls[i]).next();
      while (el.length > 0) {
        const tagName = (el.prop('tagName') || '').toLowerCase();
        if (['h1', 'h2', 'h3', 'h4', 'h5', 'h6'].includes(tagName)) break;
        sectionText += ' ' + sectionBudget.read(el[0], MAX_SECTION_TEXT - sectionText.length);
        el = el.next();
      }

      const words = sectionText.split(/\s+/).filter((w) => w.length > 0);
      if (words.length < 20) continue; // Skip very short sections
      if (nlpBudget <= 0) break;
      nlpBudget -= sectionText.length;

      // Split into 4 quarters
      const quarterSize = Math.ceil(words.length / 4);
      const q1Text = words.slice(0, quarterSize).join(' ');
      const restText = words.slice(quarterSize).join(' ');

      const q1Density = await measureDensity(q1Text);
      const restDensity = await measureDensity(restText);

      const frontLoaded = q1Density >= restDensity;
      sections.push({
        heading: headingText.substring(0, 80),
        q1Density: Math.round(q1Density * 1000) / 1000,
        restDensity: Math.round(restDensity * 1000) / 1000,
        frontLoaded,
      });
    }

    const totalSections = sections.length;
    const frontLoadedSections = sections.filter((s) => s.frontLoaded).length;

    let score = 5; // default when no sections
    if (totalSections > 0) {
      const pct = (frontLoadedSections / totalSections) * 100;
      const interpolated = (() => {
        const points: [number, number][] = [
          [0, 1],
          [20, 3],
          [40, 5],
          [60, 7],
          [80, 9],
          [100, 10],
        ];
        if (pct <= points[0][0]) return points[0][1];
        if (pct >= points[points.length - 1][0]) return points[points.length - 1][1];
        for (let i = 0; i < points.length - 1; i++) {
          const [x0, y0] = points[i];
          const [x1, y1] = points[i + 1];
          if (pct >= x0 && pct <= x1) {
            const t = (pct - x0) / (x1 - x0);
            return y0 + t * (y1 - y0);
          }
        }
        return points[points.length - 1][1];
      })();
      score = Math.round(Math.max(1, Math.min(10, interpolated)) * 100) / 100;
    }

    return { score, sections, totalSections, frontLoadedSections };
  })();

  await giveTurn();

  // 7. Anaphora resolution analysis
  const anaphoraResolution = analyzeAnaphora(safeExtractedText);

  await giveTurn();

  // 8. AI text detection
  const aiTextSignals = analyzeAIText(safeExtractedText, pageType);

  await giveTurn();

  // 9. Invisible character scan. Reads the raw markup, not the extracted text:
  // cleanTextContent collapses \s, which swallows U+202F and U+FEFF.
  const invisibleCharSignals = analyzeInvisibleChars(pageHtml);

  return {
    densitySignals,
    factualitySignals,
    structuralSignals,
    freshnessSignals,
    uniquenessSignals,
    duplicateSignals,
    frontLoadedDensity,
    anaphoraResolution,
    aiTextSignals,
    invisibleCharSignals,
  };
}
