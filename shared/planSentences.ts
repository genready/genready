import { selfHost } from './selfHost';

/** Words of the plans of the cloud. A self-hosted copy has no plans and no prices. */
export const PLAN_WORDS =
  /\bpaid\b|\bfree[- ](plan|tier|keys?|scans)\b|\bagency\b|\bupgrade at\b|\/pricing\b|PRICING\.md|\b(business|enterprise) plans\b/i;

/**
 * The text of an API or a tool without its sentences about the plans of the
 * cloud. In the cloud the text stays as it is.
 */
export function withoutPlanSentences(text: string): string {
  if (!selfHost()) return text;
  return text
    .replace(/Included with paid plans \([^)]*\), up to /g, 'Up to ')
    .replace(/Needs a paid plan and /g, 'Needs ')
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
