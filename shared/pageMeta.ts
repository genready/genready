export const BASE_URL = 'https://genready.ai';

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

const STATIC_META: Record<string, { title: string; description: string }> = {
  '/': {
    title: "GenReady - AI Readiness Analyzer | Check Your Website's AI Visibility",
    description:
      'Analyze your website for AI search engines like ChatGPT, Perplexity, and Google AI Overviews. Get actionable recommendations to get cited more often.',
  },
  '/pricing': {
    title: 'Pricing | GenReady',
    description:
      'Free unlimited AI readiness scans. Paid plans add recurring monitoring, trend tracking, alerts, and fix verification for the domains you care about.',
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
  };
}

export function articlePageMeta(a: {
  slug: string;
  title: string;
  excerpt?: string | null;
  category: string;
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
  };
}
