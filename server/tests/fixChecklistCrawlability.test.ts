import { describe, it, expect } from 'vitest';
import { generateCrawlabilityItems } from '@shared/fixChecklist';

/**
 * The crawlability checklist is what the user is told to go and fix, so an
 * item naming the wrong subsystem costs them a wasted investigation. These
 * tests pin the mapping from analysis result to advice.
 */

const BASE = {
  httpsAnalysis: { status: 'Pass' },
  ttfbMs: 120,
  sitemapAnalysis: { isAccessibleAndValid: true, status: 'Pass' },
  aiDirectives: { noai: false, noimageai: false, noindex: false },
  paywallDetection: { detected: false },
  wafAnalysis: { status: 'Pass', blockedUserAgents: [] },
  robotsAnalysis: { status: 'Pass', blockedGenerativeAgents: [] },
  gate: { triggered: false, level: null, cap: 100, reason: null },
};

const items = (crawl: Record<string, unknown>, det: Record<string, unknown> = {}) =>
  generateCrawlabilityItems({ deterministicData: det }, { ...BASE, ...crawl });

const metrics = (crawl: Record<string, unknown>) => items(crawl).map((i) => i.metric);

// ── Firewall vs robots.txt ──────────────────────────────────────────────────

describe('a robots.txt block is not reported as a firewall block', () => {
  it('does not raise a Firewall item when robots.txt blocks some AI agents', () => {
    // The gate reason contains the word "blocks", which a substring test read
    // as a firewall problem — sending the user to a WAF that is not involved.
    const found = items({
      robotsAnalysis: { status: 'Warn', blockedGenerativeAgents: ['PerplexityBot'] },
      gate: {
        triggered: true,
        level: 'major',
        cap: 50,
        reason: 'robots.txt blocks some AI agents: PerplexityBot',
      },
    });
    expect(found.map((i) => i.metric)).not.toContain('Firewall');
    expect(found.map((i) => i.metric)).toContain('AI Access Rules');
  });

  it('does not raise a Firewall item when robots.txt blocks every crawler', () => {
    const found = items({
      robotsAnalysis: { status: 'Fail', blockedGenerativeAgents: ['GPTBot', 'ClaudeBot'] },
      gate: { triggered: true, level: 'fatal', cap: 10, reason: 'robots.txt blocks all crawlers' },
    });
    expect(found.map((i) => i.metric)).not.toContain('Firewall');
  });

  it('raises exactly one item for one robots.txt cause', () => {
    const found = items({
      robotsAnalysis: { status: 'Warn', blockedGenerativeAgents: ['PerplexityBot'] },
      gate: {
        triggered: true,
        level: 'major',
        cap: 50,
        reason: 'robots.txt blocks some AI agents: CCBot',
      },
    });
    expect(found.filter((i) => i.metric === 'AI Access Rules')).toHaveLength(1);
    expect(found.filter((i) => i.metric === 'Firewall')).toHaveLength(0);
  });
});

describe('a real firewall block is still reported', () => {
  it('raises a critical Firewall item when the WAF check fails', () => {
    const found = items({
      wafAnalysis: { status: 'Fail', blockedUserAgents: ['GPTBot', 'ClaudeBot'] },
      gate: { triggered: true, level: 'fatal', cap: 10, reason: 'WAF blocks all tested AI bots' },
    });
    const waf = found.find((i) => i.metric === 'Firewall');
    expect(waf).toBeDefined();
    expect(waf?.severity).toBe('critical');
    expect(waf?.problem).toContain('GPTBot');
  });

  it('raises a lower-severity Firewall item when only some bots are turned away', () => {
    const waf = items({
      wafAnalysis: { status: 'Warn', blockedUserAgents: ['ClaudeBot'] },
    }).find((i) => i.metric === 'Firewall');
    expect(waf).toBeDefined();
    expect(waf?.severity).toBe('high');
    expect(waf?.problem).toContain('ClaudeBot');
  });

  it('raises both items when a firewall and robots.txt are each blocking', () => {
    const found = metrics({
      wafAnalysis: { status: 'Fail', blockedUserAgents: ['GPTBot'] },
      robotsAnalysis: { status: 'Warn', blockedGenerativeAgents: ['PerplexityBot'] },
    });
    expect(found).toContain('Firewall');
    expect(found).toContain('AI Access Rules');
  });

  it('raises no Firewall item on a clean page', () => {
    expect(metrics({})).not.toContain('Firewall');
  });
});

// ── Unknown is not the same as missing ──────────────────────────────────────

describe('a sitemap that could not be fetched is not reported as absent', () => {
  it('says the check did not complete rather than "no sitemap found"', () => {
    const item = items({
      sitemapAnalysis: {
        isAccessibleAndValid: false,
        status: 'Warn',
        sitemapUrl: 'https://example.com/sitemap.xml',
        message: 'Could not reach the sitemap to check it.',
      },
    }).find((i) => i.metric === 'Site Map');
    expect(item).toBeDefined();
    expect(item?.problem).not.toMatch(/no valid xml sitemap found/i);
    expect(item?.problem.toLowerCase()).toMatch(/could not|couldn't|unable/);
  });

  it('still reports a genuinely absent sitemap as absent', () => {
    const item = items({
      sitemapAnalysis: { isAccessibleAndValid: false, status: 'Fail', sitemapUrl: null },
    }).find((i) => i.metric === 'Site Map');
    expect(item?.problem).toMatch(/no valid xml sitemap found/i);
  });

  it('raises nothing when the sitemap is fine', () => {
    expect(metrics({})).not.toContain('Site Map');
  });
});

// ── Response time wording ───────────────────────────────────────────────────

describe('the response-time item describes what was measured', () => {
  it('does not call the measurement TTFB', () => {
    // The number includes TLS for the final hop, so calling it "time to first
    // byte" invited a comparison the site owner cannot reproduce.
    const item = items({ ttfbMs: 900 }).find((i) => i.metric === 'Loading Speed');
    expect(item).toBeDefined();
    expect(item?.problem).not.toMatch(/\bTTFB\b/);
    expect(item?.problem).toContain('900');
  });

  it('raises nothing for a fast response', () => {
    expect(metrics({ ttfbMs: 120 })).not.toContain('Loading Speed');
  });

  it('scales severity with the measurement', () => {
    const sev = (ms: number) =>
      items({ ttfbMs: ms }).find((i) => i.metric === 'Loading Speed')?.severity;
    expect(sev(700)).toBe('low');
    expect(sev(1200)).toBe('medium');
    expect(sev(2500)).toBe('high');
  });
});

// ── Extractable content ─────────────────────────────────────────────────────

describe('extractable content', () => {
  const extractable = (percent: number | null) => ({
    extractableContent: {
      percent,
      extractorWords: 115,
      mainTextWords: 1303,
      scoredOn: 'main-text',
    },
  });
  const item = (percent: number | null) =>
    items({}, extractable(percent)).find((i) => i.metric === 'Extractable Content');

  it('raises a high crawlability item when AI extractors keep under 20% of the main text', () => {
    const found = item(9);
    expect(found).toMatchObject({ severity: 'high', category: 'crawlability' });
    // The numbers the reader needs: how much was kept, out of how much.
    expect(found?.problem).toContain('115');
    expect(found?.problem).toContain('1,303');
    expect(found?.problem).toContain('9%');
  });

  it('raises nothing at 20% or more', () => {
    expect(item(20)).toBeUndefined();
  });

  it('raises nothing when it was not measured', () => {
    expect(item(null)).toBeUndefined();
    expect(metrics({})).not.toContain('Extractable Content');
  });

  it('raises nothing for a stored report that no AI extractor read', () => {
    const found = items({}, { ...extractable(9), extraction_method: 'basic-fallback' });
    expect(found.map((i) => i.metric)).not.toContain('Extractable Content');
  });
});

// ── How bad a robots.txt block is ───────────────────────────────────────────

describe('the robots.txt item', () => {
  const ALL = [
    'GPTBot',
    'ChatGPT-User',
    'OAI-SearchBot',
    'ClaudeBot',
    'anthropic-ai',
    'PerplexityBot',
    'Google-Extended',
    'CCBot',
  ];

  it('is critical and says so when every AI agent is blocked (the page is capped at 10)', () => {
    const [item] = items({
      robotsAnalysis: { status: 'Fail', blockedGenerativeAgents: ALL },
    }).filter((i) => i.metric === 'AI Access Rules');

    expect(item.severity).toBe('critical');
    expect(item.problem).toBe(
      `8 of 8 AI agents we check are blocked in robots.txt: ${ALL.join(', ')}.`,
    );
  });

  it('stays high, with the count, when only some are blocked', () => {
    const [item] = items({
      robotsAnalysis: { status: 'Warn', blockedGenerativeAgents: ['GPTBot', 'OAI-SearchBot'] },
    }).filter((i) => i.metric === 'AI Access Rules');

    expect(item.severity).toBe('high');
    expect(item.problem).toBe(
      '2 of 8 AI agents we check are blocked in robots.txt: GPTBot, OAI-SearchBot.',
    );
    // An old report names both kinds. Only the search bots are a problem to fix.
    expect(item.fix).toBe('Allow these AI search bots in robots.txt: OAI-SearchBot.');
  });

  it('is absent when an old report names training crawlers only', () => {
    const found = metrics({
      robotsAnalysis: { status: 'Warn', blockedGenerativeAgents: ['GPTBot', 'CCBot'] },
    });
    expect(found).not.toContain('AI Access Rules');
  });
});

describe('a sitemap declared in robots.txt that does not load', () => {
  it('points at the declared URL instead of telling the owner to create one', () => {
    const [item] = items({
      sitemapAnalysis: {
        status: 'Fail',
        isAccessibleAndValid: false,
        declared: true,
        sitemapUrl: 'https://en.wikipedia.org/w/rest.php/site/v1/sitemap/0',
      },
    }).filter((i) => i.metric === 'Site Map');

    expect(item.problem).toBe(
      'Your robots.txt points to a sitemap at https://en.wikipedia.org/w/rest.php/site/v1/sitemap/0, but it did not load for our crawler.',
    );
    expect(item.fix).not.toMatch(/create/i);
  });
});

describe('AI usage preferences', () => {
  const det = (issues: unknown[]) => ({
    agent_readiness_analysis: {
      aiUsagePreferences: { status: 'not_detected', details: { issues } },
    },
  });

  it('adds a low item when robots.txt declares no preferences', () => {
    const found = items({}, det([{ code: 'missing', severity: 'warn' }]));
    expect(found.find((i) => i.metric === 'AI Usage Preferences')).toMatchObject({
      severity: 'low',
      category: 'crawlability',
    });
  });

  it('adds one high item for a signal that changes crawler access', () => {
    const found = items({}, det([{ code: 'between_agents', severity: 'error', line: 2 }]));
    const problems = found.filter((i) => i.metric === 'Content Signal Problems');
    expect(problems).toHaveLength(1);
    expect(problems[0].severity).toBe('high');
  });

  it('adds nothing for a report from before this check', () => {
    expect(metrics({})).not.toContain('AI Usage Preferences');
    expect(metrics({})).not.toContain('Content Signal Problems');
  });
});

describe('the firewall item, when the check used crawler names from our own server', () => {
  const firewall = (wafAnalysis: Record<string, unknown>) =>
    items({ wafAnalysis }).find((i) => i.metric === 'Firewall');

  it('asks the owner to check, at medium severity, and does not claim a block', () => {
    const item = firewall({
      status: 'Warn',
      blockedUserAgents: ['OAI-SearchBot', 'PerplexityBot'],
      unverifiedUserAgents: [],
      verified: false,
    });
    expect(item?.severity).toBe('medium');
    expect(item?.problem).toBe(
      'Your site refused OAI-SearchBot, PerplexityBot when we sent those names from our server.',
    );
    expect(item?.fix).toMatch(/real crawler may still get through/);
    expect(item?.fix).toMatch(/AI bot settings/);
  });

  it('uses the singular for one refused name', () => {
    const item = firewall({ status: 'Warn', blockedUserAgents: ['ChatGPT-User'], verified: false });
    expect(item?.problem).toBe(
      'Your site refused ChatGPT-User when we sent that name from our server.',
    );
  });

  it('asks for nothing when the check could not be done', () => {
    const item = firewall({
      status: 'Warn',
      blockedUserAgents: [],
      unverifiedUserAgents: ['OAI-SearchBot', 'ChatGPT-User', 'PerplexityBot'],
      verified: false,
    });
    expect(item).toBeUndefined();
  });

  it('keeps the old critical item on a report from before the change', () => {
    const item = firewall({
      status: 'Fail',
      blockedUserAgents: ['PerplexityBot', 'GPTBot', 'ClaudeBot'],
    });
    expect(item?.severity).toBe('critical');
    expect(item?.problem).toBe('Your firewall is turning away PerplexityBot, GPTBot, ClaudeBot.');
  });
});

describe('the firewall item, when the site refused our own crawler', () => {
  it('is critical, and is the only firewall item', () => {
    const found = items({
      botRefusal: { status: 403 },
      wafAnalysis: { status: 'Warn', blockedUserAgents: ['OAI-SearchBot'], verified: false },
    }).filter((i) => i.metric === 'Firewall');
    expect(found.length).toBe(1);
    expect(found[0].severity).toBe('critical');
    expect(found[0].problem).toBe(
      'Your site refused our crawler (HTTP 403) and served the same page to a browser name.',
    );
    expect(found[0].fix).toMatch(/A crawler that your site does not know gets no page/);
  });
});

// ── A page that replaces its content with JavaScript ────────────────────────

describe('a page that replaces its content with JavaScript', () => {
  // aibusinesssummit.com, 2026-11-29: crawlers read old event bios that
  // visitors never see; visitors see a sales page missing from the raw HTML.
  const gap = { missingPercent: 84, detectedFramework: 'Vue/Nuxt' };

  it('says crawlers read content visitors never see', () => {
    const [item] = items(
      {},
      { jsVisibilityGap: { ...gap, contentReplaced: { rawWords: 979, hiddenWords: 931 } } },
    ).filter((i) => i.metric === 'JavaScript Rendering Gap');

    expect(item.severity).toBe('critical');
    expect(item.problem).toContain('replaces its content with JavaScript');
    expect(item.problem).toContain('931 words');
    expect(item.problem).toContain('84%');
    expect(item.fix).toContain('raw HTML');
  });

  it('keeps the usual wording for an ordinary JavaScript gap', () => {
    const [item] = items({}, { jsVisibilityGap: { ...gap, contentReplaced: null } }).filter(
      (i) => i.metric === 'JavaScript Rendering Gap',
    );

    expect(item.problem).toContain('84% of content is missing from the raw HTML');
    expect(item.problem).not.toContain('replaces');
  });
});

describe('the image item', () => {
  const imageItem = (scoringVersion: number, alt_text_coverage: number, image_count: number) =>
    items(
      { altTextScore: 0, scoringVersion },
      { structural_analysis: { multimedia_analysis: { alt_text_coverage, image_count } } },
    ).find((item) => item.metric === 'Image Descriptions');

  it('says what the check counts, with the real number of images', () => {
    expect(imageItem(10, (227 / 400) * 100, 400)?.problem).toBe(
      'Only 57% of images have alt text or are correctly marked as decorative (227 of 400 images).',
    );
  });

  it('keeps the words of a report from before an empty alt text counted', () => {
    expect(imageItem(9, 50, 4)?.problem).toBe('Only 50% of images have alt text (2 of 4 images).');
  });

  it('reads a coverage of 1 as 1%, not as 100%', () => {
    expect(imageItem(10, 1, 100)?.problem).toContain('Only 1% of images');
  });
});
