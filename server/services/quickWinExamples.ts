/**
 * Real sentences from the page for the Quick Wins to quote.
 *
 * The Quick Wins used to be generic ("Rewrite vague sentences to include at
 * least one specific fact...") and named nothing on the page, so an owner had
 * to guess which sentences were meant. The sentence analysis already knows
 * the weakest sentences and what to do about each; this picks a few of them.
 */
import type { SentenceDensityItem } from './densityService';

export interface SentenceExample {
  text: string;
  suggestion: string;
  fillerWords: string[];
  hasEntities: boolean;
}

export interface QuickWinExamples {
  /** Weakest first, each with its own suggestion. At most six. */
  weakSentences: SentenceExample[];
  /** Says "recently", "currently" and the like, but carries no date. */
  undatedTimeSentence?: string;
  /** The most citable claim with a number in it: the first to source. */
  topClaimSentence?: string;
}

const VAGUE_TIME =
  /\b(recently|currently|nowadays|these days|latest|this year|upcoming|soon|right now)\b/i;
const HAS_DATE =
  /\b(19|20)\d{2}\b|\b(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|jun(e)?|jul(y)?|aug(ust)?|sep(tember)?|oct(ober)?|nov(ember)?|dec(ember)?)\b/i;

const words = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;

/**
 * Interface text that reaches the extracted text but is not the page's
 * content: form messages, cookie and newsletter boxes, loading notices. The
 * first live run quoted monday.com's hidden "Something went wrong while
 * submitting the form." as the sentence to rewrite.
 */
const INTERFACE_TEXT =
  /\b(something went wrong|try again|submitting the form|your submission|thank you!|we use cookies|cookie|newsletter|loading|enable javascript|all rights reserved|privacy policy|terms of (use|service))\b/i;

/** The suggestion for a call to action. It is also the mark that finds one again below. */
export const CALL_TO_ACTION_SUGGESTION =
  'This is a call to action. Add a sentence with a fact next to it';

/** Calls to action are meant to be uncitable; quoting one as the fix is no help. */
const isCallToAction = (s: SentenceDensityItem) => s.suggestion === CALL_TO_ACTION_SUGGESTION;

export function pickQuickWinExamples(sentences: SentenceDensityItem[]): QuickWinExamples {
  const seen = new Set<string>();
  const weakSentences = sentences
    .filter(
      (s) =>
        s.suggestion &&
        s.class !== 'high' &&
        words(s.text) >= 5 &&
        words(s.text) <= 60 &&
        !INTERFACE_TEXT.test(s.text) &&
        !isCallToAction(s),
    )
    .sort((a, b) => a.claimScore - b.claimScore)
    .filter((s) => {
      const key = s.text.trim().toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 6)
    .map((s) => ({
      text: s.text.trim(),
      suggestion: s.suggestion!,
      fillerWords: s.fillerWords,
      hasEntities: s.entities.length > 0,
    }));

  const undated = sentences.find(
    (s) =>
      words(s.text) >= 5 &&
      VAGUE_TIME.test(s.text) &&
      !HAS_DATE.test(s.text) &&
      !INTERFACE_TEXT.test(s.text),
  );

  let topClaim: SentenceDensityItem | undefined;
  for (const s of sentences) {
    const n = words(s.text);
    const hasFigure =
      (s.entityBreakdown?.numbers.length ?? 0) + (s.entityBreakdown?.stats.length ?? 0) > 0;
    if (n < 6 || n > 50 || !hasFigure) continue;
    if (!topClaim || s.claimScore > topClaim.claimScore) topClaim = s;
  }

  return {
    weakSentences,
    undatedTimeSentence: undated?.text.trim(),
    topClaimSentence: topClaim?.text.trim(),
  };
}

/** A sentence as a short quote: whole words, at most `max` characters. */
export function quote(text: string, max = 120): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return `"${clean}"`;
  const cut = clean.slice(0, max);
  return `"${cut.slice(0, cut.lastIndexOf(' ') > 40 ? cut.lastIndexOf(' ') : max).replace(/[,;:]$/, '')}..."`;
}
