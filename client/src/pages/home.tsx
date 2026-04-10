import { useState, useEffect } from 'react';
import { useLocation } from 'wouter';
import { UrlInputForm } from '@/components/url-input-form';
import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { useToast } from '@/hooks/use-toast';
import { analyzeUrl } from '@/lib/api';
import { queryClient, ApiError } from '@/lib/queryClient';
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
  AIViewPreview,
} from '@/components/homepage-previews';
import { setPageSEO } from '@/lib/seo';
import { trackEvent } from '@/lib/analytics';
import { AiTrafficCalculator } from '@/components/ai-traffic-calculator';

function HomeJsonLd() {
  const data = {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: 'GenReady',
    url: 'https://genready.ai',
    description:
      "AI Readiness Analyzer - Check your website's visibility to AI search engines like ChatGPT, Perplexity, and Google AI Overviews.",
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
    } catch (error: any) {
      const isApiError = error instanceof ApiError;
      const body = isApiError ? error.body : {};
      const message = error?.message || 'Failed to start analysis. Please try again.';
      const code = body?.code;

      if (code === 'ANONYMOUS_LIMIT_REACHED') {
        setShowSignupPrompt(true);
      } else if (code === 'DAILY_LIMIT_REACHED') {
        setUpgradePromptData({
          reason: 'daily_exhausted',
          resetAt: (body.resetAt as string | null | undefined) ?? null,
          plan: body.plan as string | undefined,
        });
        setShowUpgradePrompt(true);
      } else if (code === 'SCAN_LIMIT_REACHED') {
        setUpgradePromptData({
          reason: 'monthly_exhausted',
          resetAt: null,
          used: body.used as number | undefined,
          limit: (body.limit as number | null | undefined) ?? undefined,
          plan: body.plan as string | undefined,
        });
        setShowUpgradePrompt(true);
      } else if (message.includes('free scan') || message.includes('Sign up')) {
        // Fallback for older/legacy error messages without structured codes.
        setShowSignupPrompt(true);
      } else {
        setAnalyzeError(message);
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
                Find out how ChatGPT, Perplexity, and Google AI see your site - and what to fix so
                they cite you more.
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
                methods, same content extraction, same evaluation criteria. What they see, you see.
              </p>
            </motion.div>

            <div className="space-y-12 md:space-y-16">
              <AIReadinessPreview />
              <ContentAnalysisPreview />
              <CrawlabilityPreview />
              <AIViewPreview />
            </div>
          </div>
        </section>

        {/* AI Traffic Calculator */}
        <AiTrafficCalculator />

        {/* Key capabilities section */}
        <section className="py-20 md:py-28 bg-white">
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
                      Catch what AI crawlers can't read
                    </h3>
                    <p className="text-slate-500 text-[15px] leading-relaxed">
                      React, Next.js, Vue, and SPA frameworks can make your content invisible to AI
                      crawlers like GPTBot and PerplexityBot. We flag the problem and tell you
                      exactly how to fix it.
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
                      20+ checks that take hours to run manually
                    </h3>
                    <p className="text-slate-500 text-[15px] leading-relaxed">
                      Information density, source citations, bot access, structured data, heading
                      hierarchy, freshness signals - we check everything that determines whether an
                      AI will cite your page or skip it.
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

        {/* Benefits Section */}
        <section className="py-20 md:py-28 bg-gradient-to-br from-slate-50 via-blue-50/30 to-violet-50/20">
          <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8">
            <motion.div
              className="text-center mb-16"
              initial={isPrerendered ? false : { opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ duration: 0.5 }}
            >
              <h2 className="text-3xl md:text-4xl font-bold text-slate-900 mb-4">
                What happens when AI can't read your site
              </h2>
              <p className="text-lg text-slate-600 max-w-2xl mx-auto leading-relaxed">
                AI search is replacing traditional search for a growing share of queries. If your
                pages aren't optimized, you're losing traffic to competitors who are.
              </p>
            </motion.div>

            <motion.div
              className="space-y-6"
              variants={staggerContainer}
              initial={isPrerendered ? 'animate' : 'initial'}
              whileInView="animate"
              viewport={{ once: true, margin: '-50px' }}
            >
              {/* Benefit 1 */}
              <motion.div
                className="group bg-white rounded-2xl p-6 md:p-8 shadow-sm border border-slate-100 hover:shadow-xl hover:shadow-slate-200/50 transition-all duration-300 hover:-translate-y-1"
                variants={fadeInUp}
                data-testid="benefit-visibility"
              >
                <div className="flex items-start gap-5">
                  <div className="w-14 h-14 bg-gradient-to-br from-blue-400 to-blue-600 rounded-xl flex-shrink-0 flex items-center justify-center shadow-lg shadow-blue-500/30 group-hover:scale-110 transition-transform duration-300">
                    <svg className="w-7 h-7 text-white" fill="currentColor" viewBox="0 0 20 20">
                      <path d="M10 12a2 2 0 100-4 2 2 0 000 4z" />
                      <path
                        fillRule="evenodd"
                        d="M.458 10C1.732 5.943 5.522 3 10 3s8.268 2.943 9.542 7c-1.274 4.057-5.064 7-9.542 7S1.732 14.057.458 10zM14 10a4 4 0 11-8 0 4 4 0 018 0z"
                        clipRule="evenodd"
                      />
                    </svg>
                  </div>
                  <div className="flex-1">
                    <h3 className="text-xl font-bold text-slate-900 mb-2">
                      Your content disappears from AI answers
                    </h3>
                    <p className="text-slate-600 leading-relaxed">
                      ChatGPT, Perplexity, and Google AI Overviews cite sources they can crawl and
                      parse. If your page isn't optimized, it gets skipped - and a competitor's page
                      gets cited instead.
                    </p>
                  </div>
                </div>
              </motion.div>

              {/* Benefit 2 */}
              <motion.div
                className="group bg-white rounded-2xl p-6 md:p-8 shadow-sm border border-slate-100 hover:shadow-xl hover:shadow-slate-200/50 transition-all duration-300 hover:-translate-y-1"
                variants={fadeInUp}
                data-testid="benefit-traffic"
              >
                <div className="flex items-start gap-5">
                  <div className="w-14 h-14 bg-gradient-to-br from-emerald-400 to-emerald-600 rounded-xl flex-shrink-0 flex items-center justify-center shadow-lg shadow-emerald-500/30 group-hover:scale-110 transition-transform duration-300">
                    <svg className="w-7 h-7 text-white" fill="currentColor" viewBox="0 0 20 20">
                      <path
                        fillRule="evenodd"
                        d="M12 7a1 1 0 110-2h5a1 1 0 011 1v5a1 1 0 11-2 0V8.414l-4.293 4.293a1 1 0 01-1.414 0L8 10.414l-4.293 4.293a1 1 0 01-1.414-1.414l5-5a1 1 0 011.414 0L11 10.586 14.586 7H12z"
                        clipRule="evenodd"
                      />
                    </svg>
                  </div>
                  <div className="flex-1">
                    <h3 className="text-xl font-bold text-slate-900 mb-2">
                      You lose high-intent visitors to competitors
                    </h3>
                    <p className="text-slate-600 leading-relaxed">
                      People asking AI for recommendations are ready to act. When AI cites a
                      competitor instead of you, you lose visitors at the exact moment they're
                      making decisions.
                    </p>
                  </div>
                </div>
              </motion.div>

              {/* Benefit 4 */}
              <motion.div
                className="group bg-white rounded-2xl p-6 md:p-8 shadow-sm border border-slate-100 hover:shadow-xl hover:shadow-slate-200/50 transition-all duration-300 hover:-translate-y-1"
                variants={fadeInUp}
                data-testid="benefit-actionable"
              >
                <div className="flex items-start gap-5">
                  <div className="w-14 h-14 bg-gradient-to-br from-amber-400 to-orange-500 rounded-xl flex-shrink-0 flex items-center justify-center shadow-lg shadow-amber-500/30 group-hover:scale-110 transition-transform duration-300">
                    <svg className="w-7 h-7 text-white" fill="currentColor" viewBox="0 0 20 20">
                      <path
                        fillRule="evenodd"
                        d="M6 2a2 2 0 00-2 2v12a2 2 0 002 2h8a2 2 0 002-2V7.414A2 2 0 0015.414 6L12 2.586A2 2 0 0010.586 2H6zm5 6a1 1 0 10-2 0v2H7a1 1 0 100 2h2v2a1 1 0 102 0v-2h2a1 1 0 100-2h-2V8z"
                        clipRule="evenodd"
                      />
                    </svg>
                  </div>
                  <div className="flex-1">
                    <h3 className="text-xl font-bold text-slate-900 mb-2">
                      Fixing it manually takes hours per page
                    </h3>
                    <p className="text-slate-600 leading-relaxed">
                      Checking robots.txt, structured data, content density, JS rendering, heading
                      hierarchy - GenReady runs 20+ checks in 30 seconds and tells you exactly what
                      to fix first.
                    </p>
                  </div>
                </div>
              </motion.div>
            </motion.div>
          </div>
        </section>

        {/* Pain-solution bridge */}
        <section className="py-12 bg-white border-b border-slate-100">
          <div className="max-w-2xl mx-auto px-4 sm:px-6 text-center">
            <p className="text-lg text-slate-600 leading-relaxed">
              AI engines skip pages they can't crawl. They ignore content they can't parse. They
              cite competitors whose pages are optimized.{' '}
              <span className="font-semibold text-slate-900">
                GenReady shows you what's broken and what to fix first.
              </span>
            </p>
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
                  value="item-4"
                  className="border-b border-slate-100 px-6 transition-colors hover:bg-slate-50/50"
                  data-testid="faq-item-4"
                >
                  <AccordionTrigger
                    className="text-left text-slate-900 hover:no-underline py-6 font-medium"
                    data-testid="faq-trigger-4"
                  >
                    How do I track my "ranking" in AI search results?
                  </AccordionTrigger>
                  <AccordionContent className="text-slate-600 pb-6" data-testid="faq-content-4">
                    <p className="mb-3" data-testid="faq-answer-intro-4">
                      Unlike traditional search engines, AI search doesn't work on a fixed ranking
                      system. Instead, AI models decide which sources to cite based on the context
                      of each query. This makes tracking more nuanced.
                    </p>
                    <p className="mb-3" data-testid="faq-answer-subheading-4">
                      Here's what you can do:
                    </p>
                    <ul className="list-disc pl-5 space-y-2" data-testid="faq-answer-list-4">
                      <li>
                        <strong>Monitor referral traffic</strong> - Check your analytics for traffic
                        from domains like perplexity.ai, chatgpt.com, and other AI platforms.
                      </li>
                      <li>
                        <strong>Test specific queries</strong> - Regularly ask AI tools questions
                        related to your expertise and see if your site gets cited.
                      </li>
                      <li>
                        <strong>Track your AI readiness score</strong> - Use our tool periodically
                        to monitor improvements in your technical setup and content quality.
                      </li>
                    </ul>
                    <p className="mt-3" data-testid="faq-answer-summary-4">
                      Focus on creating the best possible content rather than chasing a specific
                      "rank" - AI will naturally cite you more as your authority grows.
                    </p>
                  </AccordionContent>
                </AccordionItem>

                <AccordionItem
                  value="item-5"
                  className="border-b border-slate-100 px-6 transition-colors hover:bg-slate-50/50"
                  data-testid="faq-item-5"
                >
                  <AccordionTrigger
                    className="text-left text-slate-900 hover:no-underline py-6 font-medium"
                    data-testid="faq-trigger-5"
                  >
                    I can't measure this in Google Analytics easily. How do I know it's working?
                  </AccordionTrigger>
                  <AccordionContent className="text-slate-600 pb-6" data-testid="faq-content-5">
                    <p data-testid="faq-answer-summary-5">
                      While it's harder to track than traditional SEO, consistent improvements in
                      your technical setup and content quality will lead to more AI citations over
                      time.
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
                        <strong>Crawlability checks</strong> - We test AI Content Visibility, AI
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
