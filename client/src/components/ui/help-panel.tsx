/**
 * HelpPanel — contextual slide-out panel for report explanations.
 *
 * Usage:
 *   const { openHelp } = useHelpPanel();
 *   <button onClick={() => openHelp('content-visibility')}>Learn more</button>
 *   <HelpPanel />   ← mount once at the report root
 *
 * Content articles are defined in helpArticles below.
 * Add new articles here as the report grows.
 */

import { createContext, useContext, useState, useCallback, ReactNode } from "react";
import { X, BookOpen, ExternalLink } from "lucide-react";

// ── Article registry ───────────────────────────────────────────────────────

export type HelpArticleId =
  | 'content-visibility'
  | 'ai-crawlers-explained'
  | 'quotes-and-stats'
  | 'javascript-rendering'
  | 'structured-data';

interface HelpArticle {
  id: HelpArticleId;
  title: string;
  readTime: string;
  content: ReactNode;
}

// ── Article content ────────────────────────────────────────────────────────

const articles: Record<HelpArticleId, HelpArticle> = {

  'content-visibility': {
    id: 'content-visibility',
    title: 'Why Some Content Is Invisible to AI',
    readTime: '3 min read',
    content: (
      <div className="space-y-6 text-sm text-slate-700 leading-relaxed">

        <section>
          <h3 className="font-semibold text-slate-900 text-base mb-2">The librarian vs. the speed-reader</h3>
          <p>
            Imagine two people reading your website. The first is a <strong>speed-reader</strong> — they grab a printout of
            your page (the raw HTML), skim the main article, and move on. The second is a <strong>librarian</strong> who
            sits down with a full browser, clicks around, and reads everything including the sidebars.
          </p>
          <p className="mt-2">
            <strong>Most AI crawlers are speed-readers.</strong> Tools like ChatGPT's GPTBot, Anthropic's ClaudeBot,
            and Perplexity's crawler download the raw HTML and extract only the main article body. They skip
            sidebars, testimonial carousels, and anything that requires JavaScript to load.
          </p>
        </section>

        <section>
          <h3 className="font-semibold text-slate-900 text-base mb-3">Three visibility tiers</h3>
          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200">
                <tr>
                  <th className="text-left px-3 py-2 font-semibold text-slate-600">Tier</th>
                  <th className="text-left px-3 py-2 font-semibold text-slate-600">Where is it?</th>
                  <th className="text-left px-3 py-2 font-semibold text-slate-600">AI sees it?</th>
                  <th className="text-left px-3 py-2 font-semibold text-slate-600">Score impact</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                <tr className="bg-emerald-50/50">
                  <td className="px-3 py-2.5 font-medium text-emerald-700">✅ Visible</td>
                  <td className="px-3 py-2.5">Main article body</td>
                  <td className="px-3 py-2.5 text-emerald-700 font-medium">Yes — full credit</td>
                  <td className="px-3 py-2.5">100%</td>
                </tr>
                <tr className="bg-amber-50/50">
                  <td className="px-3 py-2.5 font-medium text-amber-700">⚠️ Outside main content</td>
                  <td className="px-3 py-2.5">Sidebars, footers, widgets</td>
                  <td className="px-3 py-2.5 text-amber-700 font-medium">Partial — some bots skip it</td>
                  <td className="px-3 py-2.5">25%</td>
                </tr>
                <tr className="bg-red-50/50">
                  <td className="px-3 py-2.5 font-medium text-red-700">❌ Invisible to AI</td>
                  <td className="px-3 py-2.5">JavaScript-only content</td>
                  <td className="px-3 py-2.5 text-red-700 font-medium">No — never seen</td>
                  <td className="px-3 py-2.5">0%</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <section>
          <h3 className="font-semibold text-slate-900 text-base mb-3">Which AI crawlers behave how?</h3>
          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200">
                <tr>
                  <th className="text-left px-3 py-2 font-semibold text-slate-600">Crawler</th>
                  <th className="text-left px-3 py-2 font-semibold text-slate-600">Used by</th>
                  <th className="text-left px-3 py-2 font-semibold text-slate-600">Reads JS?</th>
                  <th className="text-left px-3 py-2 font-semibold text-slate-600">Reads sidebars?</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                <tr><td className="px-3 py-2">GPTBot</td><td className="px-3 py-2">ChatGPT</td><td className="px-3 py-2 text-red-600">No</td><td className="px-3 py-2 text-amber-600">Rarely</td></tr>
                <tr><td className="px-3 py-2">ClaudeBot</td><td className="px-3 py-2">Claude / Anthropic</td><td className="px-3 py-2 text-red-600">No</td><td className="px-3 py-2 text-amber-600">Rarely</td></tr>
                <tr><td className="px-3 py-2">PerplexityBot</td><td className="px-3 py-2">Perplexity</td><td className="px-3 py-2 text-red-600">No</td><td className="px-3 py-2 text-amber-600">Rarely</td></tr>
                <tr><td className="px-3 py-2">Googlebot</td><td className="px-3 py-2">Google AI Overview</td><td className="px-3 py-2 text-emerald-600">Yes</td><td className="px-3 py-2 text-emerald-600">Yes</td></tr>
                <tr><td className="px-3 py-2">Bingbot</td><td className="px-3 py-2">Copilot / Bing</td><td className="px-3 py-2 text-emerald-600">Yes</td><td className="px-3 py-2 text-amber-600">Partial</td></tr>
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-xs text-slate-500">
            ~80% of AI traffic comes from bots that don't execute JavaScript and focus on the main content area only.
          </p>
        </section>

        <section className="bg-blue-50 border border-blue-200 rounded-lg p-4">
          <h3 className="font-semibold text-blue-900 mb-2">💡 The practical takeaway</h3>
          <p className="text-blue-800">
            For your content to appear in AI-generated answers, your most important quotes, statistics,
            and key claims need to be inside the <strong>main article body</strong> — not in sidebars,
            popups, or loaded by JavaScript after the page loads.
          </p>
        </section>
      </div>
    ),
  },

  'quotes-and-stats': {
    id: 'quotes-and-stats',
    title: 'Quotes & Statistics: What AI Sees (and What It Misses)',
    readTime: '4 min read',
    content: (
      <div className="space-y-6 text-sm text-slate-700 leading-relaxed">

        <section>
          <h3 className="font-semibold text-slate-900 text-base mb-2">Why quotes and stats matter for AI</h3>
          <p>
            When an AI like ChatGPT or Perplexity answers a question, it doesn't just copy text — it looks for
            <strong> specific, citable evidence</strong>: expert quotes, percentages, research findings, and concrete numbers.
            Pages that contain this type of content are far more likely to be cited in AI responses.
          </p>
          <p className="mt-2">
            Think of it like a journalist writing an article. They want to quote experts and back up claims
            with data. AI works the same way — it's looking for the "quotable" parts of your page.
          </p>
        </section>

        <section>
          <h3 className="font-semibold text-slate-900 text-base mb-3">Where you put them matters as much as having them</h3>

          <div className="space-y-3">
            <div className="border border-emerald-200 bg-emerald-50 rounded-lg p-3">
              <p className="font-semibold text-emerald-800 mb-1">✅ AI will see this</p>
              <pre className="text-xs text-slate-700 whitespace-pre-wrap font-mono bg-white border border-emerald-200 rounded p-2">
{`<article>
  <p>According to our 2024 survey,
  <strong>87% of marketers</strong> now use AI
  tools weekly.</p>

  <blockquote>
    "AI has fundamentally changed how we
    think about content strategy."
    <cite>— Jane Smith, CMO at Acme Corp</cite>
  </blockquote>
</article>`}
              </pre>
            </div>

            <div className="border border-red-200 bg-red-50 rounded-lg p-3">
              <p className="font-semibold text-red-800 mb-1">❌ AI will likely miss this</p>
              <pre className="text-xs text-slate-700 whitespace-pre-wrap font-mono bg-white border border-red-200 rounded p-2">
{`<!-- Testimonial carousel loaded by JS -->
<div id="testimonials-widget"
     data-load="lazy">
  <!-- Content injected here by React -->
</div>

<!-- Sidebar stat widget -->
<aside class="sidebar">
  <div class="stat-box">87% marketers</div>
</aside>`}
              </pre>
            </div>
          </div>
        </section>

        <section>
          <h3 className="font-semibold text-slate-900 text-base mb-3">How to fix it</h3>
          <div className="space-y-2">
            {[
              { icon: '1', tip: 'Move your best quote from a testimonial carousel into the article body using a <blockquote> element.' },
              { icon: '2', tip: 'Add the statistic directly in a paragraph with context: "In our 2024 study, 87% of users..." is far better than a styled stat box.' },
              { icon: '3', tip: 'If you use a JS framework (React, Vue, etc.), enable Server-Side Rendering (SSR) so the content exists in the HTML before JavaScript runs.' },
              { icon: '4', tip: 'Use <cite> tags inside blockquotes to attribute quotes to sources — this gives AI extra confidence to cite you.' },
            ].map((item) => (
              <div key={item.icon} className="flex gap-3">
                <span className="flex-shrink-0 w-6 h-6 rounded-full bg-blue-600 text-white text-xs font-bold flex items-center justify-center">{item.icon}</span>
                <p className="text-slate-700">{item.tip}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="bg-amber-50 border border-amber-200 rounded-lg p-4">
          <h3 className="font-semibold text-amber-900 mb-2">⚠️ "Outside main content" — what does that mean?</h3>
          <p className="text-amber-800">
            This means your quote or statistic IS in the page HTML (any bot can technically read it),
            but it's in a sidebar, footer, or widget area that AI extractors typically skip because
            they focus on the article body. Moving it into the main article will immediately
            improve its AI visibility score.
          </p>
        </section>
      </div>
    ),
  },

  'javascript-rendering': {
    id: 'javascript-rendering',
    title: 'JavaScript & AI Crawlers: The Invisible Content Problem',
    readTime: '4 min read',
    content: (
      <div className="space-y-6 text-sm text-slate-700 leading-relaxed">

        <section>
          <h3 className="font-semibold text-slate-900 text-base mb-2">What is JavaScript rendering?</h3>
          <p>
            Modern websites often use JavaScript frameworks (React, Vue, Angular, Next.js) that build the
            page content in the user's browser. When you visit the site in Chrome, you see the full page.
            But when an AI bot visits, it often sees only the initial HTML skeleton — before JavaScript has run.
          </p>
        </section>

        <section>
          <h3 className="font-semibold text-slate-900 text-base mb-3">What an AI bot actually downloads</h3>
          <div className="grid grid-cols-2 gap-3">
            <div className="border border-slate-200 rounded-lg p-3">
              <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-2">🤖 What the AI bot gets</p>
              <pre className="text-xs text-slate-600 whitespace-pre-wrap font-mono">
{`<html>
<body>
  <div id="root">
    <!-- Loading... -->
  </div>
  <script src="app.js"></script>
</body>
</html>`}
              </pre>
              <p className="text-xs text-red-600 mt-2 font-medium">Empty — no real content</p>
            </div>
            <div className="border border-slate-200 rounded-lg p-3">
              <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-2">👤 What you see in Chrome</p>
              <pre className="text-xs text-slate-600 whitespace-pre-wrap font-mono">
{`<html>
<body>
  <article>
    <h1>Your Article</h1>
    <p>All your content...</p>
    <blockquote>Your quote</blockquote>
    <p>87% of users...</p>
  </article>
</body>
</html>`}
              </pre>
              <p className="text-xs text-emerald-600 mt-2 font-medium">Full content visible</p>
            </div>
          </div>
          <p className="mt-3 text-xs text-slate-500 text-center">
            This gap — between what bots see and what humans see — is called the <strong>AI Visibility Gap</strong>.
          </p>
        </section>

        <section>
          <h3 className="font-semibold text-slate-900 text-base mb-3">The solution: Server-Side Rendering (SSR)</h3>
          <p>
            SSR means the server builds the full HTML page before sending it — so bots and users both
            receive complete content immediately. The most popular frameworks all support this:
          </p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            {[
              { fw: 'Next.js', note: 'React with SSR built-in' },
              { fw: 'Nuxt', note: 'Vue with SSR built-in' },
              { fw: 'Astro', note: 'Static + partial hydration' },
              { fw: 'SvelteKit', note: 'Svelte with SSR built-in' },
              { fw: 'Gatsby', note: 'React static site generator' },
              { fw: 'Remix', note: 'React SSR focused' },
            ].map(({ fw, note }) => (
              <div key={fw} className="flex items-center gap-2 bg-emerald-50 border border-emerald-200 rounded px-3 py-2">
                <span className="text-emerald-600 font-bold text-xs">✓</span>
                <div>
                  <p className="font-semibold text-slate-900 text-xs">{fw}</p>
                  <p className="text-slate-500 text-xs">{note}</p>
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="bg-blue-50 border border-blue-200 rounded-lg p-4">
          <h3 className="font-semibold text-blue-900 mb-2">💡 Not a developer? Here's what to tell yours</h3>
          <p className="text-blue-800">
            "Our content isn't visible to AI crawlers because it's rendered by JavaScript.
            Can we enable Server-Side Rendering (SSR) or pre-rendering so the full content
            is in the initial HTML response?" — Most modern frameworks support this with minimal changes.
          </p>
        </section>
      </div>
    ),
  },

  'ai-crawlers-explained': {
    id: 'ai-crawlers-explained',
    title: 'How AI Crawlers Read Your Website',
    readTime: '3 min read',
    content: (
      <div className="space-y-6 text-sm text-slate-700 leading-relaxed">
        <section>
          <h3 className="font-semibold text-slate-900 text-base mb-2">The 3-second visit</h3>
          <p>
            When an AI crawler visits your page, it completes the entire process in 2–5 seconds.
            Here's exactly what happens, step by step:
          </p>
          <div className="mt-3 space-y-2">
            {[
              { step: '1', label: 'HTTP Request', detail: 'Bot sends a plain web request — identical to how your browser fetches a page.' },
              { step: '2', label: 'HTML Download', detail: 'The raw HTML is downloaded. No images, no CSS styling, no JavaScript execution.' },
              { step: '3', label: 'Content Extraction', detail: 'An algorithm (similar to your browser\'s "Reader Mode") finds the main article body and strips everything else.' },
              { step: '4', label: 'Index & Store', detail: 'The cleaned text is stored. This is what the AI "knows" about your page.' },
            ].map(({ step, label, detail }) => (
              <div key={step} className="flex gap-3">
                <div className="flex-shrink-0 w-7 h-7 rounded-full bg-slate-800 text-white text-xs font-bold flex items-center justify-center">{step}</div>
                <div>
                  <p className="font-semibold text-slate-900">{label}</p>
                  <p className="text-slate-600 text-xs">{detail}</p>
                </div>
              </div>
            ))}
          </div>
        </section>

        <section>
          <h3 className="font-semibold text-slate-900 text-base mb-3">What gets stripped vs. kept</h3>
          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200">
                <tr>
                  <th className="text-left px-3 py-2 font-semibold text-slate-600">Element</th>
                  <th className="text-left px-3 py-2 font-semibold text-slate-600">Kept?</th>
                  <th className="text-left px-3 py-2 font-semibold text-slate-600">Why</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                <tr><td className="px-3 py-2">Article body paragraphs</td><td className="px-3 py-2 text-emerald-600 font-medium">✅ Yes</td><td className="px-3 py-2">Primary content</td></tr>
                <tr><td className="px-3 py-2">Headings (H1–H6)</td><td className="px-3 py-2 text-emerald-600 font-medium">✅ Yes</td><td className="px-3 py-2">Structure signals</td></tr>
                <tr><td className="px-3 py-2">Blockquotes with cite</td><td className="px-3 py-2 text-emerald-600 font-medium">✅ Yes</td><td className="px-3 py-2">Authoritative content</td></tr>
                <tr><td className="px-3 py-2">Tables in article</td><td className="px-3 py-2 text-emerald-600 font-medium">✅ Yes</td><td className="px-3 py-2">Structured data</td></tr>
                <tr><td className="px-3 py-2">Navigation menus</td><td className="px-3 py-2 text-red-600 font-medium">❌ Stripped</td><td className="px-3 py-2">Not content</td></tr>
                <tr><td className="px-3 py-2">Sidebar widgets</td><td className="px-3 py-2 text-amber-600 font-medium">⚠️ Usually stripped</td><td className="px-3 py-2">Outside main body</td></tr>
                <tr><td className="px-3 py-2">Cookie banners</td><td className="px-3 py-2 text-red-600 font-medium">❌ Stripped</td><td className="px-3 py-2">UI chrome, not content</td></tr>
                <tr><td className="px-3 py-2">JS-loaded testimonials</td><td className="px-3 py-2 text-red-600 font-medium">❌ Never seen</td><td className="px-3 py-2">JS not executed</td></tr>
                <tr><td className="px-3 py-2">Footer links</td><td className="px-3 py-2 text-red-600 font-medium">❌ Stripped</td><td className="px-3 py-2">Navigation, not content</td></tr>
              </tbody>
            </table>
          </div>
        </section>
      </div>
    ),
  },

  'structured-data': {
    id: 'structured-data',
    title: 'Structured Data: Speaking AI\'s Language',
    readTime: '3 min read',
    content: (
      <div className="space-y-6 text-sm text-slate-700 leading-relaxed">
        <section>
          <h3 className="font-semibold text-slate-900 text-base mb-2">What is structured data?</h3>
          <p>
            Structured data is a standardised way of labelling your content so AI and search engines
            understand exactly what each piece of information means — not just the words, but the
            <em> context</em>. It's like adding name tags to your content.
          </p>
        </section>
        <section>
          <h3 className="font-semibold text-slate-900 text-base mb-3">Without vs. with structured data</h3>
          <div className="grid grid-cols-1 gap-3">
            <div className="border border-red-200 bg-red-50 rounded-lg p-3">
              <p className="text-xs font-semibold text-red-700 mb-2">❌ Without structured data</p>
              <p className="text-xs text-slate-700 font-mono">Jane Smith — CEO, Acme Corp</p>
              <p className="text-xs text-slate-500 mt-1">AI sees: some text. Is Jane the author? A customer? A speaker?</p>
            </div>
            <div className="border border-emerald-200 bg-emerald-50 rounded-lg p-3">
              <p className="text-xs font-semibold text-emerald-700 mb-2">✅ With structured data (JSON-LD)</p>
              <pre className="text-xs text-slate-700 font-mono whitespace-pre-wrap">
{`{
  "@type": "Person",
  "name": "Jane Smith",
  "jobTitle": "CEO",
  "worksFor": "Acme Corp"
}`}
              </pre>
              <p className="text-xs text-slate-500 mt-1">AI knows: Jane Smith is the author/expert. High confidence to cite.</p>
            </div>
          </div>
        </section>
      </div>
    ),
  },
};

// ── Context ────────────────────────────────────────────────────────────────

interface HelpPanelContextValue {
  openHelp: (articleId: HelpArticleId) => void;
  closeHelp: () => void;
}

const HelpPanelContext = createContext<HelpPanelContextValue>({
  openHelp: () => {},
  closeHelp: () => {},
});

export function useHelpPanel() {
  return useContext(HelpPanelContext);
}

// ── Provider ───────────────────────────────────────────────────────────────

export function HelpPanelProvider({ children }: { children: ReactNode }) {
  const [activeId, setActiveId] = useState<HelpArticleId | null>(null);

  const openHelp = useCallback((id: HelpArticleId) => setActiveId(id), []);
  const closeHelp = useCallback(() => setActiveId(null), []);

  return (
    <HelpPanelContext.Provider value={{ openHelp, closeHelp }}>
      {children}
      <HelpPanel activeId={activeId} onClose={closeHelp} />
    </HelpPanelContext.Provider>
  );
}

// ── Panel UI ───────────────────────────────────────────────────────────────

function HelpPanel({
  activeId,
  onClose,
}: {
  activeId: HelpArticleId | null;
  onClose: () => void;
}) {
  const article = activeId ? articles[activeId] : null;

  return (
    <>
      {/* Backdrop */}
      {activeId && (
        <div
          className="fixed inset-0 bg-black/20 z-40 transition-opacity"
          onClick={onClose}
          aria-hidden
        />
      )}

      {/* Slide-out panel */}
      <div
        className={`fixed top-0 right-0 h-full w-full sm:w-[480px] max-w-full bg-white shadow-2xl z-50 flex flex-col
          transform transition-transform duration-300 ease-in-out
          ${activeId ? 'translate-x-0' : 'translate-x-full'}`}
        role="dialog"
        aria-modal="true"
        aria-label={article?.title || 'Help'}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 bg-slate-50 flex-shrink-0">
          <div className="flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-blue-600" />
            <span className="text-xs font-semibold text-slate-500 uppercase tracking-wide">GenReady Docs</span>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-md hover:bg-slate-200 transition-colors text-slate-500"
            aria-label="Close help panel"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto">
          {article ? (
            <div className="px-5 py-5">
              <div className="mb-5">
                <h2 className="text-lg font-bold text-slate-900 leading-snug">{article.title}</h2>
                <p className="text-xs text-slate-400 mt-1">{article.readTime}</p>
              </div>
              {article.content}
            </div>
          ) : (
            <div className="flex items-center justify-center h-full text-slate-400 text-sm">
              No article selected
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex-shrink-0">
          <a
            href="/help"
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-1.5 text-xs text-blue-600 hover:text-blue-800 font-medium"
          >
            <ExternalLink className="w-3 h-3" />
            View all help articles
          </a>
        </div>
      </div>
    </>
  );
}
