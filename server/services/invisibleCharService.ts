/**
 * Invisible Character Service
 *
 * Deterministic scan for invisible / zero-width Unicode in page text.
 *
 * This is evidence, not inference. A hit is a real artefact we can point at;
 * an absence proves nothing, because these characters are trivially stripped
 * and OpenAI has described its own zero-width output as a reinforcement-learning
 * quirk rather than a watermark. Never read a 'none' verdict as "human-written".
 *
 * Characters are split into two buckets:
 *   suspicious — no common legitimate use in web prose (steganography channels)
 *   contextual — invisible, but genuinely required by some scripts or typography
 *
 * Even a suspicious hit is not proof of intent: WYSIWYG editors (Draft.js,
 * Slate and friends) leave U+200B behind as a caret anchor, so a lone
 * occurrence is far more likely to be CMS residue than a payload. Read the
 * counts, not just the verdict.
 *
 * Only the suspicious bucket is worth acting on. The contextual bucket is
 * reported so a reader can see we looked, and so a Persian or French page never
 * gets accused of hiding a watermark.
 */

import { loadHtml } from '../utils/htmlDepth';

export type InvisibleCharCategory = 'suspicious' | 'contextual';

export interface InvisibleCharFinding {
  /** e.g. 'U+200B' */
  codePoint: string;
  name: string;
  count: number;
  category: InvisibleCharCategory;
}

export interface InvisibleCharAnalysis {
  /** Count of characters with no common legitimate use in web prose. */
  suspiciousCount: number;
  /** Count of invisible characters that some scripts legitimately require. */
  contextualCount: number;
  /** Every distinct character found, most frequent first. */
  characters: InvisibleCharFinding[];
  verdict: 'none' | 'contextual' | 'suspicious';
}

interface CharSpec {
  name: string;
  category: InvisibleCharCategory;
}

/**
 * Deliberately absent: U+00A0 NO-BREAK SPACE (ubiquitous in real markup) and
 * U+FE0F VARIATION SELECTOR-16 (part of ordinary emoji rendering). Flagging
 * either would bury the real signal in noise.
 */
const CHARS: Record<string, CharSpec> = {
  // -- Suspicious: steganography channels with no prose-level justification --
  '\u200B': { name: 'ZERO WIDTH SPACE', category: 'suspicious' },
  '\u2060': { name: 'WORD JOINER', category: 'suspicious' },
  '\uFEFF': { name: 'ZERO WIDTH NO-BREAK SPACE', category: 'suspicious' },
  '\u180E': { name: 'MONGOLIAN VOWEL SEPARATOR', category: 'suspicious' },
  '\u034F': { name: 'COMBINING GRAPHEME JOINER', category: 'suspicious' },
  '\u115F': { name: 'HANGUL CHOSEONG FILLER', category: 'suspicious' },
  '\u1160': { name: 'HANGUL JUNGSEONG FILLER', category: 'suspicious' },
  '\u3164': { name: 'HANGUL FILLER', category: 'suspicious' },
  '\uFFA0': { name: 'HALFWIDTH HANGUL FILLER', category: 'suspicious' },

  // -- Contextual: invisible, but legitimately required somewhere -----------
  '\u200C': { name: 'ZERO WIDTH NON-JOINER', category: 'contextual' },
  '\u200D': { name: 'ZERO WIDTH JOINER', category: 'contextual' },
  '\u00AD': { name: 'SOFT HYPHEN', category: 'contextual' },
  '\u200E': { name: 'LEFT-TO-RIGHT MARK', category: 'contextual' },
  '\u200F': { name: 'RIGHT-TO-LEFT MARK', category: 'contextual' },
  '\u202A': { name: 'LEFT-TO-RIGHT EMBEDDING', category: 'contextual' },
  '\u202B': { name: 'RIGHT-TO-LEFT EMBEDDING', category: 'contextual' },
  '\u202C': { name: 'POP DIRECTIONAL FORMATTING', category: 'contextual' },
  '\u202D': { name: 'LEFT-TO-RIGHT OVERRIDE', category: 'contextual' },
  '\u202E': { name: 'RIGHT-TO-LEFT OVERRIDE', category: 'contextual' },
  '\u2066': { name: 'LEFT-TO-RIGHT ISOLATE', category: 'contextual' },
  '\u2067': { name: 'RIGHT-TO-LEFT ISOLATE', category: 'contextual' },
  '\u2068': { name: 'FIRST STRONG ISOLATE', category: 'contextual' },
  '\u2069': { name: 'POP DIRECTIONAL ISOLATE', category: 'contextual' },
  '\u202F': { name: 'NARROW NO-BREAK SPACE', category: 'contextual' },
  '\u205F': { name: 'MEDIUM MATHEMATICAL SPACE', category: 'contextual' },
  '\u2028': { name: 'LINE SEPARATOR', category: 'contextual' },
  '\u2029': { name: 'PARAGRAPH SEPARATOR', category: 'contextual' },
  // MathML and MathJax emit these for correct expression semantics.
  '\u2061': { name: 'FUNCTION APPLICATION', category: 'contextual' },
  '\u2062': { name: 'INVISIBLE TIMES', category: 'contextual' },
  '\u2063': { name: 'INVISIBLE SEPARATOR', category: 'contextual' },
  '\u2064': { name: 'INVISIBLE PLUS', category: 'contextual' },
};

/**
 * Zero width joiners that glue an emoji sequence together (family, profession
 * and flag emoji) are ordinary rendering, not a hidden payload. Strip them
 * before counting. The lookahead lets chained sequences collapse in one pass.
 */
const EMOJI_ZWJ =
  /\p{Extended_Pictographic}[\uFE0F\u{1F3FB}-\u{1F3FF}]*\u200D(?=\p{Extended_Pictographic})/gu;

function stripEmojiJoiners(text: string): string {
  return text.replace(EMOJI_ZWJ, (match) => match.replace('\u200D', ''));
}

function toCodePoint(codePoint: number): string {
  return `U+${codePoint.toString(16).toUpperCase().padStart(4, '0')}`;
}

/** Unicode TAGS block — the current channel of choice for hidden instructions. */
const TAG_BLOCK_START = 0xe0020;
const TAG_BLOCK_END = 0xe007f;

function specFor(codePoint: number, ch: string): CharSpec | undefined {
  if (codePoint >= TAG_BLOCK_START && codePoint <= TAG_BLOCK_END) {
    return { name: 'TAG CHARACTER', category: 'suspicious' };
  }
  return CHARS[ch];
}

export function analyzeInvisibleChars(html: string): InvisibleCharAnalysis {
  // A byte order mark belongs at the very start of a file; drop it before it
  // can be mistaken for a mid-document U+FEFF.
  const source = (html || '').replace(/^\uFEFF/, '');

  const $ = loadHtml(source);
  // Script, style and template bodies are code, not prose. Odd characters in
  // there say nothing about who wrote the copy.
  $('script, style, noscript, template').remove();

  // No second BOM strip here. Only a file-level BOM is legitimate, and that one
  // is already gone. A U+FEFF at the head of the body copy is exactly where a
  // marker would be planted, so it has to survive to be counted.
  const text = stripEmojiJoiners($('body').text());

  const counts = new Map<string, { spec: CharSpec; codePoint: number; count: number }>();
  for (const ch of text) {
    const codePoint = ch.codePointAt(0) ?? 0;
    const spec = specFor(codePoint, ch);
    if (!spec) continue;

    const existing = counts.get(ch);
    if (existing) existing.count++;
    else counts.set(ch, { spec, codePoint, count: 1 });
  }

  const characters: InvisibleCharFinding[] = Array.from(counts.values())
    .map(({ spec, codePoint, count }) => ({
      codePoint: toCodePoint(codePoint),
      name: spec.name,
      count,
      category: spec.category,
    }))
    .sort((a, b) => b.count - a.count || a.codePoint.localeCompare(b.codePoint));

  const sumOf = (category: InvisibleCharCategory) =>
    characters.filter((c) => c.category === category).reduce((n, c) => n + c.count, 0);

  const suspiciousCount = sumOf('suspicious');
  const contextualCount = sumOf('contextual');

  const verdict: InvisibleCharAnalysis['verdict'] =
    suspiciousCount > 0 ? 'suspicious' : contextualCount > 0 ? 'contextual' : 'none';

  return { suspiciousCount, contextualCount, characters, verdict };
}
