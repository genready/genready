import { describe, expect, it } from 'vitest';
import { linesWith } from './source-scan';

/**
 * The app calls it a "site" and a "site scan". "Domain" stays for the technical
 * thing, such as a DNS record on the domain.
 */
// With a hyphen, an address, a cache key or a test id is not a text.
const ANALYSIS = /\bsite analys[ei]s\b|(?<![\w/'-])site-analys[ei]s(?![\w/'-])/i;
const OLD =
  /\b(?:your|this|the|each|a|add|open|unverified|registered|monitored|no) domains?\b|\bDomains page\b|domain dashboard/i;
/** The address of a site as a technical word, and texts of the API and MCP. */
const ALLOW = [
  'pages/api-docs.tsx',
  'pages/mcp-docs.tsx',
  'components/mcp-tool-reference.tsx',
  'components/url-input-form.tsx',
  'pages/admin.tsx',
  'lib/api-admin-domains.ts',
  'pages/bot.tsx',
];
const COMMENT = /^[^ ]+: (\/\/|\/\*|\*|\{\/\*)/;

const texts = (pattern: RegExp) =>
  linesWith(pattern, { allow: ALLOW }).filter((line) => !COMMENT.test(line));

describe('one word for a site', () => {
  it('says "site scan", not "site analysis"', () => {
    expect(texts(ANALYSIS)).toEqual([]);
  });

  it('says "site", not "domain"', () => {
    expect(texts(OLD)).toEqual([]);
  });
});
