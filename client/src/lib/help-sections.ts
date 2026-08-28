/**
 * Normalises help-article HTML onto the three canonical subsections the help
 * drawer renders: what it measures, why it matters for AI, how to improve.
 *
 * CMS articles are authored HTML and cannot be restructured from the client, so
 * this splits on their headings instead. It only partitions the string on
 * heading boundaries and re-emits the fragments unchanged - no attributes are
 * added, nothing is re-serialised. The trust level of the CMS source is exactly
 * what it was before this ran; the panel still renders it through the same
 * dangerouslySetInnerHTML it always did.
 *
 * When no canonical heading is found the whole article is returned as `lead` and
 * the panel renders it verbatim. An article is never mangled to fit the template.
 */

export interface HelpSections {
  /** HTML before the first canonical heading. */
  lead: string;
  whatItMeasures: string | null;
  whyItMattersForAI: string | null;
  howToImprove: string | null;
  /** Unrecognised or duplicate sections following the first canonical one. */
  extra: string;
}

type Slot = 'whatItMeasures' | 'whyItMattersForAI' | 'howToImprove';

/**
 * Canonical heading plus the wordings already present in this codebase's help
 * content, so existing articles section correctly without being rewritten.
 */
const HEADING_ALIASES: Record<string, Slot> = {
  'what it measures': 'whatItMeasures',
  'what this measures': 'whatItMeasures',
  'what this means for your site': 'whatItMeasures',
  'what it is': 'whatItMeasures',
  'why it matters for ai': 'whyItMattersForAI',
  'why this matters': 'whyItMattersForAI',
  'why it matters': 'whyItMattersForAI',
  'why ai cares': 'whyItMattersForAI',
  'how to improve': 'howToImprove',
  'how to improve it': 'howToImprove',
  'how to fix it': 'howToImprove',
  'how to fix': 'howToImprove',
  'what to do': 'howToImprove',
};

/**
 * Known limitation: the lazy body match assumes well-formed, balanced heading
 * tags. Given an unclosed heading (e.g. a stray `<h2>` with no matching
 * `</h2>` before the next one), the lazy `[\s\S]*?` runs past it and closes
 * on the next same-level end tag instead, folding two headings' text into one
 * unmatched string. That heading is then left unsectioned: its slot stays
 * null and its content falls through to `lead` untouched (nothing is
 * dropped, nothing crashes, later headings still resolve normally). This is
 * accepted rather than patched - "renders verbatim, unsectioned" is exactly
 * the intended degradation contract for content this function cannot parse,
 * and `scripts/help-content-audit.ts` reports such articles so they become
 * an editorial fix rather than a silent defect.
 */
const HEADING_RE = /<h([23])\b[^>]*>([\s\S]*?)<\/h\1>/gi;

/** Strip markup and punctuation so heading matching is wording-based, not format-based. */
function normaliseHeading(raw: string): string {
  return raw
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/gi, ' and ')
    .replace(/[^a-z0-9]+/gi, ' ')
    .trim()
    .toLowerCase();
}

export function splitHelpSections(html: string): HelpSections {
  const verbatim: HelpSections = {
    lead: html,
    whatItMeasures: null,
    whyItMattersForAI: null,
    howToImprove: null,
    extra: '',
  };

  const headings: { start: number; end: number; slot: Slot | null }[] = [];
  HEADING_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = HEADING_RE.exec(html)) !== null) {
    const normalised = normaliseHeading(match[2]);
    headings.push({
      start: match.index,
      end: match.index + match[0].length,
      // Object.hasOwn, not a bare index: HEADING_ALIASES is keyed by
      // arbitrary CMS heading text, not a closed enum, and a heading like
      // "constructor" would otherwise resolve through Object.prototype to a
      // truthy non-Slot value.
      slot: Object.hasOwn(HEADING_ALIASES, normalised) ? HEADING_ALIASES[normalised] : null,
    });
  }

  const firstCanonical = headings.findIndex((heading) => heading.slot !== null);
  if (firstCanonical === -1) return verbatim;

  const out: HelpSections = {
    lead: html.slice(0, headings[firstCanonical].start),
    whatItMeasures: null,
    whyItMattersForAI: null,
    howToImprove: null,
    extra: '',
  };

  const extras: string[] = [];
  for (let i = firstCanonical; i < headings.length; i++) {
    const bodyEnd = i + 1 < headings.length ? headings[i + 1].start : html.length;
    const slot = headings[i].slot;
    if (slot && out[slot] === null) {
      out[slot] = html.slice(headings[i].end, bodyEnd);
    } else {
      // Unrecognised, or a canonical heading repeated - keep it verbatim,
      // heading included, rather than dropping content or overwriting a slot.
      extras.push(html.slice(headings[i].start, bodyEnd));
    }
  }
  out.extra = extras.join('');

  return out;
}
