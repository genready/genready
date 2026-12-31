/**
 * Guards the help center against the two ways it has broken silently:
 *
 *   1. An article with no category. /help used to list hardcoded slugs, so an
 *      article nobody added to the list was live but unreachable from the
 *      index. Categories are now data; this keeps the version-controlled set
 *      fully categorised.
 *   2. A link to a help article that does not exist. The report's help drawer
 *      linked nine Agent Readiness metrics to slugs that were never published,
 *      and every "Read full article" click on them was a 404.
 *
 * The seed definitions are the source of truth for help content (see
 * scripts/help-content-drift.ts, which checks production against them), so a
 * slug is "real" here when it is defined there.
 */
import { readFileSync, readdirSync, statSync } from 'fs';
import { join, relative } from 'path';
import { allArticles } from '../scripts/seed-data/help-articles';
import { metricHelpContent } from '../client/src/lib/metric-help';
import { COPY as BOT_COPY, GROUP_TITLES } from '../client/src/lib/ai-bots';
import { COPY, OFFER_COPY } from '../client/src/lib/ai-visibility';
import { IP_LIST_URLS } from '../server/services/aiBots/ipLists';
import { AI_BOT_CATALOG } from './aiBots';
import { isHelpCategoryId } from './helpCategories';
import { HELP_SEARCH_ALIASES } from './helpSearch';

const ROOT = join(__dirname, '..');
const seedSlugs = new Set(allArticles.map((a) => a.slug));

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

describe('help article definitions', () => {
  it('gives every article a known help category', () => {
    // scripts/ is outside tsc's include, so the SeedArticle type alone does
    // not enforce this in CI. This test does.
    const uncategorised = allArticles
      .filter((a) => !isHelpCategoryId(a.helpCategory))
      .map((a) => `${a.slug} (${String(a.helpCategory)})`);
    expect(uncategorised).toEqual([]);
  });

  it('has unique slugs and metric keys', () => {
    const dupes = (values: string[]) => values.filter((v, i) => values.indexOf(v) !== i);
    expect(dupes(allArticles.map((a) => a.slug))).toEqual([]);
    expect(dupes(allArticles.map((a) => a.metricKey))).toEqual([]);
  });

  it('orders articles unambiguously within each category', () => {
    const seen = new Map<string, string>();
    const clashes: string[] = [];
    for (const a of allArticles) {
      const key = `${a.helpCategory}:${a.helpOrder}`;
      const other = seen.get(key);
      if (other) clashes.push(`${a.slug} and ${other} share ${key}`);
      seen.set(key, a.slug);
    }
    expect(clashes).toEqual([]);
  });
});

describe('links into the help center', () => {
  it('points every help drawer "Read full article" link at a defined article', () => {
    const dead = Object.entries(metricHelpContent)
      .filter(([, help]) => help.helpSlug && !seedSlugs.has(help.helpSlug))
      .map(([metric, help]) => `${metric} -> /help/${help.helpSlug}`);
    expect(dead).toEqual([]);
  });

  it('keys every search alias to a defined article', () => {
    const orphaned = Object.keys(HELP_SEARCH_ALIASES).filter((slug) => !seedSlugs.has(slug));
    expect(orphaned).toEqual([]);
  });

  it('points every hardcoded /help/<slug> link in the client at a defined article', () => {
    const dead: string[] = [];
    for (const file of sourceFiles(join(ROOT, 'client', 'src'))) {
      const text = readFileSync(file, 'utf8');
      for (const match of text.matchAll(/["'`]\/help\/([a-z0-9-]+)["'`#?]/g)) {
        if (!seedSlugs.has(match[1])) dead.push(`${relative(ROOT, file)}: /help/${match[1]}`);
      }
    }
    expect(dead).toEqual([]);
  });
});

// Built from the code point, so no em dash literal is in this file for the pre-commit fixer to rewrite.
const hasEmDash = (text: string) => text.includes(String.fromCharCode(0x2014));

describe('Connect Google Search Console article', () => {
  const article = allArticles.find((a) => a.slug === 'connect-google-search-console');
  const text = article?.content ?? '';

  it('is in the Using GenReady category', () => {
    expect(article?.title).toBe('Connect Google Search Console');
    expect(article?.helpCategory).toBe('using-genready');
  });

  it('covers connect, plans, verification, disconnect and the error messages', () => {
    for (const part of [
      'Connect Google Search Console</strong>',
      'Google AI impressions',
      'Owner',
      'Disconnect</strong>',
      'Google Search Console is not configured.',
      'Could not load Google data. Try again later.',
    ]) {
      expect(text).toContain(part);
    }
  });

  it('does not list web clicks in the Free row', () => {
    const free = text.slice(text.indexOf('<tr><td>Free</td>'), text.indexOf('<tr><td>Paid</td>'));
    expect(free).toContain('Google AI impressions and Google AI clicks');
    expect(free).not.toContain('web clicks');
  });

  it('detects an em dash', () => {
    expect(hasEmDash(`a ${String.fromCharCode(0x2014)} b`)).toBe(true);
    expect(hasEmDash('a - b')).toBe(false);
  });

  it('links only to help articles that exist, and uses no em dash', () => {
    const dead = [...text.matchAll(/href="\/help\/([a-z0-9-]+)"/g)]
      .map((m) => m[1])
      .filter((slug) => !seedSlugs.has(slug));
    expect(dead).toEqual([]);
    expect(hasEmDash(text)).toBe(false);
  });
});

describe('Track your AI visibility article', () => {
  const article = allArticles.find((a) => a.slug === 'track-ai-visibility');
  const text = article?.content ?? '';

  it('is in the Using GenReady category', () => {
    expect(article?.title).toBe('Track your AI visibility');
    expect(article?.helpCategory).toBe('using-genready');
  });

  it('names the buttons and messages as the dashboard does', () => {
    for (const label of [
      COPY.setUp,
      COPY.pagesLegend,
      COPY.suggest,
      COPY.start,
      COPY.editPrompts,
      COPY.save,
      COPY.useSearchConsole,
      COPY.promptsTitle,
      COPY.verifyFirst,
      COPY.waitingForCapacity,
      COPY.nextCheckDelayed,
      COPY.textExpired,
      COPY.snapshotQueued,
    ]) {
      expect(text).toContain(label);
    }
  });

  it('explains how to start the free snapshot on a page report', () => {
    const part = text.slice(text.indexOf('<h2>The free snapshot</h2>'));
    expect(part).toContain(OFFER_COPY.start);
    expect(part).toContain('We send you an email');
  });

  it('says what to do when an old answer has no text and no next check comes', () => {
    const row = text.split('<tr>').find((part) => part.includes(COPY.textExpired)) ?? '';
    expect(row).toContain('The next check brings a new answer with its text.');
    expect(row).toContain(COPY.verifyFirst);
    expect(row).not.toContain('Nothing.');
  });

  it('explains chance, the range and a search without an AI Overview', () => {
    expect(text).toContain('A small change can be chance.');
    expect(text).toContain('On the lowest check day of the week');
    expect(text).toContain('A search without one does not count as an answer');
  });

  it('links only to help articles that exist, and uses no em dash', () => {
    const dead = [...text.matchAll(/href="\/help\/([a-z0-9-]+)"/g)]
      .map((m) => m[1])
      .filter((slug) => !seedSlugs.has(slug));
    expect(dead).toEqual([]);
    expect(hasEmDash(text + (article?.excerpt ?? ''))).toBe(false);
  });
});

describe('AI bot visits article', () => {
  const article = allArticles.find((a) => a.slug === 'ai-bot-visits');
  const text = article?.content ?? '';

  it('is in the Using GenReady category', () => {
    expect(article?.title).toBe('AI bot visits: which bots read your site');
    expect(article?.helpCategory).toBe('using-genready');
  });

  // "How to fix" on the warning opens #cloudflare or #server (refused-warning.tsx).
  it('has the 2 anchors of the warning', () => {
    expect(text).toContain('<h2 id="cloudflare">');
    expect(text).toContain('<h2 id="server">');
  });

  it('names the buttons, groups, bots and messages as the dashboard does', () => {
    for (const label of [
      BOT_COPY.title,
      BOT_COPY.connect,
      BOT_COPY.connectAnother,
      BOT_COPY.reconnect,
      BOT_COPY.howToFix,
      BOT_COPY.blockOnPurpose,
      BOT_COPY.undo,
      BOT_COPY.fixTitle,
      BOT_COPY.linking,
      BOT_COPY.paused,
      BOT_COPY.syncError,
      BOT_COPY.accessLost,
      ...GROUP_TITLES.map((g) => g.title),
      ...AI_BOT_CATALOG.map((b) => b.label),
    ]) {
      expect(text).toContain(label);
    }
  });

  it('says that a wait for the link can take until the next day', () => {
    const row = text.split('<tr>').find((part) => part.includes(BOT_COPY.linking));
    expect(row).toContain('The page updates by itself. This can take until the next day.');
  });

  // 1 of the 15 entries of claude.com/crawling/bots.json, but the one with the most addresses.
  it('says which network has the largest range of the Claude addresses', () => {
    expect(text).toContain(
      'The largest range of the published Claude addresses is in the network of Amazon (AS16509). The others are in the network of Google (AS396982).',
    );
  });

  it('says that the line of a blocked bot shows its reads too', () => {
    expect(text).toContain('If the bot still read pages, the line also shows how often.');
  });

  it('links each published IP list', () => {
    for (const url of Object.values(IP_LIST_URLS)) expect(text).toContain(`href="${url}"`);
  });

  it('never tells the owner to trust a user agent', () => {
    expect(text).toContain('Never let a bot pass by its user agent alone.');
    expect(text).not.toMatch(/allow (this|the) user agent/i);
  });

  it('links only to help articles that exist, and uses no em dash', () => {
    const dead = [...text.matchAll(/href="\/help\/([a-z0-9-]+)"/g)]
      .map((m) => m[1])
      .filter((slug) => !seedSlugs.has(slug));
    expect(dead).toEqual([]);
    expect(hasEmDash(text + (article?.excerpt ?? ''))).toBe(false);
  });
});

describe('Agency: team, clients and client reports article', () => {
  const article = allArticles.find((a) => a.slug === 'agency-team-clients-and-client-reports');
  const text = article?.content ?? '';

  it('is in the Using GenReady category', () => {
    expect(article?.title).toBe('Agency: team, clients and client reports');
    expect(article?.helpCategory).toBe('using-genready');
  });

  it('names the buttons as the Team and Clients pages do', () => {
    for (const label of [
      'Send invite',
      'Add a client',
      'Add client',
      'Choose sites',
      'Download report',
      'Create clients from your existing client names',
      'Remove member',
      'Remove client user',
      'Choose who keeps a seat',
      'Invite a client user to',
      'Powered by GenReady',
    ]) {
      expect(text).toContain(label);
    }
  });

  it('uses no em dash', () => {
    expect(hasEmDash(text)).toBe(false);
  });
});
