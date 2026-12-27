import { selfHost } from './selfHost';

/** Words of the plans of the cloud. A self-hosted copy has no plans, no prices and no credits. */
export const PLAN_WORDS =
  /\bpaid\b|\bfree[- ](plan|tier|keys?|scans)\b|\bagency\b|\bupgrade at\b|\/pricing\b|PRICING\.md|\b(business|enterprise) plans\b|\byour plan\b|\bcredits?\b|PLAN_REQUIRED/i;

/** Parts of a sentence. The rest of the sentence is also true in a self-hosted copy. */
export const PLAN_PHRASES: readonly (readonly [cloud: string, copy: string])[] = [
  ['Needs a paid plan and ', 'Needs '],
  ['Uses one API credit per call, so re-scan only', 'Re-scan only'],
  ['with no analysis and no credit,', 'with no analysis,'],
  ['no analysis and no credit,', 'no analysis,'],
  ['before spending a credit on analyze_website', 'before you call analyze_website'],
  // A copy has no monthly limit for content plans: its owner pays for the model.
  ['Each plan uses 1 of 4 monthly plans for the site. ', ''],
  ['Each plan uses 1 of the 4 plans of the site this month (a failed write does not count). ', ''],
  [' A dismissed plan still counts for the month.', ''],
  [", with a note on any fixes locked on the account's plan", ''],
];

/** The text of the cloud, or the whole text that a self-hosted copy has instead. */
export function ownText(cloud: string, copy: string): string {
  return selfHost() ? copy : cloud;
}

/**
 * The text of an API or a tool without its sentences about the plans and the
 * credits of the cloud. In the cloud the text stays as it is. A text that makes
 * no sense without such a sentence needs a text of its own: see ownText().
 */
export function withoutPlanSentences(text: string): string {
  if (!selfHost()) return text;
  return PLAN_PHRASES.reduce((all, [cloud, copy]) => all.replaceAll(cloud, copy), text)
    .replace(/Included with paid plans \([^)]*\), up to /g, 'Up to ')
    .replace(/(^| )Free\.(?= |$)/gm, '')
    .split('\n')
    .map((line) => {
      if (!PLAN_WORDS.test(line)) return line;
      return line
        .split(/(?<=[.!?]) /)
        .filter((sentence) => !PLAN_WORDS.test(sentence))
        .join(' ');
    })
    .join('\n');
}
