import { Router } from 'express';
import { storage } from '../storage';
import { DEFAULT_CONTENT_SIGNAL_LINE } from '@shared/aiUsagePreferences';
import { PLANS } from '@shared/plans';
import { isSelfHosted } from '../selfHost/mode';
import { ownAddress } from '../utils/ownAddress';

const BASE_URL = ownAddress();

const sitemapRouter = Router();

/** A self-hosted copy has 3 pages that a visitor can open without an account. */
function selfHostSitemap(): string {
  const urls = ['', '/docs/api', '/docs/mcp'].map(
    (page) => `  <url>\n    <loc>${BASE_URL}${page}</loc>\n  </url>`,
  );
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.join('\n')}
</urlset>`;
}

const selfHostLlmsTxt = () => `# GenReady

> A self-hosted copy of GenReady. GenReady checks how ready a website is to be
> cited by AI search engines and used by AI agents.

## For developers and agents
- [REST API docs](${BASE_URL}/docs/api): Endpoints, auth, scopes and response shapes
- [MCP server docs](${BASE_URL}/docs/mcp): Connect an agent client to this copy
`;

sitemapRouter.get('/sitemap.xml', async (_req, res) => {
  if (isSelfHosted()) return void res.type('application/xml').send(selfHostSitemap());
  try {
    // Fetch all published articles
    const blogArticles = await storage.getArticles({
      category: 'blog',
      status: 'published',
      limit: 500,
      offset: 0,
    });
    const helpArticles = await storage.getArticles({
      category: 'help',
      status: 'published',
      limit: 500,
      offset: 0,
    });

    const now = new Date().toISOString().split('T')[0];

    let xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>${BASE_URL}</loc>
    <changefreq>weekly</changefreq>
    <priority>1.0</priority>
  </url>
  <url>
    <loc>${BASE_URL}/blog</loc>
    <changefreq>daily</changefreq>
    <priority>0.8</priority>
  </url>
  <url>
    <loc>${BASE_URL}/help</loc>
    <changefreq>weekly</changefreq>
    <priority>0.7</priority>
  </url>
  <url>
    <loc>${BASE_URL}/pricing</loc>
    <changefreq>monthly</changefreq>
    <priority>0.9</priority>
  </url>
  <url>
    <loc>${BASE_URL}/js-rendering</loc>
    <changefreq>monthly</changefreq>
    <priority>0.9</priority>
  </url>
  <url>
    <loc>${BASE_URL}/site-scans</loc>
    <changefreq>monthly</changefreq>
    <priority>0.9</priority>
  </url>
  <url>
    <loc>${BASE_URL}/ai-visibility</loc>
    <changefreq>monthly</changefreq>
    <priority>0.9</priority>
  </url>
  <url>
    <loc>${BASE_URL}/ai-bot-visits</loc>
    <changefreq>monthly</changefreq>
    <priority>0.9</priority>
  </url>
  <url>
    <loc>${BASE_URL}/for-agencies</loc>
    <changefreq>monthly</changefreq>
    <priority>0.8</priority>
  </url>
  <url>
    <loc>${BASE_URL}/wordpress</loc>
    <changefreq>monthly</changefreq>
    <priority>0.8</priority>
  </url>
  <url>
    <loc>${BASE_URL}/how-the-score-works</loc>
    <changefreq>monthly</changefreq>
    <priority>0.7</priority>
  </url>
  <url>
    <loc>${BASE_URL}/bot</loc>
    <changefreq>yearly</changefreq>
    <priority>0.3</priority>
  </url>
  <url>
    <loc>${BASE_URL}/support</loc>
    <changefreq>monthly</changefreq>
    <priority>0.4</priority>
  </url>
  <url>
    <loc>${BASE_URL}/privacy</loc>
    <changefreq>yearly</changefreq>
    <priority>0.2</priority>
  </url>
  <url>
    <loc>${BASE_URL}/terms</loc>
    <changefreq>yearly</changefreq>
    <priority>0.2</priority>
  </url>
  <url>
    <loc>${BASE_URL}/refund</loc>
    <changefreq>yearly</changefreq>
    <priority>0.2</priority>
  </url>
  <url>
    <loc>${BASE_URL}/docs/api</loc>
    <changefreq>monthly</changefreq>
    <priority>0.7</priority>
  </url>
  <url>
    <loc>${BASE_URL}/docs/mcp</loc>
    <changefreq>monthly</changefreq>
    <priority>0.7</priority>
  </url>`;

    for (const article of blogArticles.articles) {
      const lastmod = (article.updatedAt || article.publishedAt || article.createdAt)
        .toString()
        .split('T')[0];
      xml += `
  <url>
    <loc>${BASE_URL}/blog/${article.slug}</loc>
    <lastmod>${lastmod}</lastmod>
    <changefreq>monthly</changefreq>
    <priority>0.7</priority>
  </url>`;
    }

    for (const article of helpArticles.articles) {
      const lastmod = (article.updatedAt || article.publishedAt || article.createdAt)
        .toString()
        .split('T')[0];
      xml += `
  <url>
    <loc>${BASE_URL}/help/${article.slug}</loc>
    <lastmod>${lastmod}</lastmod>
    <changefreq>monthly</changefreq>
    <priority>0.6</priority>
  </url>`;
    }

    xml += '\n</urlset>';

    res.set('Content-Type', 'application/xml');
    res.set('Cache-Control', 'public, max-age=3600'); // cache 1h
    res.send(xml);
  } catch (error) {
    console.error('Error generating sitemap:', error);
    res.status(500).send('Error generating sitemap');
  }
});

const AI_CRAWLERS = [
  'GPTBot',
  'OAI-SearchBot',
  'ChatGPT-User',
  'ClaudeBot',
  'Claude-User',
  'PerplexityBot',
  'Perplexity-User',
  'Google-Extended',
  'Applebot-Extended',
  'CCBot',
  'Bytespider',
];

const DISALLOWED = [
  '/dashboard',
  '/admin',
  '/settings',
  '/profile',
  '/api-keys',
  '/scheduled-scans',
  '/domains',
  '/auth',
  '/report/',
  '/print/',
];

/**
 * Paths blocked for one crawler only. /demo/ holds a made-up shop page with AI
 * readiness problems on purpose, for the GenReady demo video, and a GPTBot
 * block is one of those problems. The rest of the site stays open to GPTBot.
 */
const EXTRA_DISALLOWED: Record<string, string[]> = {
  GPTBot: ['/demo/'],
};

sitemapRouter.get('/robots.txt', (_req, res) => {
  // AI crawlers are named explicitly rather than relying on the wildcard, so
  // the intent is legible and a later wildcard edit cannot silently revoke it.
  // A crawler with its own group ignores the `*` group, so every group carries
  // the Content-Signal line, the same one GenReady tells other sites to add.
  const groups = ['*', ...AI_CRAWLERS]
    .map((agent) =>
      [
        `User-agent: ${agent}`,
        'Allow: /',
        ...DISALLOWED.map((p) => `Disallow: ${p}`),
        ...(EXTRA_DISALLOWED[agent] ?? []).map((p) => `Disallow: ${p}`),
        DEFAULT_CONTENT_SIGNAL_LINE,
      ].join('\n'),
    )
    .join('\n\n');

  res.set('Content-Type', 'text/plain');
  res.send(`${groups}\n\nSitemap: ${BASE_URL}/sitemap.xml\n`);
});

sitemapRouter.get('/llms.txt', (_req, res) => {
  res.set('Content-Type', 'text/plain');
  if (isSelfHosted()) return void res.send(selfHostLlmsTxt());
  res.send(`# GenReady

> GenReady analyzes websites for readiness to be cited by AI search engines
> (ChatGPT, Perplexity, Google AI Overviews) and used by AI agents. Single-page
> scans and scores are free, up to ${PLANS.free.scansPerDayPerUser} a day on the Free plan. Paid plans add
> recurring monitoring, trends, alerts, fix verification and AI bot visits from
> Cloudflare. Agency plans add team seats, read-only client logins and
> white-label client reports.

## Product
- [Home](${BASE_URL}/): What GenReady checks and how to run a free scan
- [Pricing](${BASE_URL}/pricing): Plan limits, what is free, and what monitoring costs
- [For agencies](${BASE_URL}/for-agencies): Site Health Reports for every client domain, team seats, read-only client logins, white-label client PDF reports and the REST API
- [Site scans](${BASE_URL}/site-scans): A score for each section of a site, what changed since the last scan, and ready files. One site scan per week for each site, part of the paid plans
- [AI visibility](${BASE_URL}/ai-visibility): How often ChatGPT, Gemini and Google AI name a brand and link to its site, and the places those answers cite, where the site can be added. Part of the paid plans
- [AI bot visits](${BASE_URL}/ai-bot-visits): Which AI bots read a site and which ones its firewall refuses, from a read-only Cloudflare connection. Part of the paid plans
- [Agency guide](${BASE_URL}/help/agency-team-clients-and-client-reports): How to add team members, set up clients and download a client report
- [WordPress plugin](${BASE_URL}/wordpress): Free AI readiness score inside WordPress, plus robots.txt, llms.txt and JSON-LD fixes
- [How the score works](${BASE_URL}/how-the-score-works): The points of each access check, the weight of each content group, what is known about them, and which numbers are our own choice
- [Docs and help](${BASE_URL}/help): Guides for every metric in a report

## For developers and agents
- [REST API docs](${BASE_URL}/docs/api): Endpoints, auth, scopes and response shapes
- [MCP server docs](${BASE_URL}/docs/mcp): Run GenReady as an MCP server for agent clients

## Research and guides
- [JavaScript rendering](${BASE_URL}/js-rendering): Which AI crawlers run JavaScript, how much of a JS site they miss, and how to fix it
- [Blog](${BASE_URL}/blog): Articles on GEO, AI crawlers, llms.txt and agent readiness

## Contact
- [Support](${BASE_URL}/support): How to reach us
`);
});

export default sitemapRouter;
