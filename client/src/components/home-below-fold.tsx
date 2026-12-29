import { m } from 'framer-motion';
import {
  AIReadinessPreview,
  ContentAnalysisPreview,
  CrawlabilityPreview,
  AgentReadinessPreview,
  AIViewPreview,
} from '@/components/homepage-previews';
import { TrustSection } from '@/components/trust-section';
import { BuiltWithAiSection, ClientWorkSection } from '@/components/audience-sections';
import { FiveQuestions } from '@/components/home/five-questions';
import { HOME_QUESTIONS } from '@/components/home/questions';
import { QuestionList } from '@/components/public/questions';
import { PublicSection } from '@/components/public/section';

const fadeInUp = {
  initial: { y: 20 },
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

/**
 * Everything on the homepage between the hero and the bottom call to action.
 * It takes no props and reads no changing state, so home.tsx can hydrate it
 * after the hero (see lib/defer-hydration.tsx).
 */
export function HomeBelowFold() {
  return (
    <>
      <FiveQuestions />

      {/* How it works Section */}
      <section className="py-20 md:py-28 bg-slate-50">
        <div className="max-w-page mx-auto px-4 sm:px-6 lg:px-8">
          <m.div
            className="text-center mb-16"
            initial={{ y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            transition={{ duration: 0.5 }}
          >
            <h2 className="text-3xl md:text-4xl font-bold text-slate-900 mb-4">How it works?</h2>
            <p className="text-lg text-slate-600 max-w-2xl mx-auto leading-relaxed">
              We load your page as raw HTML, like many AI bots do, and in a browser. We also look
              for 8 new standards for AI agents. Very few sites have them today.
            </p>
          </m.div>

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
      <section className="py-20 md:py-28 bg-gradient-to-br from-blue-50/30 via-white to-slate-50">
        <div className="max-w-read mx-auto px-4 sm:px-6 lg:px-8">
          <m.div
            className="text-center mb-14"
            initial={{ y: 20 }}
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
          </m.div>

          <m.div
            className="space-y-4"
            variants={staggerContainer}
            initial="initial"
            whileInView="animate"
            viewport={{ once: true, margin: '-50px' }}
          >
            {/* JS rendering detection */}
            <m.div
              className="group bg-white rounded-xl border border-slate-200 border-l-[3px] border-l-amber-400 px-6 py-5 shadow-sm hover:shadow-md transition-shadow"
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
                    How much text needs JavaScript
                  </h3>
                  <p className="text-slate-500 text-[15px] leading-relaxed">
                    We load your page twice, once as raw HTML and once in a real browser, and report
                    the difference. In tests, the bots of OpenAI, Anthropic and Perplexity read only
                    the raw HTML. We name the framework too, so the fix matches whether you shipped
                    Next.js, Vue, Angular or a plain Vite app.
                  </p>
                </div>
              </div>
            </m.div>

            {/* Content & Crawlability */}
            <m.div
              className="group bg-white rounded-xl border border-slate-200 border-l-[3px] border-l-blue-400 px-6 py-5 shadow-sm hover:shadow-md transition-shadow"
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
                    hierarchy, freshness signals, and eight agent standards. The checks find things
                    that can stop an AI from reading or quoting your page.
                  </p>
                </div>
              </div>
            </m.div>

            {/* Whole-site analysis */}
            <m.div
              className="group bg-white rounded-xl border border-slate-200 border-l-[3px] border-l-blue-400 px-6 py-5 shadow-sm hover:shadow-md transition-shadow"
              variants={fadeInUp}
            >
              <div className="flex items-center gap-5">
                <div className="w-12 h-12 bg-blue-50 rounded-xl flex-shrink-0 flex items-center justify-center group-hover:bg-blue-100 transition-colors">
                  <svg className="w-6 h-6 text-blue-600" fill="currentColor" viewBox="0 0 20 20">
                    <path
                      fillRule="evenodd"
                      d="M10 18a8 8 0 100-16 8 8 0 000 16zM4.332 8.027a6.012 6.012 0 011.912-2.706C6.512 5.73 6.974 6 7.5 6A1.5 1.5 0 019 7.5V8a2 2 0 004 0 2 2 0 011.523-1.943A5.977 5.977 0 0116 10c0 .34-.028.675-.083 1H15a2 2 0 00-2 2v2.197A5.973 5.973 0 0110 16v-2a2 2 0 00-2-2 2 2 0 01-2-2 2 2 0 00-1.668-1.973z"
                      clipRule="evenodd"
                    />
                  </svg>
                </div>
                <div className="flex-1 min-w-0">
                  <h3 className="text-lg font-bold text-slate-900 mb-1">
                    Or grade the whole site, not one page
                  </h3>
                  <p className="text-slate-500 text-[15px] leading-relaxed">
                    The Site Health Report crawls your site, groups it into sections, and adds
                    checks a single page cannot answer: which AI crawlers robots.txt admits, whether
                    llms.txt covers your key pages, and which templates lost their structured data.
                    Rerun it each week and every run is diffed against the last.
                  </p>
                </div>
              </div>
            </m.div>

            {/* AI bot visits */}
            <m.div
              className="group bg-white rounded-xl border border-slate-200 border-l-[3px] border-l-rose-400 px-6 py-5 shadow-sm hover:shadow-md transition-shadow"
              variants={fadeInUp}
            >
              <div className="flex items-center gap-5">
                <div className="w-12 h-12 bg-rose-50 rounded-xl flex-shrink-0 flex items-center justify-center group-hover:bg-rose-100 transition-colors">
                  <svg className="w-6 h-6 text-rose-600" fill="currentColor" viewBox="0 0 20 20">
                    <path
                      fillRule="evenodd"
                      d="M13.477 14.89A6 6 0 015.11 6.524l8.367 8.368zm1.414-1.414L6.524 5.11a6 6 0 018.367 8.367zM18 10a8 8 0 11-16 0 8 8 0 0116 0z"
                      clipRule="evenodd"
                    />
                  </svg>
                </div>
                <div className="flex-1 min-w-0">
                  <h3 className="text-lg font-bold text-slate-900 mb-1">
                    See which AI bots your firewall turns away
                  </h3>
                  <p className="text-slate-500 text-[15px] leading-relaxed">
                    On paid plans, connect Cloudflare once and see which AI bots read your pages and
                    which ones your site refused. A firewall can refuse a bot that your robots.txt
                    allows, and a robots.txt check does not find it.
                  </p>
                </div>
              </div>
            </m.div>

            {/* API */}
            <m.div
              className="group bg-white rounded-xl border border-slate-200 border-l-[3px] border-l-emerald-400 px-6 py-5 shadow-sm hover:shadow-md transition-shadow"
              variants={fadeInUp}
            >
              <div className="flex items-center gap-5">
                <div className="w-12 h-12 bg-emerald-50 rounded-xl flex-shrink-0 flex items-center justify-center group-hover:bg-emerald-100 transition-colors">
                  <svg className="w-6 h-6 text-emerald-700" fill="currentColor" viewBox="0 0 20 20">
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
                    Full REST API with the same analysis you get in the dashboard. Wire it into your
                    CI/CD, your monitoring stack, or your client reporting tools.
                  </p>
                </div>
              </div>
            </m.div>

            {/* MCP */}
            <m.div
              className="group bg-white rounded-xl border border-slate-200 border-l-[3px] border-l-blue-400 px-6 py-5 shadow-sm hover:shadow-md transition-shadow"
              variants={fadeInUp}
            >
              <div className="flex items-center gap-5">
                <div className="w-12 h-12 bg-blue-50 rounded-xl flex-shrink-0 flex items-center justify-center group-hover:bg-blue-100 transition-colors">
                  <svg className="w-6 h-6 text-blue-600" fill="currentColor" viewBox="0 0 20 20">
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
                    Use Model Context Protocol to let your AI agent analyze pages, read scores, and
                    act on results without human involvement. This is how AI-native teams operate.
                  </p>
                </div>
              </div>
            </m.div>
          </m.div>
        </div>
      </section>

      <PublicSection id="faq" title="Questions people ask" tone="white">
        <div className="mt-8">
          <QuestionList items={HOME_QUESTIONS} />
        </div>
      </PublicSection>
    </>
  );
}
