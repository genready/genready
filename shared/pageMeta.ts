import { CLOUD_ADDRESS, selfHost } from './selfHost';

/** Read once: it does not change while a server or a page lives. */
export const BASE_URL = selfHost()?.address ?? CLOUD_ADDRESS;

export interface PageMeta {
  title: string;
  description: string;
  canonical: string;
  robots: string;
  ogType: string;
  ogUrl: string;
  ogImage?: string;
  jsonLd?: Record<string, unknown>[];
}

const INDEXABLE = 'index, follow';

/** Branded fallback card for pages without their own artwork. */
export const DEFAULT_OG_IMAGE = '/og-default-v2.png';

/**
 * Social crawlers (X, LinkedIn, Facebook, Slack) do not rasterize SVG, so an
 * .svg hero is swapped for the .png twin that scripts/generate-og-images.ts
 * writes next to it. og:image also requires an absolute URL.
 */
export function ogImageUrl(featuredImage?: string | null): string {
  const raw = featuredImage?.trim();
  if (!raw) return `${BASE_URL}${DEFAULT_OG_IMAGE}`;
  if (/^https?:\/\//i.test(raw)) return raw;
  const png = raw.replace(/\.svg$/i, '.png');
  return `${BASE_URL}${png.startsWith('/') ? png : `/${png}`}`;
}

const STATIC_META: Record<string, { title: string; description: string }> = {
  '/': {
    title: "GenReady - AI Readiness Analyzer | Check Your Website's AI Visibility",
    description:
      'Analyze your website for AI search engines like ChatGPT, Perplexity, and Google AI Overviews. Get actionable recommendations to get cited more often.',
  },
  '/pricing': {
    title: 'Pricing | GenReady',
    description:
      'Free AI readiness scans, up to 30 a day. Paid plans add scheduled monitoring, score history, whole-site reports, and fix verification for the sites you care about.',
  },
  '/site-scans': {
    title: 'Site Scans | Is Your Whole Site Ready for AI?',
    description:
      'Scan up to thousands of pages and get a score for each section of your site. See which section holds you back, what changed since the last scan, and what to fix first.',
  },
  '/ai-visibility': {
    title: 'AI Visibility | See If ChatGPT and Google AI Name You',
    description:
      'See how often ChatGPT, Gemini and Google AI name your brand and link to your site. Then see the places that AI answers cite, so you know where to add your site.',
  },
  '/js-rendering': {
    title: 'Does ChatGPT See Your React Site? | JavaScript Rendering & AI Crawlers',
    description:
      'In tests, the bots of OpenAI, Anthropic and Perplexity did not run JavaScript. Measure how much of your React, Next.js, Vue or Angular site they can miss, and how to fix it.',
  },
  '/ai-bot-visits': {
    title: 'AI Bot Visits | See Which AI Bots Your Firewall Refuses',
    description:
      'A firewall can refuse the search bots of ChatGPT and Claude while robots.txt allows them. Connect Cloudflare, read-only, and see which AI bots came and which were refused.',
  },
  '/for-agencies': {
    title: 'AI Readiness for Agencies | Multi-Site Reports & White-Label PDFs',
    description:
      'Check every client site for AI search readiness. Site Health Reports you can rerun every week, run-over-run deltas, white-label PDF exports, and a REST API for your own reporting stack.',
  },
  '/wordpress': {
    title: 'GenReady for WordPress | AI Search & Agent Readiness Plugin',
    description:
      'See how AI search engines and agents read your WordPress pages. Free score inside WordPress, no account needed. Fixes for robots.txt, llms.txt and JSON-LD with preview, Apply and Undo.',
  },
  '/blog': {
    title: 'Blog | GenReady',
    description:
      'Research and practical guides on GEO, AI crawlers, llms.txt, and getting cited by AI search engines.',
  },
  '/help': {
    title: 'Help Center | GenReady',
    description:
      'Guides for running scans, reading your AI readiness report, and fixing what it finds.',
  },
  '/support': {
    title: 'Support | GenReady',
    description: 'Get help with GenReady scans, billing, and your account.',
  },
  '/privacy': {
    title: 'Privacy Policy | GenReady',
    description: 'How GenReady collects, uses, and stores data.',
  },
  '/terms': {
    title: 'Terms of Service | GenReady',
    description: 'The terms that govern your use of GenReady.',
  },
  '/how-the-score-works': {
    title: 'How the Score Works | GenReady',
    description:
      'The points of each access check, the weight of each content group, what is known about them, and which numbers are our own choice.',
  },
  '/bot': {
    title: 'GenReadyBot | How GenReady visits your site',
    description:
      'GenReadyBot is the crawler GenReady uses. See what it requests, how it follows robots.txt, how often it visits, and how to block it.',
  },
  '/refund': {
    title: 'Refund Policy | GenReady',
    description: 'How refunds work for GenReady subscriptions.',
  },
  '/docs/api': {
    title: 'API Documentation | GenReady',
    description: 'Run AI readiness analyses programmatically with the GenReady REST API.',
  },
  '/docs/mcp': {
    title: 'MCP Server Documentation | GenReady',
    description: 'Give AI agents access to GenReady analysis through the Model Context Protocol.',
  },
};

export function staticPageMeta(path: string): PageMeta | null {
  const entry = STATIC_META[path];
  if (!entry) return null;
  const url = `${BASE_URL}${path === '/' ? '' : path}`;
  return {
    title: entry.title,
    description: entry.description,
    canonical: url,
    robots: INDEXABLE,
    ogType: 'website',
    ogUrl: url,
    ogImage: ogImageUrl(),
  };
}

export function articlePageMeta(a: {
  slug: string;
  title: string;
  excerpt?: string | null;
  category: string;
  featuredImage?: string | null;
}): PageMeta {
  const url = `${BASE_URL}/${a.category}/${a.slug}`;
  return {
    title: `${a.title} | GenReady`,
    description:
      a.excerpt ||
      `${a.title} - a GenReady guide on AI readiness and getting cited by AI search engines.`,
    canonical: url,
    robots: INDEXABLE,
    ogType: 'article',
    ogUrl: url,
    ogImage: ogImageUrl(a.featuredImage),
  };
}
