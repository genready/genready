import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  BOT_REFUSAL_FIX,
  FIREWALL_BLOCK_FIX,
  REFUSED_NAMES_FIX,
  VERIFIED_BOTS_ONLY,
} from '@shared/firewallCheck';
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

/**
 * Anybody can send the name of a bot. A firewall rule that lets a visitor pass
 * by its user agent lets every scanner pass, so no text of ours gives that advice.
 */
const FIREWALL = '(?:firewall|WAF|CDN|Cloudflare)';
const PASS_BY_NAME = [
  /\b(?:allow|allowlist|whitelist|exempt|let)\b[^.;]*\b(?:user[- ]agents?|bot names?|crawler names?)\b/i,
  new RegExp(
    `\\ballow\\b(?! rule for verified)[^.;]*\\b(?:in|through) (?:your|the) ${FIREWALL}\\b`,
    'i',
  ),
  new RegExp(`\\b${FIREWALL}\\b[^.;]*\\ballow(?:list)?\\b[^.;]*\\bbots?\\b`, 'i'),
];
/** A warning against it, a sentence about robots.txt (a name is all it knows), or a question. */
const NOT_ADVICE =
  /\b(?:never|do not|don't|not every|robots\.txt|user-agent:|whether|which|verified)\b/i;

/** A text without the markup and line breaks that split a sentence. */
function plain(source: string): string {
  return source
    .replace(/^\s*(?:\/\/|\*|\/\*).*$/gm, '')
    .replace(/<\/?[a-z][^<>]*>|\{' '\}/g, ' ')
    .replace(/\s+/g, ' ');
}

function badAdvice(source: string): string[] {
  const text = plain(source);
  return ADVICE.flatMap((advice) => text.match(advice)?.[0] ?? []);
}

function passByName(source: string): string[] {
  return plain(source.replace(/<\/(?:td|th|li|p|h\d)>/g, '. '))
    .split(/(?<=[.!?;])\s|",|(?<![a-z])['`]|['`](?![a-z])/i)
    .filter((sentence) => !NOT_ADVICE.test(sentence))
    .flatMap((sentence) => PASS_BY_NAME.flatMap((advice) => sentence.match(advice)?.[0] ?? []));
}

function ourTexts(): string[] {
  const files = execFileSync('git', ['ls-files', ...PLACES], { encoding: 'utf8' })
    .split('\n')
    .filter((file) => TEXT_FILE.test(file) && !NO_COPY.test(file) && existsSync(file));
  expect(files.length).toBeGreaterThan(500);
  return files;
}

function findIn(check: (source: string) => string[]): string[] {
  return ourTexts().flatMap((file) =>
    check(readFileSync(file, 'utf8')).map((advice) => `${file}: ${advice}`),
  );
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
    expect(findIn(badAdvice)).toEqual([]);
  });

  it.each([
    'Create an "Allow" rule that matches user agents containing "OAI-SearchBot".',
    'Allow the AI search bots in your firewall: OAI-SearchBot, ChatGPT-User.',
    '<strong>Allow the AI search bots</strong> - add an allow rule in your WAF for the bots listed above',
    "<td>Whitelist GenReady's user agent</td>",
  ])('finds a firewall rule that trusts a name: %s', (text) => {
    expect(passByName(text)).not.toEqual([]);
  });

  it.each([
    'Never let a bot pass by its user agent alone.',
    'Each AI bot has its own user-agent string, so you can allow or block it.',
    'Allow OAI-SearchBot in robots.txt.',
    VERIFIED_BOTS_ONLY,
    REFUSED_NAMES_FIX,
    BOT_REFUSAL_FIX,
    FIREWALL_BLOCK_FIX,
  ])('accepts: %s', (text) => {
    expect(passByName(text)).toEqual([]);
  });

  it('never tells an owner to let a bot pass a firewall by its name', () => {
    expect(findIn(passByName)).toEqual([]);
  });

  it.each([REFUSED_NAMES_FIX, BOT_REFUSAL_FIX, FIREWALL_BLOCK_FIX])(
    'says how to recognize the real bot: %s',
    (text) => {
      expect(text).toContain(VERIFIED_BOTS_ONLY);
    },
  );
});
