import type { CheerioAPI } from 'cheerio';
import { TextBudget, textUpTo } from '../../utils/boundedText';
import { giveTurn } from '../../utils/eventLoopTurns';
import { loadHtml } from '../../utils/htmlDepth';
import { workerLogger } from '../../utils/logger';
import { capNumberRuns } from '../../utils/pageText';

// Bounds on one page (audit run-3): element text and the page total, the
// statistics kept (each new one is checked against the earlier ones), and the
// table rows read.
const MAX_ELEMENT_TEXT = 5_000;
const MAX_TOTAL_TEXT = 500_000;
const MAX_STATS = 500;
const MAX_TABLE_ROWS = 5_000;
const MAX_HEADER_TEXT = 50_000;
const MAX_CELL_TEXT = 50_000;
/** An outer table holds the text of the inner ones: 5 MB of tables, read twice, stay below. */
const MAX_ALL_TABLES_TEXT = 20_000_000;

// Helper function to normalize statistic keys for deduplication
function normalizeQualifier(qualifier: string): string {
  return qualifier
    .toLowerCase()
    .replace(/\s+/g, '_')
    .replace(/[^a-z0-9_]/g, '')
    .trim();
}

function getStatKey(type: string, value: string, qualifier: string = ''): string {
  const normalizedValue = value
    .toLowerCase()
    .replace(/[\t\n\r]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/[,]/g, '')
    .trim();

  return `${type}:${normalizedValue}:${normalizeQualifier(qualifier)}`;
}

// Helper function to clean context text
function cleanContext(text: string): string {
  return text
    .replace(/[\t]+/g, ' ')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// ── Category definitions ─────────────────────────────────────────────────

interface PatternCategory {
  type: string;
  patterns: RegExp[];
  /** Optional pre-filter: return false to skip this match */
  filter?: (match: RegExpExecArray, context: string) => boolean;
  /** Optional: extract a custom key qualifier from the match */
  qualifier?: (match: RegExpExecArray) => string;
}

const STAT_CATEGORIES: PatternCategory[] = [
  // 1. Percentage patterns
  {
    type: 'percentage',
    patterns: [/(\d+(?:\.\d+)?)\s*%/g, /(\d+(?:\.\d+)?)\s*percent/gi],
    filter: (_match, context) => {
      const trivialPercentage =
        /100\s*%\s*(guarantee|satisfaction|free|refund|money[- ]?back|secure|safe|natural|organic|pure|authentic|cotton|juice)/i;
      return !trivialPercentage.test(context);
    },
  },
  // 2. Growth/Change patterns
  {
    type: 'change',
    patterns: [
      /(increased?|decreased?|grew|fell|rose|dropped|surged|plummeted)\s+(?:by\s+)?(\d+(?:\.\d+)?)\s*(%|percent|times|fold|x)/gi,
      /(\d+(?:\.\d+)?)\s*(%|percent|times|fold|x)\s+(increase|decrease|growth|decline|rise|drop)/gi,
      /(up|down)\s+(\d+(?:\.\d+)?)\s*(%|percent|points)/gi,
    ],
  },
  // 3. Monetary values
  {
    type: 'monetary',
    patterns: [
      /\$\s*(\d{1,3}(?:,\d{3})*(?:\.\d+)?)\s*(million|billion|trillion|thousand|k|m|b)?(?:\s+(per\s+\w+(?:\s+per\s+\w+)?|\/\w+|monthly|annually|yearly|weekly|daily))?/gi,
      /(\d{1,3}(?:,\d{3})*(?:\.\d+)?)\s*(USD|EUR|GBP|dollars?|euros?|pounds?)(?:\s+(per\s+\w+(?:\s+per\s+\w+)?|\/\w+|monthly|annually|yearly|weekly|daily))?/gi,
      /€\s*(\d{1,3}(?:,\d{3})*(?:\.\d+)?)(?:\s+(per\s+\w+(?:\s+per\s+\w+)?|\/\w+|monthly|annually|yearly|weekly|daily))?/gi,
      /£\s*(\d{1,3}(?:,\d{3})*(?:\.\d+)?)(?:\s+(per\s+\w+(?:\s+per\s+\w+)?|\/\w+|monthly|annually|yearly|weekly|daily))?/gi,
    ],
    qualifier: (match) => {
      const fullStat = match[0].trim();
      return fullStat
        .replace(/[\$€£]?\s*\d[\d,.]*\s*(million|billion|trillion|thousand|k|m|b)?/i, '')
        .trim();
    },
  },
  // 4. Rankings and positions
  {
    type: 'ranking',
    patterns: [
      /(#|number|no\.?)\s*(\d+)\s+(?:in|among|of|worldwide|globally|nationally)/gi,
      /(top|first|second|third)\s+(\d+|three|five|ten|twenty)/gi,
      /ranked?\s+(\d+(?:st|nd|rd|th))/gi,
      /(\d+(?:st|nd|rd|th))\s+(?:place|position|rank)/gi,
    ],
  },
  // 5. Ratios and fractions
  {
    type: 'ratio',
    patterns: [
      /(\d+)\s*(?:out of|of)\s*(\d+)/gi,
      /(\d+):(\d+)\s*ratio/gi,
      /(one|two|three|four|five|six|seven|eight|nine|ten|half|quarter|third)\s+(?:of|in)\s+(?:every\s+)?(\d+|every|all)/gi,
    ],
    filter: (match, _context) => {
      // Check text before match for pagination prefixes (match carries sourceText + index)
      const text = (match as any)._sourceText as string | undefined;
      const idx = match.index ?? 0;
      if (text) {
        const beforeRatio = text.slice(Math.max(0, idx - 20), idx).toLowerCase();
        const paginationPrefix = /(page|step|part|item|slide|chapter|section|episode|result)\s*$/i;
        if (paginationPrefix.test(beforeRatio)) return false;
      }
      return true;
    },
  },
  // 6. Large numbers with context
  {
    type: 'count',
    patterns: [
      /(\d{1,3}(?:,\d{3})+|\d{2,})\s+(users?|customers?|employees?|people|visitors?|downloads?|views?|clicks?|sales?|units?|items?|products?)/gi,
      /(millions?|billions?|thousands?)\s+of\s+(\w+)/gi,
      /(\d+(?:\.\d+)?)\s*(million|billion|thousand|k|m|b)\s+(\w+)/gi,
    ],
  },
  // 7. Statistical terms
  {
    type: 'statistical_measure',
    patterns: [
      /(average|mean|median|mode)\s+(?:of\s+)?(\$?\d+(?:\.\d+)?)/gi,
      /(\d+(?:\.\d+)?)\s+(average|mean|median)/gi,
    ],
  },
  // 8. Time-based statistics
  {
    type: 'temporal',
    patterns: [
      /(\d+)\s+(years?|months?|weeks?|days?|hours?|minutes?|seconds?)\s+(ago|later|since|before|after)/gi,
      /(since|from|between)\s+(\d{4}|\d{1,2}\/\d{1,2}\/\d{2,4})/gi,
      /(\d+)\s*-\s*year\s+(high|low|record|period|span)/gi,
    ],
    filter: (_match, context) => {
      return /(\d+%|\$\d|\d+\s*(million|billion|thousand|users?|customers?|increase|decrease|growth|revenue|sales|profit))/i.test(
        context,
      );
    },
  },
  // 9. Scores and ratings
  {
    type: 'score',
    patterns: [
      /(\d+(?:\.\d+)?)\s*\/\s*(\d+)\s*(stars?|points?|score)/gi,
      /(\d+(?:\.\d+)?)\s+(stars?|points?|score)/gi,
      /rated?\s+(\d+(?:\.\d+)?)\s*(?:out of\s*)?(?:\d+)?/gi,
      /score(?:d|s)?\s+(\d+(?:\.\d+)?)/gi,
    ],
  },
  // 10. Speed and rate metrics
  {
    type: 'speed',
    patterns: [
      /(\d+(?:\.\d+)?)\s*(mph|kmh|km\/h|m\/s|fps|Mbps|Gbps|KB\/s|MB\/s|GB\/s)/gi,
      /(\d+(?:\.\d+)?)\s*(miles?|kilometers?|km)\s*per\s*(hour|minute|second)/gi,
      /(\d+(?:\.\d+)?)\s*(requests?|queries?|transactions?)\s*per\s*(second|minute|hour)/gi,
    ],
  },
  // 11. Comparisons and multipliers
  {
    type: 'comparison',
    patterns: [
      /(\d+(?:\.\d+)?)\s*x\s+(faster|slower|better|worse|more|less|higher|lower)/gi,
      /(\d+(?:\.\d+)?)\s*times\s+(faster|slower|better|worse|more|less|higher|lower)/gi,
      /(\d+(?:\.\d+)?)\s*-?fold\s*(increase|decrease|improvement|reduction)?/gi,
    ],
  },
  // 12. Distance and size metrics
  {
    type: 'distance',
    patterns: [
      /(\d+(?:\.\d+)?)\s*(miles?|kilometers?|km|meters?\b|feet|ft\b|inches|yards?|yd\b)/gi,
      /(\d+(?:\.\d+)?)\s*(GB|MB|KB|TB|gigabytes?|megabytes?|kilobytes?|terabytes?)/gi,
      /(\d+(?:\.\d+)?)\s*(square|sq\.?)\s*(feet|meters?|miles?|kilometers?)/gi,
    ],
  },
  // 13. Frequency patterns
  {
    type: 'frequency',
    patterns: [
      /(once|twice|thrice|\d+\s*times?)\s*(per|a|every)\s*(day|week|month|year|hour|minute)/gi,
      /\d+[\s,]*(?:times?\s+)?(daily|weekly|monthly|yearly|hourly|annually|quarterly)/gi,
      /(daily|weekly|monthly|yearly|hourly|annually|quarterly)\s+\d/gi,
      /every\s+(\d+)\s*(days?|weeks?|months?|years?|hours?|minutes?)/gi,
    ],
  },
];

// ── Generic extraction engine ────────────────────────────────────────────

function extractByPatterns(
  text: string,
  statisticsMap: Map<string, { statistic: string; context: string; type: string }>,
  usedRanges: Array<{ start: number; end: number }>,
  category: PatternCategory,
): void {
  const isOverlapping = (start: number, end: number): boolean =>
    usedRanges.some((r) => (start >= r.start && start < r.end) || (end > r.start && end <= r.end));

  for (const pattern of category.patterns) {
    let match;
    while ((match = pattern.exec(text)) !== null) {
      if (statisticsMap.size >= MAX_STATS) {
        pattern.lastIndex = 0;
        return;
      }
      const mStart = match.index!;
      const mEnd = mStart + match[0].length;
      if (isOverlapping(mStart, mEnd)) continue;

      const startIdx = Math.max(0, mStart - 100);
      const endIdx = Math.min(text.length, mEnd + 100);
      const context = cleanContext(text.slice(startIdx, endIdx));

      if (context.length <= 20) continue;

      // Attach source text for filters that need surrounding text
      (match as any)._sourceText = text;

      if (category.filter && !category.filter(match, context)) continue;

      const stat = match[0].trim();
      const qualifier = category.qualifier ? category.qualifier(match) : '';

      // For monetary, use numeric portion as key value
      let keyValue = stat;
      if (category.type === 'monetary') {
        const numericMatch = stat.match(/[\$€£]?\s*\d[\d,.]*/);
        keyValue = numericMatch ? numericMatch[0] : stat;
      }

      const key = getStatKey(category.type, keyValue, qualifier);

      if (!statisticsMap.has(key)) {
        statisticsMap.set(key, { statistic: stat, context, type: category.type });
        usedRanges.push({ start: mStart, end: mEnd });
      }
    }
  }
}

// ── Main export ──────────────────────────────────────────────────────────

/**
 * Extract statistics and data from cleaned HTML deterministically.
 * Accepts either an HTML string or a pre-parsed CheerioAPI instance.
 */
export async function extractStatisticsFromHTML(
  input: string | CheerioAPI,
): Promise<Array<{ statistic: string; context: string; type: string }>> {
  if (!input) return [];

  const statisticsMap = new Map<string, { statistic: string; context: string; type: string }>();

  try {
    const $: CheerioAPI = typeof input === 'string' ? loadHtml(input) : input;

    // Get only leaf-level block elements to avoid duplicates from nested elements
    const leafElements = $('p, li, td, th, caption, figcaption, h1, h2, h3, h4, h5, h6, dt, dd')
      .toArray()
      .filter((elem) => {
        const tagName = elem.tagName.toLowerCase();
        if (tagName === 'div' || tagName === 'span') {
          return (
            $(elem).find('p, li, td, th, caption, figcaption, dt, dd, h1, h2, h3, h4, h5, h6')
              .length === 0
          );
        }
        return true;
      });

    let textBudget = MAX_TOTAL_TEXT;
    for (const elem of leafElements) {
      if (textBudget <= 0 || statisticsMap.size >= MAX_STATS) break;
      await giveTurn();
      // Whitespace runs collapse too: each digit start rescanned a long \s* run.
      const text = capNumberRuns(textUpTo(elem, MAX_ELEMENT_TEXT)).replace(/\s{2,}/g, ' ');
      textBudget -= text.length;
      if (!text || text.length < 10) continue;

      const usedRanges: Array<{ start: number; end: number }> = [];

      for (const category of STAT_CATEGORIES) {
        extractByPatterns(text, statisticsMap, usedRanges, category);
      }
    }

    // Extract from tables if present
    let rowBudget = MAX_TABLE_ROWS;
    // Tables with the same headers share a number: it stands for the header
    // text in the key of each cell, which is long on a table with many headers.
    const headerIds = new Map<string, string>();
    const tableBudget = new TextBudget(MAX_ALL_TABLES_TEXT);
    for (const table of $('table').toArray()) {
      if (rowBudget <= 0 || tableBudget.isSpent || statisticsMap.size >= MAX_STATS) break;
      await giveTurn();
      const rows = $(table).find('tr').toArray().slice(0, rowBudget);
      rowBudget -= rows.length;
      let headers = '';
      for (const [i, th] of $(table).find('th').toArray().entries()) {
        if (headers.length >= MAX_HEADER_TEXT) break;
        headers += (i > 0 ? ', ' : '') + cleanContext(tableBudget.read(th, MAX_CELL_TEXT));
      }
      headers = headers.slice(0, MAX_HEADER_TEXT);
      const headerKey = normalizeQualifier(headers);
      const headerId = headerIds.get(headerKey) ?? String(headerIds.size);
      headerIds.set(headerKey, headerId);

      for (const row of rows) {
        await giveTurn();
        // children(), not find(): find() on a row with many cells is quadratic
        // in cheerio (40,000 cells took 4.5 s). Cells are direct children of a row.
        const cells = $(row).children('td, th').toArray();
        let rowText: string | null = null; // read once per row, not once per cell
        for (const cell of cells) {
          if (statisticsMap.size >= MAX_STATS) break;
          const cellText = cleanContext(tableBudget.read(cell, MAX_CELL_TEXT));
          const isJustYear = /^\d{4}$/.test(cellText.trim());
          const isJustSmallNumber = /^\d{1,2}$/.test(cellText.trim());
          const isPagination = /^(page|prev|next|\d+\s*of\s*\d+)$/i.test(cellText.trim());
          if (
            cellText.match(/\d+/) &&
            cellText.length < 100 &&
            !isJustYear &&
            !isJustSmallNumber &&
            !isPagination
          ) {
            rowText ??= cleanContext(tableBudget.read(row, MAX_ELEMENT_TEXT));
            if (rowText.length > 10) {
              const key = getStatKey('tabular', cellText, headerId);
              if (!statisticsMap.has(key)) {
                statisticsMap.set(key, {
                  statistic: cellText,
                  context: headers ? `${headers}: ${rowText}` : rowText,
                  type: 'tabular',
                });
              }
            }
          }
        }
      }
    }

    // Convert map to array and filter
    const typePriority: Record<string, number> = {
      monetary: 15,
      percentage: 14,
      change: 13,
      ranking: 12,
      score: 11,
      comparison: 10,
      statistical_measure: 9,
      count: 8,
      speed: 7,
      ratio: 6,
      distance: 5,
      temporal: 4,
      frequency: 3,
      tabular: 2,
    };

    return Array.from(statisticsMap.values())
      .filter(
        (s) =>
          s.context.length > 20 &&
          !s.context.match(/[{}[\]<>]/) &&
          !s.context.match(/\.(jpg|png|gif|css|js|html)/i),
      )
      .sort((a, b) => (typePriority[b.type] || 0) - (typePriority[a.type] || 0))
      .slice(0, 50);
  } catch (error) {
    workerLogger.error({ err: error }, 'Error extracting statistics');
    return [];
  }
}
