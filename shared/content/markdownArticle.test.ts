/**
 * The "Markdown for agents" help article (spec 6.3, 6.4): STE limits, the
 * anchors the report links to, and a check date on every platform guide.
 */
import { describe, it, expect } from 'vitest';
import * as cheerio from 'cheerio';
import { allArticles } from '../../scripts/seed-data/help-articles';
import { lintSte } from './steLint';
import { mdHelpLink, MD_HELP_PATH } from './markdownForAgents';
import type { MarkdownForAgentsDetails, MarkdownReason } from '../agentReadiness';

const SLUG = MD_HELP_PATH.replace('/help/', '');
const article = allArticles.find((a) => a.slug === SLUG);

const REASONS: MarkdownReason[] = [
  'http_error',
  'html_returned',
  'wrong_content_type',
  'html_labelled_markdown',
  'empty_body',
  'alternate_broken',
  'timeout',
  'fetch_error',
  'unsafe_redirect',
];

const base: MarkdownForAgentsDetails = {
  source: null,
  reason: null,
  warnings: [],
  requestAccept: '',
  status: null,
  contentType: null,
  vary: null,
  alternateUrl: null,
  htmlBytes: null,
  markdownBytes: null,
  markdownBytesCapped: false,
  savingsPct: null,
  markdownTokens: null,
  originalTokens: null,
  preview: null,
};

/** The same heading ids the article page injects (client/src/pages/article.tsx). */
const slugify = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

function anchorsIn(html: string): Set<string> {
  const $ = cheerio.load(html);
  const ids = new Set<string>();
  $('[id]').each((_, el) => {
    ids.add($(el).attr('id')!);
  });
  $('h2, h3').each((_, el) => {
    ids.add(slugify($(el).text().trim()));
  });
  return ids;
}

/** Text blocks as a reader sees them, with each code span as one `token`. */
function textBlocks(html: string): Array<{ text: string; step: boolean }> {
  const $ = cheerio.load(html);
  $('pre').remove();
  $('code').each((_, el) => {
    $(el).replaceWith(`\`${$(el).text()}\``);
  });
  const blocks: Array<{ text: string; step: boolean }> = [];
  $('p, li, td, th, h2, h3').each((_, el) => {
    if ($(el).find('p, li').length > 0) return;
    const text = $(el).text().replace(/\s+/g, ' ').trim();
    if (text) blocks.push({ text, step: $(el).is('ol > li') });
  });
  return blocks;
}

describe('Markdown for agents help article', () => {
  it('exists, in the agent readiness category', () => {
    expect(article).toBeDefined();
    expect(article!.helpCategory).toBe('agent-readiness');
    expect(article!.title).toBe('Markdown for agents: send a markdown version of your pages');
  });

  it('has every anchor the report links to', () => {
    const ids = anchorsIn(article!.content);
    const links = [
      mdHelpLink(null),
      ...REASONS.map((reason) => mdHelpLink({ ...base, reason })),
      mdHelpLink({ ...base, source: 'alternate' }),
      mdHelpLink({ ...base, source: 'negotiation', warnings: ['vary_missing'] }),
    ];
    const missing = links.map((l) => l.href.split('#')[1]).filter((anchor) => !ids.has(anchor));
    expect(missing).toEqual([]);
  });

  it('dates every platform guide', () => {
    const checked = article!.content.match(/Checked: \d{4}-\d{2}-\d{2}/g) ?? [];
    expect(checked.length).toBeGreaterThanOrEqual(6);
  });

  it('keeps every sentence inside the STE limits', () => {
    const problems = [
      ...lintSte(article!.title),
      ...lintSte(article!.excerpt ?? ''),
      ...textBlocks(article!.content).flatMap(({ text, step }) =>
        lintSte(text, step ? { maxWords: 20 } : {}),
      ),
    ];
    expect(problems).toEqual([]);
  });
});
