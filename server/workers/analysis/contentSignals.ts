import * as cheerio from "cheerio";
import nlp from "compromise";
import { analyzeDensity } from "../../services/densityService";

/**
 * Compute all content pillar signals: density, factuality, freshness, uniqueness, structural.
 */
export interface ContentSignals {
  densitySignals: ReturnType<typeof analyzeDensity>;
  factualitySignals: { body_external_links: number; body_external_link_density: number };
  structuralSignals: {
    table_list_density: number;
    heading_hierarchy_violations: number;
    duplicate_heading_count: number;
    duplicate_headings: string[];
    heading_details: { level: number; text: string; issue?: string }[];
  };
  freshnessSignals: { temporal_word_density: number; temporal_references: number };
  uniquenessSignals: { ttr: number; uniqueTokens: number; totalTokens: number };
}

export function computeContentSignals(
  extractedText: string,
  pageHtml: string,
  url: string,
): ContentSignals {
  const safeExtractedText = extractedText || '';

  // 1. Density signals (entity ratio + fluff penalty)
  const densitySignals = analyzeDensity(safeExtractedText);

  // 2. Factuality signals: body external link density
  const factualitySignals = (() => {
    const $f = cheerio.load(pageHtml);
    $f('nav, header, footer, aside').remove();
    const contentArea = $f('main, article, [role="main"]');
    const searchIn = contentArea.length > 0 ? contentArea : $f('body');
    const baseDomain = (() => { try { return new URL(url).hostname; } catch { return ''; } })();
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

  // 3. Structural signals: table/list density + heading hierarchy violations
  const structuralSignals = (() => {
    const $s = cheerio.load(pageHtml);
    const structuredText = $s('table, ul, ol').text();
    const structuredWords = structuredText.split(/\s+/).filter((w: string) => w.length > 0).length;
    const totalTokens = densitySignals.totalTokens || 1;
    const tableListDensity = (structuredWords / totalTokens) * 100;

    const headings = $s('h1, h2, h3, h4, h5, h6').toArray();
    let violations = 0;
    let prevLevel = 0;
    const headingTexts: string[] = [];
    const headingDetails: { level: number; text: string; issue?: string }[] = [];
    for (const h of headings) {
      const level = parseInt(h.tagName.charAt(1));
      const hText = $s(h).text().trim();
      const issue = prevLevel > 0 && level > prevLevel + 1 ? 'hierarchy_skip' : undefined;
      if (prevLevel > 0 && level > prevLevel + 1) violations++;
      prevLevel = level;
      headingTexts.push(hText.toLowerCase());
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

  // 4. Freshness signals: temporal word density
  const freshnessSignals = (() => {
    if (!safeExtractedText || safeExtractedText.length === 0) {
      return { temporal_word_density: 0, temporal_references: 0 };
    }

    let contentText = safeExtractedText;
    const footerIdx = contentText.search(/(?:copyright|©|all rights reserved)\s*/i);
    if (footerIdx > 0 && footerIdx > contentText.length * 0.5) {
      contentText = contentText.substring(0, footerIdx);
    }

    contentText = contentText.replace(/https?:\/\/[^\s]+/gi, '');
    contentText = contentText.replace(/\bv?\d+\.\d+(\.\d+)*/gi, '');
    contentText = contentText.replace(/\b(HTTP|TLS|SSL|Node|Python|Ruby|Go|PHP|Java)\s*\/?\s*\d+(\.\d+)*/gi, '');

    let temporalRefs = 0;
    try {
      const doc = nlp(contentText) as any;
      temporalRefs += (doc.dates?.() || doc.match('#Date')).length;
    } catch {}

    const yearMatches = contentText.match(/\b(2024|2025|2026)\b/g);
    if (yearMatches) {
      const uniqueYears = new Set(yearMatches);
      temporalRefs += uniqueYears.size;
    }

    const recencyMatches = contentText.match(/\b(recently|updated|latest|new|current|today|this year|this month)\b/gi);
    if (recencyMatches) temporalRefs += recencyMatches.length;

    const totalTokens = densitySignals.totalTokens || 1;
    const density = (temporalRefs / totalTokens) * 1000;
    return { temporal_word_density: Math.round(density * 100) / 100, temporal_references: temporalRefs };
  })();

  // 5. Uniqueness signals: TTR (Type-Token Ratio)
  const uniquenessSignals = (() => {
    const tokens = safeExtractedText.split(/\s+/).filter((w: string) => w.length > 0).map((w: string) => w.toLowerCase());
    if (tokens.length === 0) return { ttr: 0, uniqueTokens: 0, totalTokens: 0 };
    const uniqueTokens = new Set(tokens).size;
    const ttr = uniqueTokens / Math.sqrt(tokens.length);
    const normalizedTtr = Math.min(1, ttr / 45);
    return { ttr: Math.round(normalizedTtr * 1000) / 1000, uniqueTokens, totalTokens: tokens.length };
  })();

  return { densitySignals, factualitySignals, structuralSignals, freshnessSignals, uniquenessSignals };
}
