import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AI_TRAINING_BOTS } from '@shared/siteChecks';

/**
 * A block of AI training bots is a choice of the site owner. No text of ours
 * asks to let them in. AI search bots have their own names (AI_SEARCH_BOTS),
 * so an advice to let "AI crawlers" in is wrong too: it means both kinds.
 */
const PLACES = ['client/src', 'shared', 'server', 'scripts', 'docs', 'integrations', 'mcp-server'];
const TEXT_FILE = /\.(tsx?|js|md|ya?ml|html)$/;
const NO_COPY = /\.test\.tsx?$|^server\/tests\/|\/ee\/print\/|^scripts\/delete-false-robots/;

const TRAINING = AI_TRAINING_BOTS.join('|');
const EVERY_BOT = '(?:all |the |these |known |most )*AI (?:crawlers?|bots?)\\b';
/** Words that let a bot in, as an instruction and not as a description. */
const LET_IN = '(?:allow|unblock|unblocks|whitelist|permit)';
const ADVICE = [
  new RegExp(`\\b${LET_IN} ${EVERY_BOT}(?! you want)`, 'i'),
  new RegExp(`(?<!whether [^.]{0,40})\\blets? ${EVERY_BOT} in\\b`, 'i'),
  new RegExp(`\\b${LET_IN} (?:these|those) bots\\b`, 'i'),
  new RegExp(`\\b${LET_IN}\\b[^.;]*\\b(?:${TRAINING})\\b`, 'i'),
  new RegExp(`\\b(?:${TRAINING})\\b[^.;]*\\b(?:allow in|${LET_IN} (?:it|them))\\b`, 'i'),
];

/** The advice in a text, without the markup and line breaks that split a sentence. */
function badAdvice(source: string): string[] {
  const text = source
    .replace(/^\s*(?:\/\/|\*|\/\*).*$/gm, '')
    .replace(/<[^>]*>|\{' '\}/g, ' ')
    .replace(/\s+/g, ' ');
  return ADVICE.flatMap((advice) => text.match(advice)?.[0] ?? []);
}

describe('advice about AI bots', () => {
  it.each([
    'Allow AI crawlers in robots.txt',
    'Whitelist known AI crawler user agents',
    'you need to explicitly allow these bots',
    'allow them in robots.txt: unblock OAI-SearchBot and GPTBot',
    '<tr><td>ClaudeBot</td><td>Claude</td><td>Allow in WAF rules</td></tr>',
    'a robots.txt that lets AI crawlers in',
  ])('finds the old advice: %s', (text) => {
    expect(badAdvice(text)).not.toEqual([]);
  });

  it.each([
    'Allow the AI search bots: OAI-SearchBot and PerplexityBot. A block of GPTBot is your choice.',
    'Which AI bots does your robots.txt allow?',
    'Allow the AI crawlers you want to reach you.',
    'To see whether your firewall lets AI crawlers in, we send one request.',
  ])('accepts: %s', (text) => {
    expect(badAdvice(text)).toEqual([]);
  });

  it('asks nobody to let training bots in', () => {
    const files = execFileSync('git', ['ls-files', ...PLACES], { encoding: 'utf8' })
      .split('\n')
      .filter((file) => TEXT_FILE.test(file) && !NO_COPY.test(file));
    expect(files.length).toBeGreaterThan(500);
    const found = files.flatMap((file) =>
      badAdvice(readFileSync(file, 'utf8')).map((advice) => `${file}: ${advice}`),
    );
    expect(found).toEqual([]);
  });
});
