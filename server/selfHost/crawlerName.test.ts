/** The name under which a self-hosted copy reads websites, and which rules it follows. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ROOT } from '../tests/helpers/bundle';

const { version } = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as {
  version: string;
};
const SELF_HOSTED_UA = `Mozilla/5.0 (compatible; GenReadyBot-SelfHosted/${version}; +https://genready.ai/bot)`;
const BLOCKS_CLOUD = 'User-agent: GenReadyBot\nDisallow: /';
const BLOCKS_COPIES = 'User-agent: GenReadyBot-SelfHosted\nDisallow: /';

const load = async () => ({
  ...(await import('../utils/crawlerIdentity')),
  ...(await import('../utils/verifierUserAgent')),
  ...(await import('../utils/crawlerRobots')),
});

beforeEach(() => vi.resetModules());
afterEach(() => vi.unstubAllEnvs());

describe('a self-hosted copy', () => {
  beforeEach(() => vi.stubEnv('SELF_HOSTED', '1'));

  it('has its own name for every request, with a page that explains it', async () => {
    const { GENREADY_BOT_USER_AGENT, VERIFIER_USER_AGENT, crawlerPageHeaders } = await load();
    expect(GENREADY_BOT_USER_AGENT).toBe(SELF_HOSTED_UA);
    expect(VERIFIER_USER_AGENT).toBe(SELF_HOSTED_UA);
    expect(crawlerPageHeaders()['User-Agent']).toBe(SELF_HOSTED_UA);
  });

  it.each([
    [BLOCKS_CLOUD, false],
    [BLOCKS_COPIES, false],
    [`${BLOCKS_CLOUD}\n\nUser-agent: GenReadyBot-SelfHosted\nAllow: /`, false],
    ['User-agent: *\nDisallow: /', false],
    ['User-agent: GPTBot\nDisallow: /', true],
    [null, true],
  ])('follows the rules for both names: %j gives %s', async (robots, allowed) => {
    const { crawlerRobots } = await load();
    expect(crawlerRobots('example.com', robots).isAllowed('https://example.com/')).toBe(allowed);
  });

  it('names both in the reason why it did not scan', async () => {
    const { ROBOTS_BLOCKED_MESSAGE, SITEMAP_BLOCKED_MESSAGE } = await load();
    for (const text of [ROBOTS_BLOCKED_MESSAGE, SITEMAP_BLOCKED_MESSAGE]) {
      expect(text).toContain('does not allow GenReadyBot or GenReadyBot-SelfHosted');
      expect(text).toContain('allow GenReadyBot and GenReadyBot-SelfHosted in robots.txt');
    }
  });

  it('uses its name in a report about a refusal', async () => {
    const { crawlerName } = await import('@shared/crawlerName');
    expect(crawlerName()).toBe('GenReadyBot-SelfHosted');
  });
});

describe('the cloud', () => {
  beforeEach(() => vi.stubEnv('SELF_HOSTED', '0'));

  it('keeps its names and its texts', async () => {
    const names = await load();
    expect(names.GENREADY_BOT_USER_AGENT).toBe(
      'Mozilla/5.0 (compatible; GenReadyBot/1.0; +https://genready.ai/bot)',
    );
    expect(names.VERIFIER_USER_AGENT).toBe('GenReady-Verifier/1.0 (+https://genready.ai/docs/api)');
    expect(names.ROBOTS_TOKENS).toEqual(['GenReadyBot']);
    expect(names.ROBOTS_BLOCKED_MESSAGE).toBe(
      'This site does not allow GenReadyBot in its robots.txt, so we did not scan it. If this is your site, allow GenReadyBot in robots.txt and scan again.',
    );
    const { crawlerName } = await import('@shared/crawlerName');
    expect(crawlerName()).toBe('GenReadyBot');
    expect(
      names.crawlerRobots('example.com', BLOCKS_COPIES).isAllowed('https://example.com/'),
    ).toBe(true);
  });

  it('explains the name of the copies on /bot', async () => {
    const { render } = await import('@/entry-server');
    const { createQueryClient } = await import('@/lib/queryClient');
    const text = (await render('/bot', createQueryClient()))
      .replace(/<!-- -->|<[^>]+>/g, '')
      .replace(/\s+/g, ' ');
    expect(text).toContain('Copies that other people run');
    expect(text).toContain('GenReadyBot-SelfHosted');
    expect(text).toContain('User-agent: GenReadyBot-SelfHosted Disallow: /');
    // The example has the version of this repository (package.json).
    expect(text).toContain(SELF_HOSTED_UA);
    // analysisWorker.ts asks again as a browser only for a site that the user added, in a copy too.
    expect(text).toContain(
      'asks again with the name of a desktop browser only if the person who runs the check has added your site to their sites in GenReady',
    );
    expect(text).toContain('For any other site, the refusal ends the check');
    expect(text).toContain('a block by name does not stop every request of a copy');
    // With a key for the screenshot service, that service opens the page (analysisWorker.ts).
    expect(text).toContain('If that person has a key for the screenshot service');
    expect(text).not.toMatch(/To refuse that too|like every other request on this page\./);
  }, 30_000);

  it('says on /bot which requests follow robots.txt, and names the pages of a content plan', async () => {
    const { render } = await import('@/entry-server');
    const { createQueryClient } = await import('@/lib/queryClient');
    const text = (await render('/bot', createQueryClient()))
      .replace(/<!-- -->|<[^>]+>/g, '')
      .replace(/\s+/g, ' ');
    expect(text).toContain('How the research checks behave');
    // siteAnalysisService.ts leaves out every page that crawlerRobots does not allow.
    expect(text).toContain('It scans only the pages that the rules for GenReadyBot allow');
    // No robots.txt check: analysisWorker.ts, siteRescan.ts, aiGaps/pageText.ts, verifierUserAgent.ts.
    expect(text).toContain('A check of one page that someone asks for does not follow robots.txt');
    expect(text).toContain('the requests of GenReady-Verifier');
    expect(text).toContain('Someone makes a content plan in GenReady');
    // The robots.txt rule cannot stop those requests, so the page must not promise it.
    expect(text).not.toContain('The bot then requests nothing');
  }, 30_000);
});
