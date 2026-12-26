import { useState, useEffect } from 'react';
import { useLocation } from 'wouter';
import { UrlInputForm } from '@/components/url-input-form';
import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { useToast } from '@/hooks/use-toast';
import { analyzeUrl } from '@/lib/api';
import { queryClient } from '@/lib/queryClient';
import { classifyScanError } from '@/lib/scan-error';
import { SignupPromptDialog } from '@/components/signup-prompt-dialog';
import { UpgradePromptDialog } from '@/components/upgrade-prompt-dialog';
import { m } from 'framer-motion';
import { setPageSEO } from '@/lib/seo';
import { trackEvent } from '@/lib/analytics';
import { HomeBelowFold } from '@/components/home-below-fold';
import { deferHydration } from '@/lib/defer-hydration';
import { JsonLd } from '@/components/json-ld';
import { BASE_URL } from '@shared/pageMeta';
import { selfHost } from '@/lib/self-host';
import { SelfHostHome } from '@/components/self-host-home';

// Most of the homepage sits below the first screen. Hydrating it in the same
// task as the hero blocked the main thread for ~220ms on a throttled phone;
// deferred, it hydrates in small slices once the hero is interactive.
const HomeBelowFoldDeferred = deferHydration(HomeBelowFold);

function HomeJsonLd() {
  const graphs = [
    {
      '@type': 'WebSite',
      name: 'GenReady',
      url: BASE_URL,
      description:
        "AI Readiness Analyzer - Check your website's visibility to AI search engines like ChatGPT, Perplexity, and Google AI Overviews.",
    },
    {
      '@type': 'Organization',
      name: 'GenReady',
      url: BASE_URL,
      logo: `${BASE_URL}/favicon.png`,
      sameAs: ['https://x.com/HDRobots'],
    },
    {
      '@type': 'SoftwareApplication',
      name: 'GenReady AI Readiness Analyzer',
      applicationCategory: 'BusinessApplication',
      operatingSystem: 'Web',
      url: BASE_URL,
      description:
        'Analyze your website for AI search engine readiness. Get actionable recommendations to improve visibility in ChatGPT, Perplexity, and Google AI Overviews.',
      offers: {
        '@type': 'Offer',
        price: '0',
        priceCurrency: 'USD',
      },
    },
    {
      '@type': 'FAQPage',
      mainEntity: [
        {
          '@type': 'Question',
          name: 'How do I get cited as a source in Perplexity or ChatGPT?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'No single trick gets you cited. Recent research points to four things that matter. Let the AI search bots reach your pages: allow OAI-SearchBot, ChatGPT-User, PerplexityBot, Perplexity-User, Claude-SearchBot and Claude-User in robots.txt, avoid bot walls, and put your content in the HTML. Blocking training bots such as GPTBot is your choice. Answer the question directly: pages are cited more often when the title and a paragraph match the question people ask. Be findable: AI assistants search the web first and cite from what they find. Keep time-sensitive pages current, with a visible date.',
          },
        },
        {
          '@type': 'Question',
          name: 'Does Schema Markup actually help AI understand my site?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'It helps machines read your page, but it is not a shortcut to AI citations. Schema states key facts explicitly, such as content type, author, dates, and product prices. Google uses it for rich results, and AI agents can read product data without guessing. In 2026 studies, adding JSON-LD or FAQ markup did not make AI search tools cite a page more often. Use schema for accurate, machine-readable facts, and focus on access and direct answers for citations.',
          },
        },
        {
          '@type': 'Question',
          name: 'Should I block AI bots in my robots.txt or allow them?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'If you want your content to appear in AI search results and be cited by tools like ChatGPT and Perplexity, allow the bots of AI search: OAI-SearchBot and ChatGPT-User (OpenAI), PerplexityBot (Perplexity), and Claude-SearchBot (Anthropic). Training crawlers such as GPTBot and CCBot are a separate choice. You can block them and still be cited.',
          },
        },
        {
          '@type': 'Question',
          name: 'How are the results analyzed?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Our analysis combines automated technical checks with AI content evaluation. We score 12 content metrics (Facts & Details, Filler Words, Heading Structure, Topic Focus, and more) and run crawlability checks (JavaScript Rendering Gap, AI Access Rules, Site Map, HTTPS Security, and more). An AI model also reads your full report and writes a plain-language explanation of your biggest opportunities.',
          },
        },
        {
          '@type': 'Question',
          name: 'Will I get actionable insights from the analysis?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Yes. For every issue we identify you get a clear explanation of what needs improvement, a priority ranking so you know what to fix first, specific recommendations rather than generic advice, and before/after guidance. The report gives you everything you need to improve your AI visibility, whether you make the changes yourself or hand them to a developer.',
          },
        },
        {
          '@type': 'Question',
          name: 'Which AI search engines are supported?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Our analysis helps you optimize for all major AI search platforms including ChatGPT Search, Perplexity AI, Google AI Overviews, Claude by Anthropic, and Microsoft Copilot. While each platform has slight differences, the core principles of good content, technical accessibility, and authority signals apply across all of them.',
          },
        },
        {
          '@type': 'Question',
          name: 'Can AI bots index websites that rely mostly on JavaScript rendering?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: "Most AI crawlers don't have JavaScript rendering capabilities. Server-side rendered content is typically indexed well, but client-side only content (React, Vue, Angular SPAs without SSR) may be partially or completely invisible to AI crawlers. We recommend using Server-Side Rendering (SSR) or Static Site Generation (SSG) to ensure your content is AI-readable.",
          },
        },
        {
          '@type': 'Question',
          name: 'I built my site with Lovable, v0, Bolt or Cursor. Is it AI-ready?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Often not, and the reason is the rendering mode rather than the code. These tools default to React, and a React app without server rendering serves crawlers an empty container plus a bundle. GPTBot, ClaudeBot and PerplexityBot do not run that bundle. Googlebot does render, so the site can rank normally in Google while AI crawlers receive nothing. GenReady reports the gap as a percentage and names the detected framework.',
          },
        },
        {
          '@type': 'Question',
          name: 'Can you analyze my whole site, not just one page?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Yes. The Site Health Report discovers a domain from its sitemap, feeds and a bounded crawl, classifies each page by type, and grades the site section by section. A domain run also covers checks a single page cannot answer: which of eight AI crawlers robots.txt admits, whether llms.txt lists the pages worth quoting, and which page templates are missing structured data. On paid plans you can rerun it once a week per site, and each run is diffed against the previous one.',
          },
        },
        {
          '@type': 'Question',
          name: 'Can your tool detect if my page uses JavaScript rendering?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: "Yes. We compare the raw HTML response a basic crawler or AI bot sees without executing JavaScript to the fully rendered page a browser sees after JavaScript runs. If there's a significant difference, we flag it and explain what content might be invisible to AI crawlers, so you know whether you need SSR or other changes.",
          },
        },
        {
          '@type': 'Question',
          name: 'Can AI agents use my website - and what is Agent Readiness?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Agent Readiness measures whether AI agents can act on your site, not just read it. GenReady checks eight emerging standards: MCP Server Cards, A2A Agent Cards, webMCP, NLWeb, Markdown content negotiation, Agent Skills, UCP for agentic commerce, and x402 micropayments. Because adoption is still early, it is scored as a pure bonus - each detected standard adds a point to your total score (up to four) and missing them never lowers it. The check runs free on every scan.',
          },
        },
      ],
    },
  ];

  const data = {
    '@context': 'https://schema.org',
    '@graph': graphs,
  };
  return <JsonLd data={data} />;
}

/** The start page: our homepage in the cloud, the way to the dashboard in a self-hosted copy. */
export default function Home() {
  return selfHost() ? <SelfHostHome /> : <CloudHome />;
}

function CloudHome() {
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [initialUrl, setInitialUrl] = useState('');
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);
  const [showSignupPrompt, setShowSignupPrompt] = useState(false);
  const [showUpgradePrompt, setShowUpgradePrompt] = useState(false);
  const [upgradePromptData, setUpgradePromptData] = useState<{
    reason?: 'daily_exhausted' | 'monthly_exhausted';
    resetAt?: string | null;
    used?: number;
    limit?: number;
    plan?: string;
  }>({});

  useEffect(() => {
    trackEvent('page_view', {
      referrer: document.referrer || null,
      path: window.location.pathname,
    });
    setPageSEO({
      title: "GenReady - AI Readiness Analyzer | Check Your Website's AI Visibility",
      description:
        "Analyze your website's readiness for AI search engines like ChatGPT, Perplexity, and Google AI Overviews. Get actionable recommendations to improve your AI visibility and get cited more.",
      path: '/',
    });
  }, []);

  useEffect(() => {
    const urlParams = new URLSearchParams(window.location.search);
    const urlParam = urlParams.get('url');
    if (urlParam) {
      setInitialUrl(decodeURIComponent(urlParam));
    }
  }, []);

  const handleAnalyze = async (url: string) => {
    setIsAnalyzing(true);
    setAnalyzeError(null);

    try {
      let domain = '';
      try {
        domain = new URL(url.startsWith('http') ? url : `https://${url}`).hostname;
      } catch {}
      trackEvent('scan_started', { url, domain });
      const response = await analyzeUrl(url);
      queryClient.invalidateQueries({ queryKey: ['/api/my-reports'] });
      setLocation(`/report/${response.jobId}`);
    } catch (error: unknown) {
      const action = classifyScanError(error);
      if (action.kind === 'signup') {
        setShowSignupPrompt(true);
      } else if (action.kind === 'upgrade') {
        setUpgradePromptData({
          reason: 'daily_exhausted',
          resetAt: action.resetAt,
          plan: action.plan,
        });
        setShowUpgradePrompt(true);
      } else {
        setAnalyzeError(action.message);
      }
    } finally {
      setIsAnalyzing(false);
    }
  };

  return (
    <div className="flex flex-col min-h-screen bg-slate-50">
      <HomeJsonLd />
      <Header />
      <SignupPromptDialog open={showSignupPrompt} onOpenChange={setShowSignupPrompt} />
      <UpgradePromptDialog
        open={showUpgradePrompt}
        onOpenChange={setShowUpgradePrompt}
        plan={upgradePromptData.plan}
        reason={upgradePromptData.reason}
        resetAt={upgradePromptData.resetAt}
        used={upgradePromptData.used}
        limit={upgradePromptData.limit}
      />

      <main className="flex-1">
        {/* Urgency banner */}

        {/* Hero Section */}
        <section className="relative overflow-hidden bg-gradient-to-br from-slate-50 via-blue-50/50 to-violet-50/30 py-20 md:py-28">
          {/* Subtle gradient overlay */}
          <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_right,_var(--tw-gradient-stops))] from-blue-100/40 via-transparent to-transparent" />
          <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_bottom_left,_var(--tw-gradient-stops))] from-violet-100/30 via-transparent to-transparent" />

          <div className="relative max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
            <m.div
              className="text-center mb-10"
              initial={false}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6 }}
            >
              <h1 className="text-4xl md:text-5xl lg:text-6xl font-bold text-slate-900 mb-6 tracking-tight">
                Analyze Your Website's AI Readiness
              </h1>
              <p className="text-lg md:text-xl text-slate-600 max-w-2xl mx-auto leading-relaxed">
                Find out how ChatGPT, Perplexity, and Google AI see your site, whether AI agents can
                actually use it, and what to fix so they cite you more.
              </p>
            </m.div>

            <m.div
              id="hero-scan-form"
              initial={false}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6, delay: 0.2 }}
            >
              <UrlInputForm
                onSubmit={handleAnalyze}
                isLoading={isAnalyzing}
                initialUrl={initialUrl}
                serverError={analyzeError}
                onErrorClear={() => setAnalyzeError(null)}
                autoFocus
              />
            </m.div>
          </div>
        </section>

        <HomeBelowFoldDeferred />

        {/* Bottom CTA */}
        <section className="py-16 md:py-20 bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900 relative overflow-hidden">
          <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_right,_rgba(59,130,246,0.15),_transparent_60%)]" />
          <div className="relative max-w-2xl mx-auto px-4 sm:px-6 text-center">
            <h2 className="text-2xl md:text-3xl font-bold text-white mb-3">
              Fix your pages and increase your AI visibility
            </h2>
            <p className="text-slate-300 mb-8">Scan any page. See exactly what to fix.</p>
            <UrlInputForm
              onSubmit={handleAnalyze}
              isLoading={isAnalyzing}
              serverError={analyzeError}
              onErrorClear={() => setAnalyzeError(null)}
              variant="dark"
            />
          </div>
        </section>
      </main>

      <Footer />
    </div>
  );
}
