import { m } from 'framer-motion';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion';
import {
  AIReadinessPreview,
  ContentAnalysisPreview,
  CrawlabilityPreview,
  AgentReadinessPreview,
  AIViewPreview,
} from '@/components/homepage-previews';
import { TrustSection } from '@/components/trust-section';
import { BuiltWithAiSection, ClientWorkSection } from '@/components/audience-sections';
import { SourceLink } from '@/components/source-link';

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
      {/* How it works Section */}
      <section className="py-20 md:py-28 bg-slate-50">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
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
      <section className="py-20 md:py-28 bg-gradient-to-br from-violet-50/30 via-white to-slate-50">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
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
                    hierarchy, freshness signals, and eight agent standards. The checks find things
                    that can stop an AI from reading or quoting your page.
                  </p>
                </div>
              </div>
            </m.div>

            {/* Whole-site analysis */}
            <m.div
              className="group bg-white rounded-2xl border border-slate-200 border-l-[3px] border-l-indigo-400 px-6 py-5 shadow-sm hover:shadow-md transition-shadow"
              variants={fadeInUp}
            >
              <div className="flex items-center gap-5">
                <div className="w-12 h-12 bg-indigo-50 rounded-xl flex-shrink-0 flex items-center justify-center group-hover:bg-indigo-100 transition-colors">
                  <svg className="w-6 h-6 text-indigo-600" fill="currentColor" viewBox="0 0 20 20">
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
                    checks a single page cannot answer: which AI crawlers robots.txt admits, whether
                    llms.txt covers your key pages, and which templates lost their structured data.
                    Rerun it each week and every run is diffed against the last.
                  </p>
                </div>
              </div>
            </m.div>

            {/* AI bot visits */}
            <m.div
              className="group bg-white rounded-2xl border border-slate-200 border-l-[3px] border-l-rose-400 px-6 py-5 shadow-sm hover:shadow-md transition-shadow"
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
              className="group bg-white rounded-2xl border border-slate-200 border-l-[3px] border-l-emerald-400 px-6 py-5 shadow-sm hover:shadow-md transition-shadow"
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
              className="group bg-white rounded-2xl border border-slate-200 border-l-[3px] border-l-violet-400 px-6 py-5 shadow-sm hover:shadow-md transition-shadow"
              variants={fadeInUp}
            >
              <div className="flex items-center gap-5">
                <div className="w-12 h-12 bg-violet-50 rounded-xl flex-shrink-0 flex items-center justify-center group-hover:bg-violet-100 transition-colors">
                  <svg className="w-6 h-6 text-violet-600" fill="currentColor" viewBox="0 0 20 20">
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

      {/* FAQ Section */}
      <section className="py-20 md:py-28 bg-white">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
          <m.div
            className="text-center mb-12"
            initial={{ y: 20 }}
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
          </m.div>

          <m.div
            className="bg-white rounded-2xl shadow-lg shadow-slate-200/50 border border-slate-100 overflow-hidden"
            initial={{ y: 20 }}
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
                    No single trick gets you cited. These four things make sense:
                  </p>
                  <ul className="list-disc pl-5 space-y-2" data-testid="faq-answer-list-1">
                    <li>
                      <strong>Let the AI search bots in</strong> - AI tools can only cite pages they
                      can fetch. Allow OAI-SearchBot, ChatGPT-User, PerplexityBot, Perplexity-User,
                      Claude-SearchBot and Claude-User in robots.txt. Avoid bot walls, and put your
                      content in the HTML, not only in JavaScript. Blocking training bots such as
                      GPTBot is your choice.
                    </li>
                    <li>
                      <strong>Answer the question directly</strong> - It helps when the title and a
                      paragraph match the question people ask. Put the answer first, in plain words.
                    </li>
                    <li>
                      <strong>Be findable</strong> - An AI search tool looks for pages first and
                      cites from what it finds. So work on your normal search results too.
                    </li>
                    <li>
                      <strong>Keep it current</strong> - For time-sensitive topics, show a visible
                      date and update the page when facts change.
                    </li>
                  </ul>
                  <p className="mt-3" data-testid="faq-answer-summary-1">
                    Our analysis checks whether AI crawlers can reach and read your pages and how
                    easy your content is to extract and quote, then tells you what to fix first.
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
                    It helps machines read your page, but it is not a shortcut to AI citations.
                  </p>
                  <ul className="list-disc pl-5 space-y-2" data-testid="faq-answer-list-2">
                    <li>
                      <strong>What it does well</strong> - Schema states key facts explicitly:
                      content type, author, dates, and product prices. Google uses it for rich
                      results, and a program can read product data from it.
                    </li>
                    <li>
                      <strong>What it does not do</strong> -{' '}
                      <SourceLink source="ahrefsSchema">A study by Ahrefs</SourceLink> (May 2026)
                      looked at 1,885 pages that added JSON-LD. AI search tools did not cite them
                      more often after that.
                    </li>
                    <li>
                      <strong>Where to focus</strong> - Use schema for accurate, machine-readable
                      facts. For citations, focus on crawler access and direct answers.
                    </li>
                  </ul>
                  <p className="mt-3" data-testid="faq-answer-summary-2">
                    Our tool checks that your Schema Markup is present, valid, and matches the page
                    type, so the facts machines read about your page are correct.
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
                    results and be cited by tools like ChatGPT and Perplexity,{' '}
                    <strong>allow</strong> the bots of AI search.
                  </p>
                  <p className="mb-3" data-testid="faq-answer-subheading-3">
                    These are the main ones:
                  </p>
                  <ul className="list-disc pl-5 space-y-1 mb-3" data-testid="faq-answer-list-3">
                    <li>OAI-SearchBot and ChatGPT-User (OpenAI)</li>
                    <li>PerplexityBot (Perplexity)</li>
                    <li>Claude-SearchBot (Anthropic)</li>
                  </ul>
                  <p className="mb-3">
                    Training crawlers such as GPTBot and CCBot are a separate choice. You can block
                    them and still be cited.
                  </p>
                  <p data-testid="faq-answer-summary-3">
                    Our analysis checks your robots.txt file and tells you exactly which AI crawlers
                    are currently allowed or blocked. If you're blocking bots unintentionally, we'll
                    flag it and show you how to fix it.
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
                      Filler Words, Heading Structure, Topic Focus, Links to Sources, Schema Markup,
                      Freshness, Originality, AI Text, Writing Style Match, Author Info, and Tables
                      and Lists.
                    </li>
                    <li>
                      <strong>Crawlability checks</strong> - We test JavaScript Rendering Gap, AI
                      Access Rules, Site Map, HTTPS Security, Firewall detection, Loading Speed,
                      Page Size, Meta Tags Restrictions, Paywall Block, and Internal Links.
                    </li>
                    <li>
                      <strong>AI summary</strong> - An AI model reads your full report and writes a
                      plain-language explanation of your biggest opportunities.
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
                      <strong>Before/after guidance</strong> - Understand what a good implementation
                      looks like compared to your current state.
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
                    The checks are about what these tools have in common: a bot must reach the page
                    and get its text.
                  </p>
                  <ul className="list-disc pl-5 space-y-1 mb-3" data-testid="faq-answer-list-8">
                    <li>
                      <strong>ChatGPT Search</strong> - OpenAI's browsing and search capabilities
                    </li>
                    <li>
                      <strong>Perplexity AI</strong> - Real-time AI-powered search with citations
                    </li>
                    <li>
                      <strong>Google AI Overviews</strong> - AI-generated summaries in Google Search
                    </li>
                    <li>
                      <strong>Claude</strong> - Anthropic's AI assistant with web browsing
                    </li>
                    <li>
                      <strong>Microsoft Copilot</strong> - Bing-powered AI search
                    </li>
                  </ul>
                  <p data-testid="faq-answer-summary-8">
                    Each tool chooses its sources in its own way.{' '}
                    <SourceLink source="googleAiSources">
                      Google describes the main steps
                    </SourceLink>
                    , and we know of no tool that publishes the full rules. A page that a bot can
                    read, with clear facts and sources, is a good start for all of them.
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
                    Some can, and many do not.{' '}
                    <SourceLink source="vercelCrawlers">Tests by Vercel and MERJ</SourceLink>{' '}
                    (December 2024) showed that the bots of OpenAI, Anthropic and Perplexity read
                    only the raw HTML. Googlebot and Bingbot can run JavaScript. This means:
                  </p>
                  <ul className="list-disc pl-5 space-y-2" data-testid="faq-answer-list-9">
                    <li>
                      <strong>Text that the server sends</strong> is safe in every case
                    </li>
                    <li>
                      <strong>Client-side only content</strong> (React, Vue, Angular SPAs without
                      SSR) may be missing, in part or completely, for a bot without JavaScript
                    </li>
                    <li>
                      <strong>Dynamic content</strong> loaded after page load might not be captured
                    </li>
                  </ul>
                  <p className="mt-3" data-testid="faq-answer-summary-9">
                    The crawler pages of OpenAI, Anthropic and Perplexity do not say this, and it
                    can change. We recommend Server-Side Rendering (SSR) or Static Site Generation
                    (SSG), so that your text is in the raw HTML.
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
                      <strong>Raw HTML response</strong> - What a bot without JavaScript gets
                    </li>
                    <li>
                      <strong>Fully rendered page</strong> - What a browser sees after JavaScript
                      executes
                    </li>
                  </ul>
                  <p className="mt-3" data-testid="faq-answer-summary-10">
                    If the difference is large, the report shows it and says how much text a bot
                    without JavaScript would miss. Then you know if you need SSR or another change.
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
                    AI search engines read your site to cite it. An AI agent can also do things on a
                    site, like book or buy. Agent Readiness looks for eight new standards that are
                    made for this. We do not know which ones will stay.
                  </p>
                  <ul className="list-disc pl-5 space-y-2" data-testid="faq-answer-list-11">
                    <li>
                      <strong>Discovery:</strong> MCP Server Cards, A2A Agent Cards, and Agent
                      Skills are files that say what your site can do.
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
                    It depends on how the site makes its pages, not on your text. A React app
                    without server rendering sends an empty page and a bundle. In tests, the bots of
                    OpenAI, Anthropic and Perplexity did not run that bundle.
                  </p>
                  <p className="mb-3" data-testid="faq-answer-body-12">
                    The catch is that Googlebot does render, so the site can rank normally in Google
                    while other bots get an empty page.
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
                    Yes, that is the Site Health Report. Add a domain and we discover its pages from
                    the sitemap, its feeds, and a bounded crawl, classify each one by type, and
                    grade the site section by section.
                  </p>
                  <p className="mb-3" data-testid="faq-answer-body-13">
                    A domain run also answers questions a single page cannot: which of 11 AI bots
                    your robots.txt lets in, whether llms.txt lists the pages worth quoting, and
                    which page templates are missing their structured data.
                  </p>
                  <p data-testid="faq-answer-summary-13">
                    On paid plans you can rerun it once a week per site, and each run is diffed
                    against the last, so you see what moved rather than just where you stand.
                  </p>
                </AccordionContent>
              </AccordionItem>
            </Accordion>
          </m.div>
        </div>
      </section>
    </>
  );
}
