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
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion';
import { motion } from 'framer-motion';
import {
  AIReadinessPreview,
  ContentAnalysisPreview,
  CrawlabilityPreview,
  AgentReadinessPreview,
  AIViewPreview,
} from '@/components/homepage-previews';
import { setPageSEO } from '@/lib/seo';
import { trackEvent } from '@/lib/analytics';
import { TrustSection } from '@/components/trust-section';
import { BuiltWithAiSection, ClientWorkSection } from '@/components/audience-sections';

function HomeJsonLd() {
  const graphs = [
    {
      '@type': 'WebSite',
      name: 'GenReady',
      url: 'https://genready.ai',
      description:
        "AI Readiness Analyzer - Check your website's visibility to AI search engines like ChatGPT, Perplexity, and Google AI Overviews.",
    },
    {
      '@type': 'Organization',
      name: 'GenReady',
      url: 'https://genready.ai',
      logo: 'https://genready.ai/favicon.png',
      sameAs: ['https://x.com/HDRobots'],
    },
    {
      '@type': 'SoftwareApplication',
      name: 'GenReady AI Readiness Analyzer',
      applicationCategory: 'BusinessApplication',
      operatingSystem: 'Web',
      url: 'https://genready.ai',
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
            text: "To increase your chances of being cited by AI search engines, focus on three key areas: build strong SEO fundamentals (page speed, mobile-friendliness, clean URLs, proper heading structure), create authoritative well-researched content with citations and statistics, and ensure your site is technically accessible to AI crawlers via robots.txt and sitemap. Using structured data (Schema.org markup) also helps AI understand your content's context, authorship, and topic.",
          },
        },
        {
          '@type': 'Question',
          name: 'Does Schema Markup actually help AI understand my site?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Yes, Schema Markup significantly helps AI systems understand your content. It provides explicit context about what your content is about, identifies key entities like author information and publication dates to assess credibility, and structures relationships between different pieces of information on your page.',
          },
        },
        {
          '@type': 'Question',
          name: 'Should I block AI bots in my robots.txt or allow them?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'If you want your content to appear in AI search results and be cited by tools like ChatGPT and Perplexity, you should allow AI crawlers. Common AI crawler user-agents include GPTBot (OpenAI/ChatGPT), PerplexityBot (Perplexity AI), ClaudeBot (Anthropic), and Google-Extended (Google AI).',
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
  return (
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data) }} />
  );
}

// When a page was prerendered, Framer Motion would flash content (reset to
// initial state → animate) because the prerendered HTML already has elements
// in their final visible state. Skip entrance animations in that case.
const isPrerendered =
  typeof document !== 'undefined' && !!document.querySelector('meta[name="x-prerendered"]');

export default function Home() {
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

  const fadeInUp = {
    initial: { opacity: 0, y: 20 },
    animate: { opacity: 1, y: 0 },
    transition: { duration: 0.5 },
  };

  const staggerContainer = {
    animate: {
      transition: {
        staggerChildren: 0.1,
      },
    },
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
            <motion.div
              className="text-center mb-10"
              initial={isPrerendered ? false : { opacity: 0, y: 30 }}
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
            </motion.div>

            <motion.div
              id="hero-scan-form"
              initial={isPrerendered ? false : { opacity: 0, y: 20 }}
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
            </motion.div>
          </div>
        </section>

        {/* How it works Section */}
        <section className="py-20 md:py-28 bg-slate-50">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
            <motion.div
              className="text-center mb-16"
              initial={isPrerendered ? false : { opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ duration: 0.5 }}
            >
              <h2 className="text-3xl md:text-4xl font-bold text-slate-900 mb-4">How it works?</h2>
              <p className="text-lg text-slate-600 max-w-2xl mx-auto leading-relaxed">
                We crawl your page the same way AI bots like Perplexity and ChatGPT do - same access
                methods, same content extraction, same evaluation criteria. Then we probe the eight
                standards that decide whether an AI agent can navigate and act on your site at all.
              </p>
            </motion.div>

            <div className="space-y-12 md:space-y-16">
              <AIReadinessPreview mediaSide="right" />
              <AgentReadinessPreview mediaSide="left" />
              <ContentAnalysisPreview mediaSide="right" />
              <CrawlabilityPreview mediaSide="left" />
              <AIViewPreview mediaSide="right" />
            </div>
          </div>
        </section>

        <TrustSection />

        {/* Audience sections: vibe-coded apps, then client work */}
        <BuiltWithAiSection />
        <ClientWorkSection />

        {/* Key capabilities section */}
        <section className="py-20 md:py-28 bg-gradient-to-br from-violet-50/30 via-white to-slate-50">
          <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
            <motion.div
              className="text-center mb-14"
              initial={isPrerendered ? false : { opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ duration: 0.5 }}
            >
              <h2 className="text-3xl md:text-4xl font-bold text-slate-900 mb-4">
                What you get the moment you scan
              </h2>
              <p className="text-lg text-slate-600 max-w-2xl mx-auto leading-relaxed">
                The same full analysis on every scan - crawlability, content intelligence, and
                prioritized fixes.
              </p>
            </motion.div>

            <motion.div
              className="space-y-4"
              variants={staggerContainer}
              initial={isPrerendered ? 'animate' : 'initial'}
              whileInView="animate"
              viewport={{ once: true, margin: '-50px' }}
            >
              {/* JS rendering detection */}
              <motion.div
                className="group bg-white rounded-2xl border border-slate-200 border-l-[3px] border-l-amber-400 px-6 py-5 shadow-sm hover:shadow-md transition-shadow"
                variants={fadeInUp}
              >
                <div className="flex items-center gap-5">
                  <div className="w-12 h-12 bg-amber-50 rounded-xl flex-shrink-0 flex items-center justify-center group-hover:bg-amber-100 transition-colors">
                    <svg className="w-6 h-6 text-amber-600" fill="currentColor" viewBox="0 0 20 20">
                      <path
                        fillRule="evenodd"
                        d="M12.316 3.051a1 1 0 01.633 1.265l-4 12a1 1 0 11-1.898-.632l4-12a1 1 0 011.265-.633zM5.707 6.293a1 1 0 010 1.414L3.414 10l2.293 2.293a1 1 0 11-1.414 1.414l-3-3a1 1 0 010-1.414l3-3a1 1 0 011.414 0zm8.586 0a1 1 0 011.414 0l3 3a1 1 0 010 1.414l-3 3a1 1 0 11-1.414-1.414L16.586 10l-2.293-2.293a1 1 0 010-1.414z"
                        clipRule="evenodd"
                      />
                    </svg>
                  </div>
                  <div className="flex-1 min-w-0">
                    <h3 className="text-lg font-bold text-slate-900 mb-1">
                      The exact percentage AI crawlers never see
                    </h3>
                    <p className="text-slate-500 text-[15px] leading-relaxed">
                      We load your page twice, once as raw HTML and once in a real headless browser,
                      and report the difference. GPTBot, ClaudeBot and PerplexityBot only ever get
                      the first version. We name the framework too, so the fix matches whether you
                      shipped Next.js, Vue, Angular or a plain Vite app.
                    </p>
                  </div>
                </div>
              </motion.div>

              {/* Content & Crawlability */}
              <motion.div
                className="group bg-white rounded-2xl border border-slate-200 border-l-[3px] border-l-blue-400 px-6 py-5 shadow-sm hover:shadow-md transition-shadow"
                variants={fadeInUp}
              >
                <div className="flex items-center gap-5">
                  <div className="w-12 h-12 bg-blue-50 rounded-xl flex-shrink-0 flex items-center justify-center group-hover:bg-blue-100 transition-colors">
                    <svg className="w-6 h-6 text-blue-600" fill="currentColor" viewBox="0 0 20 20">
                      <path d="M9 2a1 1 0 000 2h2a1 1 0 100-2H9z" />
                      <path
                        fillRule="evenodd"
                        d="M4 5a2 2 0 012-2 3 3 0 003 3h2a3 3 0 003-3 2 2 0 012 2v11a2 2 0 01-2 2H6a2 2 0 01-2-2V5zm9.707 5.707a1 1 0 00-1.414-1.414L9 12.586l-1.293-1.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z"
                        clipRule="evenodd"
                      />
                    </svg>
                  </div>
                  <div className="flex-1 min-w-0">
                    <h3 className="text-lg font-bold text-slate-900 mb-1">
                      30+ checks that take hours to run by hand
                    </h3>
                    <p className="text-slate-500 text-[15px] leading-relaxed">
                      Information density, source citations, bot access, structured data, heading
                      hierarchy, freshness signals, and eight agent standards - everything that
                      decides whether an AI cites your page or skips it.
                    </p>
                  </div>
                </div>
              </motion.div>

              {/* Whole-site analysis */}
              <motion.div
                className="group bg-white rounded-2xl border border-slate-200 border-l-[3px] border-l-indigo-400 px-6 py-5 shadow-sm hover:shadow-md transition-shadow"
                variants={fadeInUp}
              >
                <div className="flex items-center gap-5">
                  <div className="w-12 h-12 bg-indigo-50 rounded-xl flex-shrink-0 flex items-center justify-center group-hover:bg-indigo-100 transition-colors">
                    <svg
                      className="w-6 h-6 text-indigo-600"
                      fill="currentColor"
                      viewBox="0 0 20 20"
                    >
                      <path
                        fillRule="evenodd"
                        d="M10 18a8 8 0 100-16 8 8 0 000 16zM4.332 8.027a6.012 6.012 0 011.912-2.706C6.512 5.73 6.974 6 7.5 6A1.5 1.5 0 019 7.5V8a2 2 0 004 0 2 2 0 011.523-1.943A5.977 5.977 0 0116 10c0 .34-.028.675-.083 1H15a2 2 0 00-2 2v2.197A5.973 5.973 0 0110 16v-2a2 2 0 00-2-2 2 2 0 01-2-2 2 2 0 00-1.668-1.973z"
                        clipRule="evenodd"
                      />
                    </svg>
                  </div>
                  <div className="flex-1 min-w-0">
                    <h3 className="text-lg font-bold text-slate-900 mb-1">
                      Or grade the whole domain, not one page
                    </h3>
                    <p className="text-slate-500 text-[15px] leading-relaxed">
                      The Site Health Report crawls your site, groups it into sections, and adds
                      checks a single page cannot answer: which AI crawlers robots.txt admits,
                      whether llms.txt covers your key pages, and which templates lost their
                      structured data. Rerun it each week and every run is diffed against the last.
                    </p>
                  </div>
                </div>
              </motion.div>

              {/* API */}
              <motion.div
                className="group bg-white rounded-2xl border border-slate-200 border-l-[3px] border-l-emerald-400 px-6 py-5 shadow-sm hover:shadow-md transition-shadow"
                variants={fadeInUp}
              >
                <div className="flex items-center gap-5">
                  <div className="w-12 h-12 bg-emerald-50 rounded-xl flex-shrink-0 flex items-center justify-center group-hover:bg-emerald-100 transition-colors">
                    <svg
                      className="w-6 h-6 text-emerald-600"
                      fill="currentColor"
                      viewBox="0 0 20 20"
                    >
                      <path
                        fillRule="evenodd"
                        d="M12.316 3.051a1 1 0 01.633 1.265l-4 12a1 1 0 11-1.898-.632l4-12a1 1 0 011.265-.633zM5.707 6.293a1 1 0 010 1.414L3.414 10l2.293 2.293a1 1 0 11-1.414 1.414l-3-3a1 1 0 010-1.414l3-3a1 1 0 011.414 0zm8.586 0a1 1 0 011.414 0l3 3a1 1 0 010 1.414l-3 3a1 1 0 11-1.414-1.414L16.586 10l-2.293-2.293a1 1 0 010-1.414z"
                        clipRule="evenodd"
                      />
                    </svg>
                  </div>
                  <div className="flex-1 min-w-0">
                    <h3 className="text-lg font-bold text-slate-900 mb-1">
                      Drop it into any pipeline
                    </h3>
                    <p className="text-slate-500 text-[15px] leading-relaxed">
                      Full REST API with the same analysis you get in the dashboard. Wire it into
                      your CI/CD, your monitoring stack, or your client reporting tools.
                    </p>
                  </div>
                </div>
              </motion.div>

              {/* MCP */}
              <motion.div
                className="group bg-white rounded-2xl border border-slate-200 border-l-[3px] border-l-violet-400 px-6 py-5 shadow-sm hover:shadow-md transition-shadow"
                variants={fadeInUp}
              >
                <div className="flex items-center gap-5">
                  <div className="w-12 h-12 bg-violet-50 rounded-xl flex-shrink-0 flex items-center justify-center group-hover:bg-violet-100 transition-colors">
                    <svg
                      className="w-6 h-6 text-violet-600"
                      fill="currentColor"
                      viewBox="0 0 20 20"
                    >
                      <path d="M13 7H7v6h6V7z" />
                      <path
                        fillRule="evenodd"
                        d="M7 2a1 1 0 012 0v1h2V2a1 1 0 112 0v1h2a2 2 0 012 2v2h1a1 1 0 110 2h-1v2h1a1 1 0 110 2h-1v2a2 2 0 01-2 2h-2v1a1 1 0 11-2 0v-1H9v1a1 1 0 11-2 0v-1H5a2 2 0 01-2-2v-2H2a1 1 0 110-2h1V9H2a1 1 0 010-2h1V5a2 2 0 012-2h2V2zM5 5h10v10H5V5z"
                        clipRule="evenodd"
                      />
                    </svg>
                  </div>
                  <div className="flex-1 min-w-0">
                    <h3 className="text-lg font-bold text-slate-900 mb-1">
                      Give your AI agent the keys
                    </h3>
                    <p className="text-slate-500 text-[15px] leading-relaxed">
                      Use Model Context Protocol to let your AI agent analyze pages, read scores,
                      and act on results without human involvement. This is how AI-native teams
                      operate.
                    </p>
                  </div>
                </div>
              </motion.div>
            </motion.div>
          </div>
        </section>

        {/* FAQ Section */}
        <section className="py-20 md:py-28 bg-white">
          <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
            <motion.div
              className="text-center mb-12"
              initial={isPrerendered ? false : { opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ duration: 0.5 }}
            >
              <h2 className="text-3xl md:text-4xl font-bold text-slate-900 mb-4">
                Frequently Asked Questions
              </h2>
              <p className="text-lg text-slate-600 max-w-2xl mx-auto leading-relaxed">
                Everything you need to know about optimizing your website for AI search engines and
                getting cited in AI-generated results.
              </p>
            </motion.div>

            <motion.div
              className="bg-white rounded-2xl shadow-lg shadow-slate-200/50 border border-slate-100 overflow-hidden"
              initial={isPrerendered ? false : { opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ duration: 0.5, delay: 0.1 }}
            >
              <Accordion type="single" collapsible className="w-full">
                <AccordionItem
                  value="item-1"
                  className="border-b border-slate-100 px-6 transition-colors hover:bg-slate-50/50"
                  data-testid="faq-item-1"
                >
                  <AccordionTrigger
                    className="text-left text-slate-900 hover:no-underline py-6 font-medium"
                    data-testid="faq-trigger-1"
                  >
                    How do I get cited as a source in Perplexity or ChatGPT?
                  </AccordionTrigger>
                  <AccordionContent className="text-slate-600 pb-6" data-testid="faq-content-1">
                    <p className="mb-3" data-testid="faq-answer-intro-1">
                      To increase your chances of being cited by AI search engines like Perplexity
                      or ChatGPT, you need to focus on three key areas. But first, understand that
                      traditional SEO practices serve as the foundation - if your site isn't
                      well-optimized for search engines, AI crawlers will struggle to find and
                      understand your content too.
                    </p>
                    <ul className="list-disc pl-5 space-y-2" data-testid="faq-answer-list-1">
                      <li>
                        <strong>Build on strong SEO fundamentals</strong> - Solid technical SEO
                        (page speed, mobile-friendliness, clean URLs, proper heading structure) is
                        the foundation that makes everything else work. AI search builds on top of
                        these same principles.
                      </li>
                      <li>
                        <strong>Create authoritative, well-researched content</strong> - AI models
                        prioritize sources that demonstrate expertise, include citations,
                        statistics, and quotes from credible experts.
                      </li>
                      <li>
                        <strong>Ensure your site is technically accessible</strong> - Make sure AI
                        crawlers can access your content by checking your robots.txt settings and
                        having a proper sitemap.
                      </li>
                      <li>
                        <strong>Use structured data</strong> - Implement Schema.org markup so AI can
                        easily understand the context, authorship, and topic of your content.
                      </li>
                    </ul>
                    <p className="mt-3" data-testid="faq-answer-summary-1">
                      Our analysis tool evaluates all these factors and gives you specific
                      recommendations to improve your citation potential.
                    </p>
                  </AccordionContent>
                </AccordionItem>

                <AccordionItem
                  value="item-2"
                  className="border-b border-slate-100 px-6 transition-colors hover:bg-slate-50/50"
                  data-testid="faq-item-2"
                >
                  <AccordionTrigger
                    className="text-left text-slate-900 hover:no-underline py-6 font-medium"
                    data-testid="faq-trigger-2"
                  >
                    Does Schema Markup actually help AI understand my site?
                  </AccordionTrigger>
                  <AccordionContent className="text-slate-600 pb-6" data-testid="faq-content-2">
                    <p className="mb-3" data-testid="faq-answer-intro-2">
                      Yes, Schema Markup (structured data) significantly helps AI systems understand
                      your content. Here's why it matters:
                    </p>
                    <ul className="list-disc pl-5 space-y-2" data-testid="faq-answer-list-2">
                      <li>
                        <strong>It provides explicit context</strong> - Schema tells AI exactly what
                        your content is about, whether it's an article, product, recipe, FAQ, or
                        other content type.
                      </li>
                      <li>
                        <strong>It identifies key entities</strong> - Author information,
                        organization details, and publication dates help AI assess your content's
                        credibility and freshness.
                      </li>
                      <li>
                        <strong>It structures relationships</strong> - AI can better understand how
                        different pieces of information on your page relate to each other.
                      </li>
                    </ul>
                    <p className="mt-3" data-testid="faq-answer-summary-2">
                      Our tool checks whether you have Schema Markup implemented and validates that
                      it's correctly formatted. We'll tell you exactly which Schema types are most
                      valuable for your content.
                    </p>
                  </AccordionContent>
                </AccordionItem>

                <AccordionItem
                  value="item-3"
                  className="border-b border-slate-100 px-6 transition-colors hover:bg-slate-50/50"
                  data-testid="faq-item-3"
                >
                  <AccordionTrigger
                    className="text-left text-slate-900 hover:no-underline py-6 font-medium"
                    data-testid="faq-trigger-3"
                  >
                    Should I block AI bots in my robots.txt or allow them?
                  </AccordionTrigger>
                  <AccordionContent className="text-slate-600 pb-6" data-testid="faq-content-3">
                    <p className="mb-3" data-testid="faq-answer-intro-3">
                      This depends on your goals. If you want your content to appear in AI search
                      results and be cited by tools like ChatGPT and Perplexity, you should{' '}
                      <strong>allow</strong> AI crawlers.
                    </p>
                    <p className="mb-3" data-testid="faq-answer-subheading-3">
                      Common AI crawler user-agents include:
                    </p>
                    <ul className="list-disc pl-5 space-y-1 mb-3" data-testid="faq-answer-list-3">
                      <li>GPTBot (OpenAI/ChatGPT)</li>
                      <li>PerplexityBot (Perplexity AI)</li>
                      <li>ClaudeBot (Anthropic)</li>
                      <li>Google-Extended (Google AI)</li>
                    </ul>
                    <p data-testid="faq-answer-summary-3">
                      Our analysis checks your robots.txt file and tells you exactly which AI
                      crawlers are currently allowed or blocked. If you're blocking bots
                      unintentionally, we'll flag it and show you how to fix it.
                    </p>
                  </AccordionContent>
                </AccordionItem>

                <AccordionItem
                  value="item-6"
                  className="border-b border-slate-100 px-6 transition-colors hover:bg-slate-50/50"
                  data-testid="faq-item-6"
                >
                  <AccordionTrigger
                    className="text-left text-slate-900 hover:no-underline py-6 font-medium"
                    data-testid="faq-trigger-6"
                  >
                    How are the results analyzed?
                  </AccordionTrigger>
                  <AccordionContent className="text-slate-600 pb-6" data-testid="faq-content-6">
                    <p className="mb-3" data-testid="faq-answer-intro-6">
                      Our analysis combines automated technical checks with AI content evaluation:
                    </p>
                    <ul className="list-disc pl-5 space-y-2" data-testid="faq-answer-list-6">
                      <li>
                        <strong>Content signals</strong> - We score 12 metrics: Facts & Details,
                        Filler Words, Heading Structure, Topic Focus, Links to Sources, Schema
                        Markup, Freshness, Originality, AI Text, Writing Style Match, Author Info,
                        and Tables and Lists.
                      </li>
                      <li>
                        <strong>Crawlability checks</strong> - We test JavaScript Rendering Gap, AI
                        Access Rules, Site Map, HTTPS Security, Firewall detection, Loading Speed,
                        Page Size, Meta Tags Restrictions, Paywall Block, and Internal Links.
                      </li>
                      <li>
                        <strong>AI summary</strong> - An AI model reads your full report and writes
                        a plain-language explanation of your biggest opportunities.
                      </li>
                    </ul>
                    <p className="mt-3" data-testid="faq-answer-summary-6">
                      Each factor is scored individually. You get an overall AI Readiness Score plus
                      separate breakdowns for Content and Crawlability.
                    </p>
                  </AccordionContent>
                </AccordionItem>

                <AccordionItem
                  value="item-7"
                  className="border-b border-slate-100 px-6 transition-colors hover:bg-slate-50/50"
                  data-testid="faq-item-7"
                >
                  <AccordionTrigger
                    className="text-left text-slate-900 hover:no-underline py-6 font-medium"
                    data-testid="faq-trigger-7"
                  >
                    Will I get actionable insights from the analysis?
                  </AccordionTrigger>
                  <AccordionContent className="text-slate-600 pb-6" data-testid="faq-content-7">
                    <p className="mb-3" data-testid="faq-answer-intro-7">
                      Absolutely. Our reports are designed to be practical, not just informational.
                      For every issue we identify, you'll receive:
                    </p>
                    <ul className="list-disc pl-5 space-y-2" data-testid="faq-answer-list-7">
                      <li>
                        <strong>Clear explanations</strong> - We tell you exactly what's working and
                        what needs improvement in plain language.
                      </li>
                      <li>
                        <strong>Priority rankings</strong> - Issues are organized by impact so you
                        know what to fix first.
                      </li>
                      <li>
                        <strong>Specific recommendations</strong> - Not just "add Schema Markup" but
                        which types of Schema would benefit your specific content.
                      </li>
                      <li>
                        <strong>Before/after guidance</strong> - Understand what a good
                        implementation looks like compared to your current state.
                      </li>
                    </ul>
                    <p className="mt-3" data-testid="faq-answer-summary-7">
                      Whether you're making changes yourself or working with a developer, the report
                      gives you everything you need to improve your AI visibility.
                    </p>
                  </AccordionContent>
                </AccordionItem>

                <AccordionItem
                  value="item-8"
                  className="border-b border-slate-100 px-6 transition-colors hover:bg-slate-50/50"
                  data-testid="faq-item-8"
                >
                  <AccordionTrigger
                    className="text-left text-slate-900 hover:no-underline py-6 font-medium"
                    data-testid="faq-trigger-8"
                  >
                    Which AI search engines are supported?
                  </AccordionTrigger>
                  <AccordionContent className="text-slate-600 pb-6" data-testid="faq-content-8">
                    <p className="mb-3" data-testid="faq-answer-intro-8">
                      Our analysis helps you optimize for all major AI search platforms, including:
                    </p>
                    <ul className="list-disc pl-5 space-y-1 mb-3" data-testid="faq-answer-list-8">
                      <li>
                        <strong>ChatGPT Search</strong> - OpenAI's browsing and search capabilities
                      </li>
                      <li>
                        <strong>Perplexity AI</strong> - Real-time AI-powered search with citations
                      </li>
                      <li>
                        <strong>Google AI Overviews</strong> - AI-generated summaries in Google
                        Search
                      </li>
                      <li>
                        <strong>Claude</strong> - Anthropic's AI assistant with web browsing
                      </li>
                      <li>
                        <strong>Microsoft Copilot</strong> - Bing-powered AI search
                      </li>
                    </ul>
                    <p data-testid="faq-answer-summary-8">
                      While each platform has slight differences, the core principles of good
                      content, technical accessibility, and authority signals apply across all of
                      them. Optimizing for one generally improves your visibility across all AI
                      search tools.
                    </p>
                  </AccordionContent>
                </AccordionItem>

                <AccordionItem
                  value="item-9"
                  className="border-b border-slate-100 px-6 transition-colors hover:bg-slate-50/50"
                  data-testid="faq-item-9"
                >
                  <AccordionTrigger
                    className="text-left text-slate-900 hover:no-underline py-6 font-medium"
                    data-testid="faq-trigger-9"
                  >
                    Can AI bots index websites that rely mostly on JavaScript rendering?
                  </AccordionTrigger>
                  <AccordionContent className="text-slate-600 pb-6" data-testid="faq-content-9">
                    <p className="mb-3" data-testid="faq-answer-intro-9">
                      This is a critical consideration. Most AI crawlers don't have{' '}
                      <strong> JavaScript rendering capabilities</strong>. Only Google, which means:
                    </p>
                    <ul className="list-disc pl-5 space-y-2" data-testid="faq-answer-list-9">
                      <li>
                        <strong>Server-side rendered content</strong> is typically indexed well
                      </li>
                      <li>
                        <strong>Client-side only content</strong> (React, Vue, Angular SPAs without
                        SSR) may be partially or completely invisible to AI crawlers
                      </li>
                      <li>
                        <strong>Dynamic content</strong> loaded after page load might not be
                        captured
                      </li>
                    </ul>
                    <p className="mt-3" data-testid="faq-answer-summary-9">
                      While Google and Bing have the resources to render JavaScript, many
                      AI-specific crawlers (like those from OpenAI and Anthropic) prefer "Raw HTML."
                      If your site relies on JS to display text, you risk being invisible to the
                      LLMs that power AI search results. We recommend using Server-Side Rendering
                      (SSR) or Static Site Generation (SSG) to ensure your content is "AI-readable"
                      from the millisecond a bot lands on your page.
                    </p>
                  </AccordionContent>
                </AccordionItem>

                <AccordionItem
                  value="item-10"
                  className="px-6 transition-colors hover:bg-slate-50/50"
                  data-testid="faq-item-10"
                >
                  <AccordionTrigger
                    className="text-left text-slate-900 hover:no-underline py-6 font-medium"
                    data-testid="faq-trigger-10"
                  >
                    Can your tool detect if my page uses JavaScript rendering?
                  </AccordionTrigger>
                  <AccordionContent className="text-slate-600 pb-6" data-testid="faq-content-10">
                    <p className="mb-3" data-testid="faq-answer-intro-10">
                      Yes! Our analysis includes JavaScript rendering detection. We compare:
                    </p>
                    <ul className="list-disc pl-5 space-y-2" data-testid="faq-answer-list-10">
                      <li>
                        <strong>Raw HTML response</strong> - What a basic crawler (or AI bot) sees
                        without executing JavaScript
                      </li>
                      <li>
                        <strong>Fully rendered page</strong> - What a browser sees after JavaScript
                        executes
                      </li>
                    </ul>
                    <p className="mt-3" data-testid="faq-answer-summary-10">
                      If there's a significant difference, we'll flag it and explain what content
                      might be invisible to AI crawlers. This helps you understand if you need to
                      implement SSR or make other changes to improve AI visibility.
                    </p>
                  </AccordionContent>
                </AccordionItem>

                <AccordionItem
                  value="item-11"
                  className="px-6 transition-colors hover:bg-slate-50/50"
                  data-testid="faq-item-11"
                >
                  <AccordionTrigger
                    className="text-left text-slate-900 hover:no-underline py-6 font-medium"
                    data-testid="faq-trigger-11"
                  >
                    Can AI agents use my website - and what is Agent Readiness?
                  </AccordionTrigger>
                  <AccordionContent className="text-slate-600 pb-6" data-testid="faq-content-11">
                    <p className="mb-3" data-testid="faq-answer-intro-11">
                      AI search engines read your site to cite it. AI agents go further - they query
                      it, book through it, and buy from it. Agent Readiness measures whether your
                      site supports the standards that make that possible.
                    </p>
                    <ul className="list-disc pl-5 space-y-2" data-testid="faq-answer-list-11">
                      <li>
                        <strong>Discovery:</strong> MCP Server Cards, A2A Agent Cards, and Agent
                        Skills tell agents what your site can do.
                      </li>
                      <li>
                        <strong>Interfaces:</strong> webMCP and NLWeb let agents call your site
                        directly instead of scraping it; Markdown responses cut their reading cost.
                      </li>
                      <li>
                        <strong>Commerce:</strong> UCP manifests and x402 micropayments let agents
                        transact with you.
                      </li>
                    </ul>
                    <p className="mt-3" data-testid="faq-answer-summary-11">
                      Almost no sites implement these yet, so we grade it as a pure bonus: each
                      detected standard adds a point to your total score (up to four), and missing
                      them never costs you anything. Every scan includes the check, free.
                    </p>
                  </AccordionContent>
                </AccordionItem>
                <AccordionItem
                  value="item-12"
                  className="border-t border-slate-100 px-6 transition-colors hover:bg-slate-50/50"
                  data-testid="faq-item-12"
                >
                  <AccordionTrigger
                    className="text-left text-slate-900 hover:no-underline py-6 font-medium"
                    data-testid="faq-trigger-12"
                  >
                    I built my site with Lovable, v0, Bolt or Cursor. Is it AI-ready?
                  </AccordionTrigger>
                  <AccordionContent className="text-slate-600 pb-6" data-testid="faq-content-12">
                    <p className="mb-3" data-testid="faq-answer-intro-12">
                      Often not, and the reason is the rendering mode rather than anything you
                      wrote. These tools default to React, and a React app without server rendering
                      serves crawlers an empty container plus a bundle. GPTBot, ClaudeBot and
                      PerplexityBot do not run that bundle.
                    </p>
                    <p className="mb-3" data-testid="faq-answer-body-12">
                      The catch is that Googlebot does render, so the site can rank normally in
                      Google while the AI crawlers receive nothing. Your analytics will not show
                      this.
                    </p>
                    <p data-testid="faq-answer-summary-12">
                      A scan reports the gap as a percentage and names the framework it detected, so
                      you know whether it is worth fixing before you touch the build.
                    </p>
                  </AccordionContent>
                </AccordionItem>

                <AccordionItem
                  value="item-13"
                  className="border-t border-slate-100 px-6 transition-colors hover:bg-slate-50/50"
                  data-testid="faq-item-13"
                >
                  <AccordionTrigger
                    className="text-left text-slate-900 hover:no-underline py-6 font-medium"
                    data-testid="faq-trigger-13"
                  >
                    Can you analyze my whole site, not just one page?
                  </AccordionTrigger>
                  <AccordionContent className="text-slate-600 pb-6" data-testid="faq-content-13">
                    <p className="mb-3" data-testid="faq-answer-intro-13">
                      Yes, that is the Site Health Report. Add a domain and we discover its pages
                      from the sitemap, its feeds, and a bounded crawl, classify each one by type,
                      and grade the site section by section.
                    </p>
                    <p className="mb-3" data-testid="faq-answer-body-13">
                      A domain run also answers questions a single page cannot: which of eight AI
                      crawlers your robots.txt admits, whether llms.txt lists the pages worth
                      quoting, and which page templates are missing their structured data.
                    </p>
                    <p data-testid="faq-answer-summary-13">
                      On paid plans you can rerun it once a week per site, and each run is diffed
                      against the last, so you see what moved rather than just where you stand.
                    </p>
                  </AccordionContent>
                </AccordionItem>
              </Accordion>
            </motion.div>
          </div>
        </section>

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
