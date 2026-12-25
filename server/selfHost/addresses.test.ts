/**
 * No answer of a self-hosted copy sends people or programs to genready.ai.
 * server/selfHost/app.test.ts reads the answers of the running server. This
 * file has the pages, the messages that need data, and the source itself.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ROOT } from '../tests/helpers/bundle';

const { rows, send } = vi.hoisted(() => ({
  rows: { current: [] as unknown[] },
  send: vi.fn(),
}));

/** Every query gives `rows.current`. */
vi.mock('../db', () => {
  const query: object = new Proxy(() => query, {
    get: (_target, key) =>
      key === 'then' ? (resolve: (value: unknown) => void) => resolve(rows.current) : () => query,
    apply: () => query,
  });
  return { db: query, pool: {} };
});

vi.mock('../utils/fetchWithTimeout', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../utils/fetchWithTimeout')>()),
  fetchSingleHop: send,
}));
vi.mock('../utils/urlSecurity', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../utils/urlSecurity')>()),
  validateURL: async () => ({ isValid: true }),
}));

const OWN = 'http://localhost:3030';
const CLOUD = /https?:\/\/(www\.)?genready\.ai[^\s"'<>\\)]*/g;

const cloudLinks = (text: string) => text.match(CLOUD) ?? [];

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv('SELF_HOSTED', '1');
  vi.stubEnv('APP_BASE_URL', OWN);
  // Both must lose against APP_BASE_URL.
  vi.stubEnv('PUBLIC_APP_URL', 'https://genready.ai');
  vi.stubEnv('PUBLIC_ORIGIN', 'https://genready.ai');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the pages', () => {
  /** The HTML that server/ssr/middleware.ts sends. */
  async function page(url: string): Promise<string> {
    const { render } = await import('@/entry-server');
    const { createQueryClient } = await import('@/lib/queryClient');
    const { staticPageMeta } = await import('@shared/pageMeta');
    const { buildDocument } = await import('../ssr/document');
    const meta = staticPageMeta(url);
    if (!meta) throw new Error(`No meta for ${url}`);
    const appHtml = await render(url, createQueryClient());
    return buildDocument({ appHtml, meta, dehydratedState: {}, assetTags: '' });
  }

  it.each(['/', '/docs/api', '/docs/mcp'])(
    '%s names only its own address',
    async (url) => {
      const html = await page(url);
      // The help is only on genready.ai. A person has to click to go there.
      expect(new Set(cloudLinks(html))).toEqual(
        new Set(url === '/' ? [] : ['https://genready.ai/help']),
      );
      expect(html).toContain(`<link rel="canonical" href="${OWN}${url === '/' ? '' : url}">`);
      expect(html).toContain(`<meta property="og:image" content="${OWN}/og-default-v2.png">`);
      expect(html).toContain(
        `<meta name="genready-self-host" content="{&quot;address&quot;:&quot;${OWN}&quot;,&quot;turnstileSiteKey&quot;:null}">`,
      );
      expect(html).not.toContain('${BASE_URL}');
    },
    30_000,
  );

  it('/docs/mcp connects both ways to this copy', async () => {
    const html = await page('/docs/mcp');
    expect(html).toContain(`--transport http genready ${OWN}/mcp`);
    expect(html).toContain('localhost:3030/api-keys');
    const setups = html.match(/@genready\/mcp-server&quot;\]/g) ?? [];
    expect(setups).toHaveLength(2);
    expect(html.split(`&quot;GENREADY_MCP_URL&quot;: &quot;${OWN}/mcp&quot;`)).toHaveLength(3);
    // The plugin has the address of the cloud inside.
    expect(html).not.toContain('genready-claude-plugin');
  }, 30_000);

  it('do not change in the cloud', async () => {
    vi.stubEnv('SELF_HOSTED', '0');
    const html = await page('/docs/mcp');
    expect(html).toContain('--transport http genready https://genready.ai/mcp');
    expect(html).toContain('<link rel="canonical" href="https://genready.ai/docs/mcp">');
    expect(html).toContain('genready-claude-plugin');
    expect(html).not.toMatch(/genready-self-host|GENREADY_MCP_URL|localhost/);
  }, 30_000);
});

describe('links and messages', () => {
  it('come from APP_BASE_URL, never from the Host header or another variable', async () => {
    const { publicAppUrl } = await import('../utils/publicAppUrl');
    const { getAppBaseUrl } = await import('../utils/appBaseUrl');
    const { issuerUrl, mcpResourceUri } = await import('../routes/oauth');
    const request = { protocol: 'https', get: () => 'evil.example' };
    expect(publicAppUrl()).toBe(OWN);
    expect(getAppBaseUrl(request as unknown as Parameters<typeof getAppBaseUrl>[0])).toBe(OWN);
    expect(issuerUrl()).toBe(OWN);
    expect(mcpResourceUri()).toBe(`${OWN}/mcp`);
  });

  it('in a webhook lead to this copy', async () => {
    vi.stubEnv('WEBHOOK_ENCRYPTION_KEY', 'a'.repeat(64));
    const { encryptSecret } = await import('../lib/crypto');
    rows.current = [
      {
        id: 'w1',
        userId: 'u1',
        url: 'https://hooks.example.com/x',
        secret: encryptSecret('secret'),
        events: ['report.completed', 'finding.regressed'],
        active: true,
        attempts: 0,
        failureCount: 0,
      },
    ];
    send.mockImplementation(async () => new Response('ok'));
    const { sendTestWebhook, triggerReportCompletedWebhook, notifyFindingsRegressed } =
      await import('../services/webhookService');
    await sendTestWebhook('w1', 'u1');
    await triggerReportCompletedWebhook('k1', 'r1', 'https://example.com', 'full', {});
    const regressed = [{ id: 'f1' }] as Parameters<typeof notifyFindingsRegressed>[3];
    await notifyFindingsRegressed('k1', 'r1', 'https://example.com', regressed);
    await notifyFindingsRegressed('k1', 's1', 'https://example.com', regressed, 'site_analysis');
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(4));
    const sent = send.mock.calls.map((call) => JSON.stringify(call));
    for (const call of sent) {
      expect(cloudLinks(call)).toEqual([]);
      expect(call).toContain(`${OWN}/api/v1/`);
    }
  });

  it('in the emails and the MCP answers lead to this copy, help to the cloud', async () => {
    const { buildRegressionEmail } = await import('../services/regressionEmail');
    const mail = buildRegressionEmail({
      userId: 'u1',
      host: 'example.com',
      target: 'https://example.com/',
      scannedAt: new Date(0),
      items: [],
      link: { kind: 'report', reportId: 'r1' },
    });
    expect(new Set(cloudLinks(JSON.stringify(mail)))).toEqual(
      new Set(['https://genready.ai/help/regression-email-alerts']),
    );
    expect(mail.text).toContain(`${OWN}/`);

    const { McpApiError, toolErrorMessage } = await import('../mcp/apiClient');
    const { formatDomains } = await import('../mcp/format');
    const texts = [
      ...[401, 402, 403].map((status) => toolErrorMessage(new McpApiError(status, 'X', 'text'))),
      formatDomains({ data: { domains: [] } }),
    ].join('\n');
    expect(cloudLinks(texts)).toEqual([]);
    expect(texts).toContain(`${OWN}/api-keys`);
    expect(texts).toContain(`${OWN}/dashboard`);
  });

  it('do not send people to a pricing page for the agency features', async () => {
    const { agencyPlanText } = await import('../ee/errors');
    expect(agencyPlanText()).toBe(
      'Teams and clients are part of GenReady Cloud. Contact kris@genready.ai.',
    );
    vi.stubEnv('SELF_HOSTED', '0');
    expect(agencyPlanText()).toBe(
      'Teams and clients are part of the Agency plan. See https://genready.ai/pricing.',
    );
  });

  it('name this copy to OpenRouter', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', 'key');
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 500 }));
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { calculateVectorConsensus } = await import('../services/embeddingService');
    await calculateVectorConsensus(
      'A title',
      'A heading',
      'A text that is long enough. '.repeat(20),
    );
    expect(fetchMock.mock.calls[0][1].headers['HTTP-Referer']).toBe(OWN);
  });
});

describe('the source', () => {
  /** Files that may name the address of the cloud, and why. */
  const ALLOWED: Record<string, string> = {
    'shared/selfHost.ts': 'the address of the cloud itself',
    // Pages that only the cloud has.
    'client/src/pages/ai-bot-visits.tsx': 'cloud page',
    'client/src/pages/article.tsx': 'cloud page (blog and help)',
    'client/src/pages/bot.tsx': 'the crawler page',
    'client/src/pages/for-agencies.tsx': 'cloud page',
    'client/src/pages/js-rendering.tsx': 'cloud page',
    'client/src/pages/pricing.tsx': 'cloud page',
    'client/src/pages/privacy.tsx': 'cloud page',
    'client/src/pages/refund.tsx': 'cloud page',
    'client/src/pages/terms.tsx': 'cloud page',
    'client/src/pages/wordpress.tsx': 'cloud page',
    // The name of the crawler has its own change.
    'server/utils/crawlerIdentity.ts': 'the crawler page',
    'server/utils/verifierUserAgent.ts': 'the name of the crawler',
    // Payment exists only in the cloud.
    'server/services/polarService.ts': 'payment',
  };

  it('names https://genready.ai only in the files of the list', () => {
    const found = ['server', 'shared', 'client/src'].flatMap((folder) =>
      readdirSync(path.join(ROOT, folder), { recursive: true, encoding: 'utf8' })
        .map((name) => path.posix.join(folder, name))
        .filter((name) => /\.tsx?$/.test(name) && !/\.test\.|\/tests\//.test(name))
        .filter((name) =>
          readFileSync(path.join(ROOT, name), 'utf8')
            .split('\n')
            .some(
              (line) =>
                /https?:\/\/(www\.)?genready\.ai/.test(line) &&
                !/^\s*(\*|\/\/|\/\*\*?) /.test(line),
            ),
        ),
    );
    expect(
      found.sort(),
      'Use ownAddress() on the server and BASE_URL (shared/pageMeta.ts) in the browser.',
    ).toEqual(Object.keys(ALLOWED).sort());
  });
});
