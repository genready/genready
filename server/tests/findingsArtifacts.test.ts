import { DEFAULT_CONTENT_SIGNAL } from '@shared/aiUsagePreferences';
import { describe, it, expect } from 'vitest';
import { generateJsonLd, generateLlmsTxt, generateRobotsTxt } from '../services/findings/artifacts';
import { evaluateConformance, parseLlmsTxt } from '../services/siteChecks/llmsTxtParser';
import { isAllowed, parseRobots } from '../services/siteChecks/robotsEval';
import { longPaths } from './helpers/eventLoopBlock';

const SITEMAP = 'https://example.com/sitemap.xml';

describe('generateRobotsTxt', () => {
  it('writes a minimal file when the site has none', () => {
    const artifact = generateRobotsTxt({ current: null, sitemapUrl: SITEMAP });

    const rules = parseRobots(artifact.content);
    expect(isAllowed(rules, 'GPTBot', '/')).toBe(true);
    expect(artifact.content).toContain(`Sitemap: ${SITEMAP}`);
    expect(artifact.filename).toBe('robots.txt');
    expect(artifact.notes.join(' ')).toMatch(/no robots\.txt/i);
  });

  it('unblocks an AI crawler that was explicitly disallowed', () => {
    const current = [
      'User-agent: OAI-SearchBot',
      'Disallow: /',
      '',
      'User-agent: *',
      'Disallow: /admin',
    ].join('\n');

    const artifact = generateRobotsTxt({ current });
    const rules = parseRobots(artifact.content);

    expect(isAllowed(rules, 'OAI-SearchBot', '/pricing')).toBe(true);
    // Everything that was not about AI crawlers survives untouched.
    expect(isAllowed(rules, 'SomeOtherBot', '/admin')).toBe(false);
    expect(artifact.notes.join(' ')).toContain('OAI-SearchBot');
  });

  it('adds explicit AI groups rather than opening a blanket disallow to everyone', () => {
    const current = ['User-agent: *', 'Disallow: /'].join('\n');

    const artifact = generateRobotsTxt({ current });
    const rules = parseRobots(artifact.content);

    expect(isAllowed(rules, 'OAI-SearchBot', '/')).toBe(true);
    expect(isAllowed(rules, 'Claude-SearchBot', '/')).toBe(true);
    // The wildcard group is left exactly as the owner wrote it.
    expect(isAllowed(rules, 'RandomScraper', '/')).toBe(false);
    expect(artifact.content).toContain('User-agent: *');
  });

  it('keeps comments and unrelated directives', () => {
    const current = [
      '# our rules',
      'User-agent: GPTBot',
      'Disallow: /',
      '',
      'Crawl-delay: 10',
    ].join('\n');

    const artifact = generateRobotsTxt({ current });

    expect(artifact.content).toContain('# our rules');
    expect(artifact.content).toContain('Crawl-delay: 10');
  });

  it('says there is nothing to change when AI crawlers are already allowed', () => {
    const current = ['User-agent: *', 'Allow: /', `Sitemap: ${SITEMAP}`].join('\n');

    const artifact = generateRobotsTxt({ current, sitemapUrl: SITEMAP });

    expect(artifact.changed).toBe(false);
    expect(artifact.notes.join(' ')).toMatch(/no site-wide ai crawler blocks/i);
  });

  it('adds the sitemap line only when it is missing', () => {
    const withSitemap = generateRobotsTxt({
      current: `User-agent: *\nAllow: /\nSitemap: ${SITEMAP}`,
      sitemapUrl: SITEMAP,
    });
    const withoutSitemap = generateRobotsTxt({
      current: 'User-agent: *\nAllow: /',
      sitemapUrl: SITEMAP,
    });

    expect(withSitemap.content.match(/Sitemap:/g)).toHaveLength(1);
    expect(withoutSitemap.content).toContain(`Sitemap: ${SITEMAP}`);
  });

  it('summarises what it changed without quoting the file', () => {
    const current = [
      'User-agent: OAI-SearchBot',
      'Disallow: /',
      '',
      'User-agent: *',
      'Disallow: /secret-path-123',
    ].join('\n');

    const artifact = generateRobotsTxt({ current, sitemapUrl: SITEMAP });

    expect(artifact.summary).toEqual([
      'Unblocks OAI-SearchBot',
      'Adds your sitemap',
      'Your other rules stay exactly as written',
    ]);
    expect(artifact.summary.join(' ')).not.toContain('secret-path-123');
  });

  it('summarises a brand new file', () => {
    const artifact = generateRobotsTxt({ current: null, sitemapUrl: SITEMAP });
    expect(artifact.summary).toEqual([
      'Creates a robots.txt that lets every crawler in',
      'Adds your sitemap',
    ]);
  });

  it('summarises a file that needs nothing', () => {
    const artifact = generateRobotsTxt({
      current: `User-agent: *\nAllow: /\n\nSitemap: ${SITEMAP}`,
      sitemapUrl: SITEMAP,
    });
    expect(artifact.changed).toBe(false);
    expect(artifact.summary).toEqual(['No site-wide AI crawler blocks to remove.']);
    expect(artifact.notes).toEqual(['No site-wide AI crawler blocks to remove.']);
  });

  it('names at most five crawlers and counts the rest', () => {
    const artifact = generateRobotsTxt({ current: 'User-agent: *\nDisallow: /' });
    expect(artifact.summary[0]).toBe(
      'Unblocks OAI-SearchBot, ChatGPT-User, PerplexityBot, Perplexity-User, Claude-SearchBot and 1 more AI crawler',
    );
  });

  it('unblocks extra crawlers passed in by the caller', () => {
    const artifact = generateRobotsTxt({
      current: 'User-agent: anthropic-ai\nDisallow: /',
      bots: ['GPTBot', 'anthropic-ai'],
    });
    expect(isAllowed(parseRobots(artifact.content), 'anthropic-ai', '/')).toBe(true);
    expect(artifact.summary[0]).toBe('Unblocks anthropic-ai');
  });
});

describe('generateRobotsTxt: crawlers in shared groups and path-scoped blocks', () => {
  const PATHS = [
    '/',
    '/blog/',
    '/blog/post',
    '/blog/other',
    '/page',
    '/private/x',
    '/account/settings',
  ];

  /** What a non-AI crawler may read must never change. */
  function expectSameAccess(before: string, after: string, agents: string[]) {
    const a = parseRobots(before);
    const b = parseRobots(after);
    for (const agent of agents) {
      for (const path of PATHS) {
        expect(isAllowed(b, agent, path), `${agent} ${path}`).toBe(isAllowed(a, agent, path));
      }
    }
  }

  it('moves an AI crawler out of a site-wide block it shares with another crawler', () => {
    const current = 'User-agent: OAI-SearchBot\nUser-agent: Googlebot\nDisallow: /';
    const artifact = generateRobotsTxt({ current });
    const rules = parseRobots(artifact.content);

    expect(isAllowed(rules, 'OAI-SearchBot', '/')).toBe(true);
    expect(artifact.summary[0]).toBe('Unblocks OAI-SearchBot');
    expectSameAccess(current, artifact.content, ['Googlebot', 'Bingbot']);
  });

  it('lets an AI crawler read the scanned page when a shared group blocks its section', () => {
    const current = 'User-agent: OAI-SearchBot\nUser-agent: Googlebot\nDisallow: /blog/';
    const artifact = generateRobotsTxt({ current, pagePath: '/blog/post' });
    const rules = parseRobots(artifact.content);

    expect(isAllowed(rules, 'OAI-SearchBot', '/blog/post')).toBe(true);
    expect(isAllowed(rules, 'OAI-SearchBot', '/blog/other')).toBe(false);
    expect(artifact.summary).toContain(
      'Lets OAI-SearchBot read this page. Their other blocked paths stay blocked.',
    );
    expectSameAccess(current, artifact.content, ['Googlebot', 'Bingbot']);
  });

  it('opens only the scanned page in an AI-only group with path-scoped blocks', () => {
    const current = 'User-agent: OAI-SearchBot\nDisallow: /blog/\nDisallow: /private/';
    const artifact = generateRobotsTxt({ current, pagePath: '/blog/post' });
    const rules = parseRobots(artifact.content);

    expect(artifact.changed).toBe(true);
    expect(artifact.content).toContain('Allow: /blog/post$');
    expect(isAllowed(rules, 'OAI-SearchBot', '/blog/post')).toBe(true);
    expect(isAllowed(rules, 'OAI-SearchBot', '/blog/other')).toBe(false);
    expect(isAllowed(rules, 'OAI-SearchBot', '/private/x')).toBe(false);
    expectSameAccess(current, artifact.content, ['Googlebot', 'Bingbot']);
  });

  it('leaves a path blocked for every crawler alone', () => {
    const current = 'User-agent: *\nDisallow: /account/';
    const artifact = generateRobotsTxt({ current, pagePath: '/account/settings' });

    expect(artifact.changed).toBe(false);
    expect(isAllowed(parseRobots(artifact.content), 'GPTBot', '/account/settings')).toBe(false);
  });

  it('writes the page rule for a file with 700 wildcard rules', () => {
    const rules = 'Disallow: /*a*b\n'.repeat(700);
    const current = `User-agent: OAI-SearchBot\n${rules}Disallow: /a\n`;
    const [pagePath] = longPaths(1);
    const artifact = generateRobotsTxt({ current, pagePath });
    expect(artifact.content).toContain(`Allow: ${pagePath}$`);
  });

  it('writes no page rule when the rules take too long to check', () => {
    const rules = 'Disallow: /*a*b\n'.repeat(12_000);
    const current = `User-agent: OAI-SearchBot\n${rules}Disallow: /a\n\nUser-agent: ChatGPT-User\nDisallow: /`;
    const artifact = generateRobotsTxt({ current, pagePath: longPaths(1)[0] });
    expect(artifact.content).not.toContain('Allow: /a');
    expect(artifact.summary[0]).toBe('Unblocks ChatGPT-User');
    expect(artifact.summary.join(' ')).not.toContain('read this page');
  });

  it('does not write a page rule for a path robots.txt would read as a pattern', () => {
    const current = 'User-agent: GPTBot\nDisallow: /a';
    const artifact = generateRobotsTxt({ current, pagePath: '/a*b' });
    expect(artifact.content).not.toContain('Allow: /a*b');
  });

  // Groups as RFC 9309 and Google read them: only an allow/disallow rule ends a
  // run of user-agent lines. Reading Sitemap or Crawl-delay as a boundary
  // used to open the whole site to Googlebot in the first case.
  it('never opens a site-wide block to a crawler listed above a Sitemap line', () => {
    const current =
      'User-agent: Googlebot\nSitemap: https://example.com/sitemap.xml\nUser-agent: GPTBot\nDisallow: /';
    const artifact = generateRobotsTxt({ current });
    // Parsers disagree on this group's edges, so it is left for the owner.
    expect(artifact.content).toBe(current);
    expectSameAccess(current, artifact.content, ['Googlebot', 'Bingbot']);
  });

  it('never opens the page to a crawler listed above a Crawl-delay line', () => {
    const current = 'User-agent: bingbot\nCrawl-delay: 10\n\nUser-agent: GPTBot\nDisallow: /blog/';
    const artifact = generateRobotsTxt({ current, pagePath: '/blog/' });
    expect(artifact.content).toBe(current);
    expectSameAccess(current, artifact.content, ['bingbot', 'Googlebot']);
  });

  it('treats the user-agent spellings Google accepts as other crawlers in the group', () => {
    for (const current of [
      'Useragent: Googlebot\nUser-agent: OAI-SearchBot\nDisallow: /page',
      'User-agent Googlebot\nUser-agent: OAI-SearchBot\nDisallow: /',
    ]) {
      const artifact = generateRobotsTxt({ current, pagePath: '/page' });
      expect(isAllowed(parseRobots(artifact.content), 'OAI-SearchBot', '/page')).toBe(true);
      expectSameAccess(current, artifact.content, ['Googlebot']);
    }
  });

  // Parsers disagree on where these groups end. Google reads `Dissallow:` and
  // a colon-less `Disallow /x` as rules; npm robots-parser ends a run of
  // user-agent lines at a blank line or any other record. Moving a user-agent
  // line out of such a group could hand its rules to another crawler, so the
  // file is left as written for the owner to review.
  it('leaves a shared group alone when parsers could read its edges differently', () => {
    for (const current of [
      'User-agent: Googlebot\nDissallow: /private\nUser-agent: GPTBot\nDisallow: /',
      'User-agent: Googlebot\nDisallow /private\nUser-agent: GPTBot\nDisallow: /',
      'User-agent: bingbot\nCrawl-delay: 10\n\nUser-agent: GPTBot\nDisallow: /',
      'User-agent: bingbot\nDisallow: /private\n\nUser-agent: bingbot\nCrawl-delay: 1\nUser-agent: GPTBot\nAllow: /private/page\nDisallow: /secret',
    ]) {
      const artifact = generateRobotsTxt({ current, pagePath: '/secret' });
      expect(artifact.content, current).toBe(current);
      expect(artifact.changed, current).toBe(false);
    }
  });

  it('still splits a group whose user-agent lines are separated only by comments', () => {
    const current = 'User-agent: Googlebot\n# AI\nUser-agent: OAI-SearchBot\nDisallow: /';
    const artifact = generateRobotsTxt({ current });
    expect(isAllowed(parseRobots(artifact.content), 'OAI-SearchBot', '/')).toBe(true);
    expectSameAccess(current, artifact.content, ['Googlebot']);
  });

  it('names a crawler moved out of two shared groups once', () => {
    const current =
      'User-agent: GPTBot\nUser-agent: Googlebot\nDisallow: /a/\n\nUser-agent: GPTBot\nUser-agent: Bingbot\nDisallow: /a/b';
    const artifact = generateRobotsTxt({ current, pagePath: '/a/b' });
    expect(artifact.notes.join(' ')).not.toContain('GPTBot, GPTBot');
    expectSameAccess(current, artifact.content, ['Googlebot', 'Bingbot']);
  });

  it('adds the page rule only where it is needed', () => {
    const current =
      'User-agent: OAI-SearchBot\nDisallow: /blog/\n\nUser-agent: OAI-SearchBot\nDisallow: /x';
    const artifact = generateRobotsTxt({ current, pagePath: '/blog/p' });
    expect(artifact.content.match(/Allow: \/blog\/p\$/g)).toHaveLength(1);
  });

  it('does not split a shared group when no page is given and nothing is blocked site-wide', () => {
    const current = 'User-agent: GPTBot\nUser-agent: Googlebot\nDisallow: /blog/';
    const artifact = generateRobotsTxt({ current });
    expect(artifact.content).toBe(current);
    expect(artifact.changed).toBe(false);
  });
});

describe('generateLlmsTxt', () => {
  const sections = [
    {
      title: 'Docs',
      links: [
        { name: 'Getting started', url: 'https://example.com/docs/start', notes: 'How to begin' },
        { name: 'API reference', url: 'https://example.com/docs/api', notes: null },
      ],
    },
  ];

  it('produces a file our own conformance check accepts', () => {
    const artifact = generateLlmsTxt({
      siteName: 'Example',
      summary: 'Example sells widgets to developers.',
      sections,
    });

    const conformance = evaluateConformance(parseLlmsTxt(artifact.content));
    expect(conformance.level).not.toBe('malformed');
    expect(artifact.filename).toBe('llms.txt');
    expect(artifact.content.startsWith('# Example')).toBe(true);
    expect(artifact.content).toContain(
      '- [Getting started](https://example.com/docs/start): How to begin',
    );
  });

  it('marks a missing summary as something a person must write, never invents one', () => {
    const artifact = generateLlmsTxt({ siteName: 'Example', summary: null, sections });

    expect(artifact.content).toMatch(/> TODO/);
    expect(artifact.notes.join(' ')).toMatch(/summary/i);
    expect(artifact.needsHumanInput).toBe(true);
  });

  it('carries site text, and says so', () => {
    const artifact = generateLlmsTxt({
      siteName: 'Example',
      summary: 'Example sells widgets.',
      sections,
    });
    expect(artifact.containsSiteText).toBe(true);
  });

  it('refuses to pad a site with no pages', () => {
    const artifact = generateLlmsTxt({ siteName: 'Example', summary: null, sections: [] });

    expect(artifact.needsHumanInput).toBe(true);
    expect(artifact.notes.join(' ')).toMatch(/no pages/i);
  });
});

describe('generateJsonLd', () => {
  it('emits a script block with the fields we actually measured', () => {
    const artifact = generateJsonLd({
      type: 'Article',
      url: 'https://example.com/post',
      fields: { headline: 'How widgets work', datePublished: '2026-09-01' },
      requiredProps: ['headline', 'datePublished', 'dateModified', 'author'],
    });

    expect(artifact.content).toContain('<script type="application/ld+json">');
    expect(artifact.content).toContain('"@type": "Article"');
    expect(artifact.content).toContain('"headline": "How widgets work"');
    expect(artifact.content).toContain('"datePublished": "2026-09-01"');
  });

  it('leaves what it does not know as TODO instead of guessing', () => {
    const artifact = generateJsonLd({
      type: 'Article',
      url: 'https://example.com/post',
      fields: { headline: 'How widgets work' },
      requiredProps: ['headline', 'author', 'dateModified'],
    });

    expect(artifact.content).toContain('TODO');
    expect(artifact.needsHumanInput).toBe(true);
    expect(artifact.notes.join(' ')).toMatch(/author/);
    // A date is a fact about the page; never fabricate one.
    expect(artifact.content).not.toMatch(/"dateModified": "20\d\d-\d\d-\d\dT/);
  });

  it('escapes site text so the block cannot break out of the script tag', () => {
    const artifact = generateJsonLd({
      type: 'Article',
      url: 'https://example.com/post',
      fields: { headline: 'Widgets </script><script>alert(1)</script>' },
      requiredProps: ['headline'],
    });

    expect(artifact.content).not.toContain('</script><script>');
    expect(artifact.containsSiteText).toBe(true);
  });

  it('produces parseable JSON', () => {
    const artifact = generateJsonLd({
      type: 'WebPage',
      url: 'https://example.com/',
      fields: { name: 'Example' },
      requiredProps: ['name'],
    });

    const json = artifact.content
      .replace('<script type="application/ld+json">', '')
      .replace('</script>', '');
    expect(() => JSON.parse(json)).not.toThrow();
  });

  it('summarises by field name and never quotes the page', () => {
    const artifact = generateJsonLd({
      type: 'Article',
      url: 'https://example.com/post',
      fields: { headline: 'Unmistakable Widget Headline', author: 'Zelda Quixote-Marsh' },
      requiredProps: ['headline', 'author', 'dateModified'],
    });

    expect(artifact.summary).toEqual([
      'Adds Article markup with headline, author',
      '1 field left for you: dateModified',
    ]);
    const text = artifact.summary.join(' ');
    expect(text).not.toContain('Unmistakable');
    expect(text).not.toContain('Zelda');
  });

  it('says there is nothing to change when the page already has complete markup', () => {
    const artifact = generateJsonLd({
      type: 'Article',
      url: 'https://example.com/post',
      fields: { headline: 'How widgets work' },
      requiredProps: ['headline', 'author'],
      existing: { types: ['Article', 'BreadcrumbList'], missingProps: [] },
    });

    expect(artifact.changed).toBe(false);
    expect(artifact.needsHumanInput).toBe(false);
    expect(artifact.summary).toEqual([
      'This page already has complete Article markup. Nothing to change.',
    ]);
  });

  it('still changes when the page has the type but is missing properties', () => {
    const artifact = generateJsonLd({
      type: 'Article',
      url: 'https://example.com/post',
      fields: {},
      requiredProps: ['headline'],
      existing: { types: ['Article'], missingProps: ['image'] },
    });
    expect(artifact.changed).toBe(true);
    expect(artifact.summary[0]).toBe('Adds Article markup');
  });
});

describe('generateLlmsTxt - summaries', () => {
  it('summarises page and section counts without quoting titles', () => {
    const artifact = generateLlmsTxt({
      siteName: 'example.com',
      summary: null,
      sections: [
        {
          title: 'documentation',
          links: [{ name: 'Secret Title 42', url: 'https://example.com/a' }],
        },
        { title: 'commercial', links: [{ name: 'Pricing', url: 'https://example.com/p' }] },
      ],
    });
    expect(artifact.summary).toEqual([
      'Lists 2 pages in 2 sections',
      'One line left for you: a sentence about what the site is',
    ]);
    expect(artifact.summary.join(' ')).not.toContain('Secret Title 42');
  });

  it('summarises an empty site honestly', () => {
    const artifact = generateLlmsTxt({ siteName: 'example.com', summary: 'A site.', sections: [] });
    expect(artifact.summary).toEqual(['No pages yet. Run a site analysis to list them.']);
  });
});

describe('generateRobotsTxt with a content signal', () => {
  const LINE = `Content-Signal: ${DEFAULT_CONTENT_SIGNAL}`;

  it('declares the signal in a new file', () => {
    const a = generateRobotsTxt({ current: null, contentSignal: DEFAULT_CONTENT_SIGNAL });
    expect(a.content).toBe(
      `# Allow AI crawlers to read the site.\nUser-agent: *\n${LINE}\nAllow: /\n`,
    );
    expect(a.summary).toContain('Declares AI usage preferences (Content-Signal)');
  });

  it('changes only the signal when nothing is blocked', () => {
    const a = generateRobotsTxt({
      current: 'User-agent: *\nDisallow: /admin\n',
      contentSignal: DEFAULT_CONTENT_SIGNAL,
    });
    expect(a.content).toBe(`User-agent: *\nDisallow: /admin\n${LINE}\n`);
    expect(a.changed).toBe(true);
    expect(a.accessChanged).toBe(false);
    expect(a.summary).toEqual([
      'Adds AI usage preferences (Content-Signal) to 1 group',
      'Your other rules stay exactly as written',
    ]);
  });

  it('adds the signal to the AI groups it creates', () => {
    const a = generateRobotsTxt({
      current: 'User-agent: *\nDisallow: /\n',
      bots: ['GPTBot'],
      contentSignal: DEFAULT_CONTENT_SIGNAL,
    });
    expect(a.content).toContain(`User-agent: GPTBot\nAllow: /\n${LINE}`);
    expect(a.accessChanged).toBe(true);
  });

  it('leaves Content-Signal lines alone without the option', () => {
    const current = 'User-agent: *\nContent-Signals: ai-train=no\nAllow: /\n';
    expect(generateRobotsTxt({ current }).content).toBe(current);
  });

  it("copies the owner's signal into a group it splits off", () => {
    const a = generateRobotsTxt({
      current:
        'User-agent: GPTBot\nUser-agent: Googlebot\nContent-Signal: ai-train=yes\nDisallow: /\n',
      bots: ['GPTBot'],
    });
    expect(a.content).toBe(
      'User-agent: Googlebot\nContent-Signal: ai-train=yes\nDisallow: /\n\nUser-agent: GPTBot\nAllow: /\nContent-Signal: ai-train=yes\n',
    );
  });
});

describe('generateRobotsTxt review fixes', () => {
  it('drops a leading byte order mark before it can move mid-file', () => {
    const a = generateRobotsTxt({
      current: '﻿User-agent: GPTBot\nUser-agent: Googlebot\nDisallow: /\n',
      bots: ['GPTBot'],
    });
    expect(a.content).not.toContain('﻿');
  });

  it('keeps a signal below the rules with the crawlers that stay in the shared group', () => {
    const a = generateRobotsTxt({
      current:
        'User-agent: GPTBot\nUser-agent: Googlebot\nDisallow: /\nContent-Signal: ai-train=no\n',
      bots: ['GPTBot'],
    });
    expect(a.content).toBe(
      'User-agent: Googlebot\nDisallow: /\nContent-Signal: ai-train=no\n\nUser-agent: GPTBot\nAllow: /\nContent-Signal: ai-train=no\n',
    );
  });
});

// Blocking a training crawler (GPTBot, ClaudeBot) is a choice about training.
// The fix file must not undo it: it only opens the site to the AI search bots.
describe('generateRobotsTxt keeps training crawlers as the owner set them', () => {
  it('leaves a GPTBot and ClaudeBot block in place', () => {
    const current =
      'User-agent: GPTBot\nDisallow: /\n\nUser-agent: ClaudeBot\nDisallow: /\n\nUser-agent: *\nAllow: /\n';
    const artifact = generateRobotsTxt({ current });
    const rules = parseRobots(artifact.content);
    expect(isAllowed(rules, 'GPTBot', '/')).toBe(false);
    expect(isAllowed(rules, 'ClaudeBot', '/')).toBe(false);
    expect(artifact.accessChanged).toBe(false);
  });

  it('opens a fully blocked site to the search bots only', () => {
    const artifact = generateRobotsTxt({ current: 'User-agent: *\nDisallow: /\n' });
    const rules = parseRobots(artifact.content);
    expect(isAllowed(rules, 'OAI-SearchBot', '/')).toBe(true);
    expect(isAllowed(rules, 'Claude-SearchBot', '/')).toBe(true);
    expect(isAllowed(rules, 'GPTBot', '/')).toBe(false);
  });
});
