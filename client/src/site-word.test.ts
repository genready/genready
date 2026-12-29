import { describe, expect, it } from 'vitest';
import { textsWith } from './source-scan';

/**
 * The app calls it a "site" and a "site scan". "Domain" stays for the technical
 * thing, such as a DNS record on the domain.
 */
// With a hyphen, an address, a cache key or a test id is not a text.
const ANALYSIS = /\bsite analys[ei]s\b|(?<![\w/'-])site-analys[ei]s(?![\w/'-])|\bfull[- ]site\b/i;
const OLD =
  /\b(?:your|this|the|each|every|a|add|open|unverified|registered|monitored|no|whole|client) domains?\b|(?:\d|\}) domains\b(?!=)|\bDomain not found\b|\bDomains page\b|domain dashboard/i;
/** The address of a site as a technical word, and texts of the API and MCP. */
const ALLOW = [
  'pages/api-docs.tsx',
  'pages/mcp-docs.tsx',
  'components/mcp-tool-reference.tsx',
  'pages/bot.tsx',
];

const texts = (pattern: RegExp) => textsWith(pattern, { allow: ALLOW });

describe('one word for a site', () => {
  it('says "site scan", not "site analysis"', () => {
    expect(texts(ANALYSIS)).toEqual([]);
  });

  it('says "site", not "domain"', () => {
    expect(texts(OLD)).toEqual([]);
  });

  // Nothing starts a site scan by itself: a person or an agent does, at most once a week.
  it('promises no scan that runs by itself every week', () => {
    expect(textsWith(/\bweekly site (?:scan|report)s?\b|\bweekly scans?\b/i)).toEqual([]);
  });

  it('has no file on the allow list without a match', () => {
    const matched = [...textsWith(ANALYSIS), ...textsWith(OLD)].map((text) => text.split(':')[0]);
    expect(ALLOW.filter((file) => !matched.includes(file))).toEqual([]);
  });
});
