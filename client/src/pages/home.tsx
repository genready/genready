import { useState, useEffect } from 'react';
import { useLocation } from 'wouter';
import { useAuth } from '@/hooks/use-auth';
import { reportPathFor } from '@/lib/app-paths';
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
import { HOME_QUESTIONS } from '@/components/home/questions';
import { faqPage } from '@/components/public/questions';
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
    faqPage(HOME_QUESTIONS),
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
  const { isAuthenticated } = useAuth();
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
      setLocation(reportPathFor(response.jobId, isAuthenticated));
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
              id="scan"
              className="scroll-mt-24"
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
