import type { CheerioAPI } from 'cheerio';
import { isTag, type AnyNode, type Element, type ParentNode } from 'domhandler';
import { TextBudget, textUpTo } from '../../utils/boundedText';
import { giveTurn } from '../../utils/eventLoopTurns';
import { loadHtml } from '../../utils/htmlDepth';
import { workerLogger } from '../../utils/logger';

/**
 * Bounds on the text read. One element can hold the text of many others, so
 * the total counts a text again for each element around it: 2 MB of text at 15
 * levels stay below. A page above a limit gives the quotes of the part read.
 */
const MAX_QUOTE_TEXT = 500_000;
const MAX_ALL_QUOTES_TEXT = 20_000_000;
const MAX_ALL_PARAGRAPHS_TEXT = 50_000_000;
const MAX_ATTRIBUTION = 5_000;

const CITATION = 'cite, .author, .attribution, [class*="author"], [class*="attribution"]';

/**
 * From each opening smart quote, the patterns below read up to 500 characters
 * for its end. A text with more of them than any real page gets straight
 * quotes, which end at the next one.
 */
const MAX_SMART_QUOTES = 50_000;

function straightenQuotes(text: string): string {
  if (text.length <= MAX_SMART_QUOTES) return text;
  const { length } = text.match(/\u201c/g) ?? [];
  return length > MAX_SMART_QUOTES ? text.replace(/[\u201c\u201d]/g, '"') : text;
}

/** The first citation inside each element that has one, from one pass over the page. */
function firstCitations($: CheerioAPI): Map<ParentNode, Element> {
  const first = new Map<ParentNode, Element>();
  for (const cite of $(CITATION).toArray() as Element[])
    for (let up = cite.parent; up && isTag(up) && !first.has(up); up = up.parent)
      first.set(up, cite);
  return first;
}

/**
 * Extract quotes from cleaned HTML deterministically.
 * Accepts either an HTML string or a pre-parsed CheerioAPI instance.
 */
export async function extractQuotesFromHTML(
  input: string | CheerioAPI,
): Promise<Array<{ text: string; context: string; attribution?: string }>> {
  if (!input) return [];

  const quotes: Array<{ text: string; context: string; attribution?: string }> = [];
  const seen = new Set<string>();

  try {
    const $: CheerioAPI = typeof input === 'string' ? loadHtml(input) : input;

    const budget = new TextBudget(MAX_ALL_QUOTES_TEXT);
    const paragraphBudget = new TextBudget(MAX_ALL_PARAGRAPHS_TEXT);
    const textOf = (elem: AnyNode | undefined) => budget.read(elem, MAX_QUOTE_TEXT);

    // The start of the parent's text, read once per parent: many quotes can share one.
    const parentTexts = new Map<ParentNode | null, string>();
    const parentText = (elem: Element): string => {
      const known = parentTexts.get(elem.parent);
      if (known !== undefined) return known;
      const { parent } = elem;
      const text = parent && isTag(parent) ? textUpTo(parent, 10_000).trim().slice(0, 200) : '';
      parentTexts.set(elem.parent, text);
      return text;
    };

    // 1. Extract from blockquote elements
    for (const elem of $('blockquote').toArray()) {
      if (budget.isSpent) break;
      await giveTurn();
      const quoteText = textOf(elem).trim();
      if (quoteText && quoteText.length > 20 && !seen.has(quoteText)) {
        seen.add(quoteText);
        // Try to find attribution
        const nextElem = $(elem).next();
        let attribution = '';
        const nextText = textOf(nextElem[0]);
        if (nextElem.is('cite, figcaption') || nextText.match(/^[-—–]\s*.+/)) {
          attribution = nextText.replace(/^[-—–]\s*/, '').trim();
        }

        // Get surrounding context
        const before = textOf($(elem).prev()[0]).trim().slice(-100);
        const after = (attribution || nextText.trim()).slice(0, 100);
        const context = `${before}...${after}`;

        quotes.push({
          text: quoteText,
          context: context,
          attribution: attribution || undefined,
        });
      }
    }

    // 2. Extract from q elements
    for (const elem of $('q').toArray()) {
      if (budget.isSpent) break;
      await giveTurn();
      const quoteText = textOf(elem).trim();
      if (quoteText && quoteText.length > 20 && !seen.has(quoteText)) {
        seen.add(quoteText);
        quotes.push({
          text: quoteText,
          context: parentText(elem),
        });
      }
    }

    // 3. Extract from elements with class or id containing "quote"
    const citations = firstCitations($);
    const named = $('[class*="quote"], [id*="quote"]')
      .filter((_: number, elem: any) => {
        const classes = ($(elem).attr('class') || '').toLowerCase();
        const id = ($(elem).attr('id') || '').toLowerCase();
        const excludePatterns =
          /(request[_-]?quote|quote[_-]?form|quote[_-]?btn|quote[_-]?button|get[_-]?a?[_-]?quote|insurance[_-]?quote|price[_-]?quote|quote[_-]?request)/;
        return !excludePatterns.test(classes) && !excludePatterns.test(id);
      })
      .toArray() as Element[];
    for (const elem of named) {
      if (budget.isSpent) break;
      await giveTurn();
      const quoteText = textOf(elem).trim();
      if (quoteText && quoteText.length > 20 && !seen.has(quoteText)) {
        seen.add(quoteText);

        // Try to find attribution within the element or nearby
        let attribution = '';

        // Look for attribution within the element (common patterns)
        const internalCite = citations.get(elem);
        if (internalCite) {
          attribution = textOf(internalCite).trim();
        }

        // If no internal attribution, look for patterns in the text itself
        if (!attribution) {
          const textLines = quoteText
            .split('\n')
            .map((line) => line.trim())
            .filter((line) => line.length > 0);
          if (textLines.length > 1) {
            const lastLine = textLines[textLines.length - 1];
            // Check if last line looks like attribution (starts with dash or common attribution words)
            if (lastLine.match(/^[-—–]\s*.+/) || lastLine.match(/^(by|author|source):\s*.+/i)) {
              attribution = lastLine
                .replace(/^[-—–]\s*/, '')
                .replace(/^(by|author|source):\s*/i, '')
                .trim();
              // Remove attribution from quote text
              const quoteWithoutAttribution = textLines.slice(0, -1).join(' ').trim();
              if (quoteWithoutAttribution.length > 20) {
                quotes.push({
                  text: quoteWithoutAttribution,
                  context: parentText(elem),
                  attribution: attribution,
                });
                continue; // Skip the full text version below
              }
            }
          }
        }

        // Look for attribution in sibling elements
        if (!attribution) {
          const nextElem = $(elem).next();
          const nextText = textOf(nextElem[0]);
          if (
            nextElem.is('cite, figcaption, .author, .attribution') ||
            nextText.match(/^[-—–]\s*.+/)
          ) {
            attribution = nextText.replace(/^[-—–]\s*/, '').trim();
          }
        }

        // Get surrounding context from parent
        const context = parentText(elem);

        quotes.push({
          text: quoteText,
          context: context,
          attribution: attribution || undefined,
        });
      }
    }

    // 4. Extract quotes from paragraphs using regex patterns
    const paragraphs = $('p').toArray();
    const quotePatterns = [
      // Double quotes
      /"([^"]{30,500})"/g,
      // Smart quotes
      /\u201c([^\u201d]{30,500})\u201d/g,
    ];

    for (const elem of paragraphs) {
      if (paragraphBudget.isSpent) break;
      await giveTurn();
      const text = straightenQuotes(paragraphBudget.read(elem));

      for (const pattern of quotePatterns) {
        let match;
        while ((match = pattern.exec(text)) !== null) {
          const quoteText = match[1].trim();

          // Filter out likely false positives
          if (
            quoteText.length > 30 &&
            quoteText.length < 500 &&
            !seen.has(quoteText) &&
            // Check it's not code or technical content
            !quoteText.match(/[{}[\]<>]/) &&
            // Has some sentence structure
            (quoteText.match(/[.!?]/) || quoteText.split(' ').length > 5)
          ) {
            seen.add(quoteText);

            // Look for attribution patterns
            let attribution = '';
            const afterQuote = text.slice(
              match.index! + match[0].length,
              match.index! + match[0].length + 100,
            );
            const attributionMatch = afterQuote.match(
              /^\s*[-—–]\s*([A-Z][a-z]+(?:\s+[A-Z][a-z]+)*(?:\s*,\s*[^,\n]{2,40})?)/,
            );
            if (attributionMatch) {
              attribution = attributionMatch[1].trim();
            }

            // Check for "said/says" patterns before the quote
            const beforeQuote = text.slice(Math.max(0, match.index! - 100), match.index!);
            const saidMatch = beforeQuote.match(
              /([A-Z][^,.\n]{2,50})\s+(said|says|stated|explained|noted|wrote|according to)\s*[,:]?\s*$/i,
            );
            if (saidMatch && !attribution) {
              attribution = saidMatch[1].trim();
            }

            quotes.push({
              text: quoteText,
              context: text.slice(
                Math.max(0, match.index! - 50),
                Math.min(text.length, match.index! + match[0].length + 50),
              ),
              attribution: attribution || undefined,
            });
          }
        }
      }
    }

    // 5. Look for testimonial patterns
    const testimonialPatterns = [
      /[""\u201c]([^""\u201d]{30,500})[""\u201d][\s\n]*[-—–]\s*([A-Za-z\s,]+)/g,
      /([A-Z][^:]{2,50}):\s*[""\u201c]([^""\u201d]{30,500})[""\u201d]/g,
    ];

    for (const elem of $('p, div').toArray()) {
      if (paragraphBudget.isSpent) break;
      await giveTurn();
      const text = straightenQuotes(paragraphBudget.read(elem));
      for (const pattern of testimonialPatterns) {
        let match;
        while ((match = pattern.exec(text)) !== null) {
          let quoteText = '';
          let attribution = '';

          if (pattern.source.includes('[-—–]')) {
            quoteText = match[1].trim();
            attribution = match[2].trim();
          } else {
            attribution = match[1].trim();
            quoteText = match[2].trim();
          }

          const genericLabels =
            /^(note|warning|tip|example|important|caution|info|update|edit|see|source|related|reference|definition|syntax|usage|output|input|error|result|step|rule|summary)$/i;
          if (genericLabels.test(attribution.trim())) continue;

          if (!seen.has(quoteText) && quoteText.length > 30) {
            seen.add(quoteText);
            quotes.push({
              text: quoteText,
              context: text.slice(
                Math.max(0, match.index! - 50),
                Math.min(text.length, match.index! + match[0].length + 50),
              ),
              attribution: attribution.slice(0, MAX_ATTRIBUTION),
            });
          }
        }
      }
    }

    // Deduplicate and sort by length (longer quotes often more substantial)
    const kept = new Set<string>();
    return quotes
      .filter((q) => q && q.text && q.text.trim().length > 0)
      .filter((q) => !kept.has(q.text) && kept.add(q.text))
      .sort((a, b) => b.text.length - a.text.length)
      .slice(0, 20); // Return top 20 quotes
  } catch (error) {
    workerLogger.error({ err: error }, 'Error extracting quotes');
    return [];
  }
}
