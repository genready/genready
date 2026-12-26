/**
 * Seed script: inserts the 11 missing help articles referenced in help-list.tsx
 * but not yet present in the database.
 *
 * Run:  npx tsx scripts/seed-missing-help-articles.ts
 *
 * Idempotent — checks by slug before inserting.
 */

import { db } from '../server/db';
import { articles } from '../shared/schemas/articles';
import { eq } from 'drizzle-orm';

interface SeedArticle {
  title: string;
  slug: string;
  metricKey: string;
  excerpt: string;
  content: string;
}

// ── Understanding AI Crawlers ──────────────────────────────────────────────

const crawlerArticles: SeedArticle[] = [
  {
    title: 'How AI Crawlers Read Your Website',
    slug: 'how-ai-crawlers-read-your-website',
    metricKey: 'how-ai-crawlers-read-your-website',
    excerpt:
      'A practical guide to how GPTBot, ClaudeBot, PerplexityBot, and other AI crawlers discover, fetch, and process your web pages.',
    content: `
<h2>What are AI crawlers?</h2>
<p>AI crawlers are automated bots operated by AI companies to index web content for their language models and answer engines. Unlike traditional search-engine crawlers (like Googlebot) that build a search index, AI crawlers collect content to train models, power retrieval-augmented generation (RAG), and produce direct answers with citations.</p>

<p>The major AI crawlers active today include:</p>
<table>
<thead><tr><th>Crawler</th><th>Operator</th><th>Purpose</th></tr></thead>
<tbody>
<tr><td>GPTBot</td><td>OpenAI</td><td>Training data for OpenAI models</td></tr>
<tr><td>OAI-SearchBot</td><td>OpenAI</td><td>Search results and citations in ChatGPT</td></tr>
<tr><td>ClaudeBot</td><td>Anthropic</td><td>Training data for Claude models</td></tr>
<tr><td>PerplexityBot</td><td>Perplexity AI</td><td>Real-time answer engine citations</td></tr>
<tr><td>Google-Extended</td><td>Google</td><td>Gemini model training (separate from Googlebot)</td></tr>
<tr><td>Bytespider</td><td>ByteDance</td><td>Training data for TikTok's AI features</td></tr>
</tbody>
</table>

<h2>How they work — step by step</h2>
<ol>
<li><strong>Discovery</strong> — The crawler finds your URL through sitemaps, internal links, or external backlinks. A clean XML sitemap is the single most reliable way to get discovered.</li>
<li><strong>Robots.txt check</strong> — The bot reads your <code>robots.txt</code> to see whether it's allowed to crawl. Each AI bot has its own user-agent string, so you can allow or block them individually.</li>
<li><strong>Fetch</strong> — An HTTP GET request pulls your page's HTML. Most AI crawlers do <em>not</em> execute JavaScript — they read the raw HTML response only.</li>
<li><strong>Parse &amp; extract</strong> — The crawler strips navigation, ads, and boilerplate, then extracts the main content — headings, paragraphs, lists, tables, and structured data (JSON-LD, Open Graph).</li>
<li><strong>Index / embed</strong> — The extracted text is chunked, embedded as vectors, and stored for retrieval or used in training datasets.</li>
</ol>

<h2>What AI crawlers look for</h2>
<p>AI crawlers prioritise content that is:</p>
<ul>
<li><strong>Clearly structured</strong> — Headings (<code>&lt;h1&gt;</code>–<code>&lt;h3&gt;</code>), lists, and tables are easier to chunk than wall-of-text paragraphs.</li>
<li><strong>Fact-rich</strong> — Named entities, statistics, dates, and expert quotes give the model concrete data points to cite.</li>
<li><strong>Self-contained</strong> — Pages that answer a question completely are more useful than pages that require clicking through multiple links.</li>
<li><strong>Accessible in raw HTML</strong> — Content hidden behind JavaScript rendering, login walls, or lazy-load triggers is effectively invisible.</li>
</ul>

<div class="tip">
<h3>💡 Quick check</h3>
<p>View your page source (<code>Ctrl+U</code> in most browsers) and search for your main content. If you can read it in the raw HTML, AI crawlers can too. If you see an empty <code>&lt;div id="root"&gt;&lt;/div&gt;</code>, your content is JavaScript-rendered and likely invisible to AI bots.</p>
</div>

<h2>How GenReady helps</h2>
<p>GenReady's AI Readiness report analyses your page from an AI crawler's perspective — checking whether your content is visible in raw HTML, properly structured, and rich enough to be cited. The Crawlability section specifically flags issues that would prevent AI bots from accessing your content.</p>`,
  },

  {
    title: 'Why Some Content Is Invisible to AI',
    slug: 'why-some-content-is-invisible-to-ai',
    metricKey: 'why-some-content-is-invisible-to-ai',
    excerpt:
      'Common reasons your content might not appear in AI-generated answers — from JavaScript rendering to robots.txt blocks.',
    content: `
<h2>The visibility problem</h2>
<p>You've published great content, but AI assistants like ChatGPT, Claude, and Perplexity never cite it. The most common reason isn't content quality — it's <strong>technical invisibility</strong>. Your content exists for human visitors but is literally absent from what AI crawlers see.</p>

<h2>Top reasons content is invisible to AI</h2>

<h3>1. Client-side JavaScript rendering</h3>
<p>This is the #1 cause. If your site is built with React, Vue, Angular, or another SPA framework and relies on client-side rendering, the initial HTML response is often just an empty shell:</p>
<pre><code>&lt;div id="app"&gt;&lt;/div&gt;
&lt;script src="/bundle.js"&gt;&lt;/script&gt;</code></pre>
<p>Human visitors see the full page because their browser executes the JavaScript. AI crawlers see… nothing. GPTBot, ClaudeBot, and PerplexityBot do <strong>not</strong> execute JavaScript. They read only the server-returned HTML.</p>

<h3>2. Robots.txt blocking</h3>
<p>Many sites block AI search bots by accident. Check your <code>robots.txt</code> for rules like:</p>
<pre><code>User-agent: OAI-SearchBot
Disallow: /

User-agent: PerplexityBot
Disallow: /</code></pre>
<p>If you want AI visibility, remove the rules that block the AI search bots: OAI-SearchBot, ChatGPT-User, PerplexityBot, Perplexity-User, Claude-SearchBot and Claude-User. A block of training bots such as GPTBot and ClaudeBot is your choice. You can keep it and still be cited.</p>

<h3>3. Content behind authentication or paywalls</h3>
<p>Login-gated content, paywalled articles, and cookie-consent interstitials can all prevent crawlers from reaching your content. AI bots don't log in, accept cookies, or click "Continue reading".</p>

<h3>4. Lazy-loaded content</h3>
<p>Images and text that load only on scroll (via <code>IntersectionObserver</code> or similar) may never appear in the initial HTML. Critical content should be present in the first response.</p>

<h3>5. Poor or missing structured data</h3>
<p>While not strictly "invisible", pages without JSON-LD structured data, clear headings, or meta descriptions are harder for AI to understand and less likely to be selected for citation.</p>

<table>
<thead><tr><th>Issue</th><th>Impact</th><th>Fix difficulty</th></tr></thead>
<tbody>
<tr><td>Client-side JS rendering</td><td>Critical — content completely missing</td><td>Medium (requires SSR/SSG)</td></tr>
<tr><td>Robots.txt blocks</td><td>Critical — entire site blocked</td><td>Easy (edit one file)</td></tr>
<tr><td>Auth / paywalls</td><td>High — content inaccessible</td><td>Varies</td></tr>
<tr><td>Lazy loading</td><td>Medium — some content missing</td><td>Easy</td></tr>
<tr><td>No structured data</td><td>Low — content present but harder to parse</td><td>Easy</td></tr>
</tbody>
</table>

<div class="tip">
<h3>💡 Quick test</h3>
<p>Run <code>curl -s https://yoursite.com/page | grep "your key phrase"</code> in a terminal. If your content doesn't appear, AI crawlers can't see it either. GenReady does this check automatically in every report.</p>
</div>`,
  },

  {
    title: 'JavaScript Rendering and AI Crawlers',
    slug: 'javascript-rendering-and-ai-crawlers',
    metricKey: 'javascript-rendering-and-ai-crawlers',
    excerpt:
      'Why JavaScript-heavy sites are invisible to AI crawlers and what rendering strategies (SSR, SSG, ISR) make your content accessible.',
    content: `
<h2>The JavaScript problem</h2>
<p>Modern web development loves JavaScript frameworks — React, Next.js, Vue, Nuxt, Angular, Svelte. They create fast, interactive user experiences. But they've also created a massive blind spot: <strong>most AI crawlers cannot execute JavaScript</strong>.</p>

<p>When GPTBot, ClaudeBot, or PerplexityBot request your page, they get the raw HTML response from your server. If that HTML is just a skeleton with a <code>&lt;script&gt;</code> tag, the crawler sees an empty page. Your brilliant content might as well not exist.</p>

<h2>Rendering strategies explained</h2>

<table>
<thead><tr><th>Strategy</th><th>How it works</th><th>AI visible?</th></tr></thead>
<tbody>
<tr><td><strong>CSR</strong> (Client-Side Rendering)</td><td>Browser downloads empty HTML + JS bundle, JS builds the DOM</td><td>❌ No</td></tr>
<tr><td><strong>SSR</strong> (Server-Side Rendering)</td><td>Server runs JS and sends fully-rendered HTML on each request</td><td>✅ Yes</td></tr>
<tr><td><strong>SSG</strong> (Static Site Generation)</td><td>HTML is pre-built at deploy time, served as static files</td><td>✅ Yes</td></tr>
<tr><td><strong>ISR</strong> (Incremental Static Regeneration)</td><td>Like SSG but pages regenerate after a set interval</td><td>✅ Yes</td></tr>
<tr><td><strong>Hybrid</strong></td><td>Some pages SSR/SSG, others CSR — depends on route</td><td>⚠️ Varies</td></tr>
</tbody>
</table>

<h2>How to tell what your site uses</h2>
<ol>
<li><strong>View Page Source</strong> (not Inspect Element) — <code>Ctrl+U</code> or <code>Cmd+Option+U</code>. If you see your actual content in the HTML, you're server-rendered. If you see an empty <code>&lt;div&gt;</code> and script tags, you're client-rendered.</li>
<li><strong>Disable JavaScript</strong> in your browser's DevTools and reload. If the page goes blank, it's CSR.</li>
<li><strong>Use GenReady</strong> — our report fetches your page exactly like an AI crawler would and shows you what's visible vs. what's hidden.</li>
</ol>

<h2>Common framework defaults</h2>
<ul>
<li><strong>Create React App</strong> — CSR only (❌ invisible to AI)</li>
<li><strong>Next.js</strong> — SSR/SSG by default (✅ but check each route)</li>
<li><strong>Gatsby</strong> — SSG (✅ visible)</li>
<li><strong>Nuxt</strong> — SSR by default (✅ visible)</li>
<li><strong>Angular (standard)</strong> — CSR only (❌ invisible)</li>
<li><strong>Angular Universal</strong> — SSR (✅ visible)</li>
<li><strong>SvelteKit</strong> — SSR by default (✅ visible)</li>
<li><strong>WordPress</strong> — Server-rendered PHP (✅ visible, but heavy JS themes can break it)</li>
</ul>

<div class="tip">
<h3>💡 The fastest fix</h3>
<p>If you're on a CSR framework like Create React App, the fastest path to AI visibility is migrating to Next.js or Nuxt with SSR enabled. If that's not feasible, consider a pre-rendering service that generates static HTML snapshots for crawlers.</p>
</div>`,
  },

  {
    title: 'Fixing JavaScript Rendering for AI Visibility',
    slug: 'fixing-javascript-rendering-for-ai-visibility',
    metricKey: 'fixing-javascript-rendering-for-ai-visibility',
    excerpt:
      'Step-by-step guide to making JavaScript-rendered content visible to AI crawlers using SSR, pre-rendering, and hybrid approaches.',
    content: `
<h2>The goal</h2>
<p>Make your content appear in the raw HTML response so AI crawlers (GPTBot, ClaudeBot, PerplexityBot) can read it without executing JavaScript. Here are the practical approaches, ordered from most to least recommended.</p>

<h2>Option 1: Server-Side Rendering (SSR)</h2>
<p>The gold standard. Your server executes the JavaScript and sends fully-rendered HTML to every visitor — human or bot.</p>

<h3>Next.js (React)</h3>
<p>If you're using React, Next.js is the most straightforward path to SSR:</p>
<ul>
<li>Pages using <code>getServerSideProps</code> are rendered on each request</li>
<li>Pages using <code>getStaticProps</code> are pre-rendered at build time (SSG)</li>
<li>The App Router (Next.js 13+) uses Server Components by default — already SSR</li>
</ul>

<h3>Nuxt (Vue)</h3>
<p>Nuxt provides SSR out of the box. Ensure your <code>nuxt.config</code> has <code>ssr: true</code> (the default). Pages using <code>useAsyncData</code> or <code>useFetch</code> will have their data included in the server-rendered HTML.</p>

<h3>SvelteKit</h3>
<p>SvelteKit defaults to SSR. Data loaded in <code>+page.server.ts</code> load functions is rendered server-side automatically.</p>

<h2>Option 2: Static Site Generation (SSG)</h2>
<p>Pre-build all pages as static HTML at deploy time. Ideal for content that doesn't change on every request — blogs, documentation, marketing pages.</p>
<ul>
<li><strong>Next.js</strong> — Use <code>getStaticProps</code> + <code>getStaticPaths</code></li>
<li><strong>Gatsby</strong> — SSG by design</li>
<li><strong>Astro</strong> — Static-first with optional islands of interactivity</li>
<li><strong>Hugo / Jekyll / 11ty</strong> — Pure static generators, always AI-visible</li>
</ul>

<h2>Option 3: Pre-rendering services</h2>
<p>If you can't switch frameworks, a pre-rendering service sits between your server and crawlers, executing JavaScript and serving the resulting HTML to bots:</p>
<ul>
<li><strong>Prerender.io</strong> — detects bot user-agents and serves cached static HTML</li>
<li><strong>Rendertron</strong> — Google's open-source headless Chrome renderer</li>
<li><strong>Puppeteer/Playwright scripts</strong> — roll your own with a headless browser on a schedule</li>
</ul>

<p>Pre-rendering adds complexity and a caching layer, but it works when a full framework migration isn't practical.</p>

<h2>Option 4: Hybrid approach</h2>
<p>Render critical content (article text, product details, key information) server-side, while keeping interactive elements (comments, filters, modals) client-side. This gives AI crawlers the important content while preserving interactivity.</p>

<h2>Verification checklist</h2>
<table>
<thead><tr><th>Check</th><th>How to test</th><th>Pass criteria</th></tr></thead>
<tbody>
<tr><td>Raw HTML contains content</td><td><code>curl -s your-url | grep "key phrase"</code></td><td>Content appears in output</td></tr>
<tr><td>No-JS browser test</td><td>Disable JS in DevTools, reload</td><td>Main content still visible</td></tr>
<tr><td>GenReady report</td><td>Run a scan on genready.ai</td><td>Content Extraction score is Good</td></tr>
<tr><td>Mobile rendering</td><td>Test with mobile user-agent</td><td>Same content as desktop</td></tr>
</tbody>
</table>

<div class="tip">
<h3>💡 Priority order</h3>
<p>Fix your most important pages first — homepage, key product/service pages, and top blog posts. These are the pages AI is most likely to crawl and cite. Use GenReady to identify which pages need attention.</p>
</div>`,
  },
];

// ── Content Optimisation ───────────────────────────────────────────────────

const contentOptArticles: SeedArticle[] = [
  {
    title: 'Why Word Count Affects AI Readiness',
    slug: 'why-word-count-affects-ai-readiness',
    metricKey: 'why-word-count-affects-ai-readiness',
    excerpt:
      'How content length influences whether AI systems can extract enough context to cite your page — and the sweet spot for different content types.',
    content: `
<h2>The word count question</h2>
<p>Does word count matter for AI readiness? Yes — but not in the way you might think. AI systems don't reward long content for being long. They need <strong>enough context</strong> to understand a topic, extract facts, and determine whether your page is a credible source worth citing.</p>

<h2>Why very short content fails</h2>
<p>Pages with fewer than 300 words rarely provide enough context for AI systems to work with. A 150-word page about "What is SEO?" can't compete with a 1,500-word guide that covers definitions, techniques, examples, and expert insights. The longer page gives AI more data points, more entities to extract, and more confidence that the source is comprehensive.</p>

<p>Short content also struggles with <strong>topical authority</strong>. AI models assess whether a page covers a topic thoroughly enough to be a reliable source. Thin content signals "this page barely scratches the surface".</p>

<h2>The sweet spot by content type</h2>
<table>
<thead><tr><th>Content type</th><th>Recommended range</th><th>Why</th></tr></thead>
<tbody>
<tr><td>Blog post / article</td><td>1,000–2,500 words</td><td>Enough depth for comprehensive coverage</td></tr>
<tr><td>Product page</td><td>500–1,500 words</td><td>Features, specs, comparisons, use cases</td></tr>
<tr><td>Landing page</td><td>800–2,000 words</td><td>Value proposition + supporting detail</td></tr>
<tr><td>FAQ page</td><td>1,500–3,000 words</td><td>Multiple Q&As with thorough answers</td></tr>
<tr><td>Documentation</td><td>1,000–3,000 words per page</td><td>Complete coverage of one topic</td></tr>
</tbody>
</table>

<h2>When longer isn't better</h2>
<p>More words don't automatically mean better AI readiness. Content that's padded with filler, repetition, or off-topic tangents actually <em>hurts</em> your score. GenReady's Fluff/Bloat Penalty metric catches exactly this — content that's long but low in information density.</p>

<p>The ideal is <strong>high information density at sufficient length</strong>. Every paragraph should add a new fact, example, or insight. If you can say it in 1,200 focused words, don't stretch it to 2,500 with filler.</p>

<h2>How GenReady measures this</h2>
<p>GenReady checks your word count as part of the Content Depth assessment. Pages below the minimum threshold get flagged, but the score also considers information density — a tight 1,000-word article packed with facts can score higher than a bloated 3,000-word piece.</p>

<div class="tip">
<h3>💡 Quick win</h3>
<p>If your page is under 500 words, add a section with specific examples, statistics, or a comparison table. Tables are particularly effective — AI systems parse them easily and they add substantial content without padding.</p>
</div>`,
  },

  {
    title: 'Quotes and Statistics: Boosting AI Visibility',
    slug: 'quotes-and-statistics-ai-visibility',
    metricKey: 'quotes-and-statistics-ai-visibility',
    excerpt:
      'Why including expert quotes, data points, and statistics makes your content more likely to be cited by AI systems.',
    content: `
<h2>Why AI loves data</h2>
<p>When AI systems generate answers, they're looking for <strong>specific, verifiable information</strong> they can cite with confidence. Vague claims like "many experts agree" or "studies show" give AI nothing concrete to work with. But a specific quote from a named expert or a precise statistic gives the model a data point it can extract, attribute, and present to users.</p>

<h2>The impact on citations</h2>
<p>Content with named sources, specific statistics, and expert quotes is significantly more likely to be cited by AI answer engines like Perplexity, ChatGPT, and Claude. Here's why:</p>

<ul>
<li><strong>Specificity signals reliability</strong> — "72% of consumers prefer…" is more trustworthy than "most consumers prefer…"</li>
<li><strong>Named experts add authority</strong> — "According to Dr. Sarah Chen, Head of AI Research at Stanford…" gives the AI a verifiable source</li>
<li><strong>Data points are extractable</strong> — AI can pull out a statistic and present it directly, making your content more useful for answer generation</li>
<li><strong>Quotes are quotable</strong> — Direct quotes from experts are easy for AI to cite verbatim with attribution</li>
</ul>

<h2>What counts as a "quote or statistic"</h2>
<table>
<thead><tr><th>Type</th><th>Example</th><th>AI value</th></tr></thead>
<tbody>
<tr><td>Expert quote</td><td>"AI will transform 40% of jobs by 2030" — Dr. Jane Smith, MIT</td><td>High — attributable, quotable</td></tr>
<tr><td>Named statistic</td><td>According to Gartner, 75% of enterprises will use AI by 2025</td><td>High — specific, verifiable</td></tr>
<tr><td>Research finding</td><td>A 2024 McKinsey study found that…</td><td>High — sourced, dated</td></tr>
<tr><td>Percentage / number</td><td>Revenue increased 23% year-over-year</td><td>Medium — specific but may lack source</td></tr>
<tr><td>Vague claim</td><td>"Studies show that most people…"</td><td>Low — unverifiable, generic</td></tr>
</tbody>
</table>

<h2>How to add more data to your content</h2>
<ol>
<li><strong>Find industry reports</strong> — Gartner, McKinsey, Forrester, Statista, and government agencies publish data you can cite</li>
<li><strong>Interview experts</strong> — Even a short email quote from a known figure adds authority</li>
<li><strong>Use your own data</strong> — Internal metrics, survey results, and case study numbers are unique and highly citable</li>
<li><strong>Add dates to statistics</strong> — "In 2024" makes a stat current and more useful than an undated claim</li>
<li><strong>Attribute everything</strong> — Name the source, person, or organization behind every data point</li>
</ol>

<div class="tip">
<h3>💡 Quick win</h3>
<p>Add at least one specific statistic with a named source to every major section of your article. GenReady's Quote &amp; Data Density metric rewards content that includes verifiable data points from credible sources.</p>
</div>`,
  },
];

// ── Authority & Trust Signals ──────────────────────────────────────────────

const authorityArticles: SeedArticle[] = [
  {
    title: 'Why Authorship Matters for AI Visibility',
    slug: 'why-authorship-matters-for-ai-visibility',
    metricKey: 'why-authorship-matters-for-ai-visibility',
    excerpt:
      'How author information, bylines, and credentials influence whether AI systems trust and cite your content.',
    content: `
<h2>The trust problem</h2>
<p>AI systems face a fundamental challenge: deciding which sources to trust. With billions of web pages making claims about every topic, AI models need signals to determine which content is authoritative. <strong>Authorship information</strong> is one of the strongest trust signals available.</p>

<h2>What AI looks for in authorship</h2>
<p>AI crawlers and the models they feed extract author signals at multiple levels:</p>

<ul>
<li><strong>Author name</strong> — A named author is more trustworthy than "Admin" or no attribution</li>
<li><strong>Credentials and expertise</strong> — "Dr. Sarah Chen, Cardiologist" carries more weight on a health article than an unnamed writer</li>
<li><strong>Author bio / about page</strong> — A linked author page with background, qualifications, and other publications builds credibility</li>
<li><strong>Structured data</strong> — JSON-LD <code>author</code> markup in <code>Article</code> schema gives AI machine-readable author information</li>
<li><strong>Consistent identity</strong> — The same author name appearing across multiple credible sources strengthens authority</li>
</ul>

<h2>Why it matters for AI citations</h2>
<p>AI answer engines like Perplexity and ChatGPT with Browse increasingly factor in source credibility when choosing what to cite. Content from identifiable experts on a topic is preferred over anonymous or generic content. This mirrors Google's E-E-A-T (Experience, Expertise, Authoritativeness, Trustworthiness) framework, which AI systems have adopted in various forms.</p>

<table>
<thead><tr><th>Authorship level</th><th>Example</th><th>Trust signal</th></tr></thead>
<tbody>
<tr><td>No author</td><td>Page with no byline or attribution</td><td>Weak — who wrote this?</td></tr>
<tr><td>Generic author</td><td>"By Admin" or "Staff Writer"</td><td>Weak — no identifiable expertise</td></tr>
<tr><td>Named author</td><td>"By Jane Smith"</td><td>Medium — real person, but credentials unclear</td></tr>
<tr><td>Named + credentials</td><td>"By Dr. Jane Smith, AI Researcher"</td><td>Strong — verifiable expertise</td></tr>
<tr><td>Named + bio + schema</td><td>Full byline with linked author page &amp; JSON-LD</td><td>Strongest — comprehensive, machine-readable</td></tr>
</tbody>
</table>

<h2>How to improve your authorship signals</h2>
<ol>
<li><strong>Add a visible byline</strong> to every article with the author's full name</li>
<li><strong>Include credentials</strong> relevant to the topic — job title, qualifications, years of experience</li>
<li><strong>Create author pages</strong> — a dedicated page for each author with their bio, expertise, and list of articles</li>
<li><strong>Add Article schema</strong> with the <code>author</code> property populated — name, URL, and <code>sameAs</code> links to LinkedIn or professional profiles</li>
<li><strong>Be consistent</strong> — use the same author name format across your site and external publications</li>
</ol>

<div class="tip">
<h3>💡 Quick win</h3>
<p>If your articles currently show "Admin" or no author, add a real byline with the writer's name and a one-line credential. Even "By Sarah Chen, Content Marketing Manager at Acme Corp" is a significant upgrade over no attribution.</p>
</div>`,
  },

  {
    title: 'Content Freshness and AI Readiness',
    slug: 'content-freshness-and-ai-readiness',
    metricKey: 'content-freshness-and-ai-readiness',
    excerpt:
      'How publication dates, update frequency, and content freshness affect whether AI systems consider your content current and citable.',
    content: `
<h2>Why freshness matters</h2>
<p>AI systems are increasingly aware of time. When generating answers, models and answer engines prefer <strong>current information</strong> over outdated content. A page about "best practices for SEO in 2022" is less likely to be cited in 2025 than one dated 2024 or 2025 — even if the advice is largely the same.</p>

<p>Freshness signals tell AI: "This content is maintained, reviewed, and current." Stale content signals: "This might be outdated and unreliable."</p>

<h2>What freshness signals exist</h2>

<table>
<thead><tr><th>Signal</th><th>Where it appears</th><th>AI impact</th></tr></thead>
<tbody>
<tr><td>Published date</td><td>Visible on page + <code>datePublished</code> in schema</td><td>Baseline timestamp</td></tr>
<tr><td>Last modified date</td><td><code>dateModified</code> in schema + HTTP headers</td><td>Shows active maintenance</td></tr>
<tr><td>Year references in content</td><td>"In 2025…", "As of March 2025…"</td><td>Contextual freshness</td></tr>
<tr><td>Sitemap <code>&lt;lastmod&gt;</code></td><td>XML sitemap</td><td>Crawl priority signal</td></tr>
<tr><td>Update notes</td><td>"Updated January 2025 with new data"</td><td>Explicit freshness indicator</td></tr>
</tbody>
</table>

<h2>The freshness lifecycle</h2>
<ol>
<li><strong>0–6 months</strong> — Content is considered fresh. AI systems will cite it confidently.</li>
<li><strong>6–12 months</strong> — Still viable, but newer competitors may be preferred. Consider updating key statistics.</li>
<li><strong>12–24 months</strong> — Starting to look stale. AI may prefer more recent alternatives for time-sensitive topics.</li>
<li><strong>24+ months</strong> — For fast-moving topics (tech, AI, marketing), this is considered outdated. Evergreen topics (history, science fundamentals) are more forgiving.</li>
</ol>

<h2>How to keep content fresh</h2>
<ol>
<li><strong>Add a "Last updated" date</strong> visible on the page and in your schema markup — update it when you revise content</li>
<li><strong>Review quarterly</strong> — Set a reminder to check your top 20 pages for outdated statistics, broken links, or stale references</li>
<li><strong>Update year references</strong> — Change "in 2023" to current year where the information is still accurate</li>
<li><strong>Add new data</strong> — When fresh industry reports come out, update your articles with the latest numbers</li>
<li><strong>Use <code>dateModified</code></strong> in your Article schema — this is the most machine-readable freshness signal</li>
</ol>

<h2>What GenReady checks</h2>
<p>GenReady's report looks for visible publication dates, <code>datePublished</code> and <code>dateModified</code> in structured data, and references to recent years in your content. Pages without any date signals score lower on freshness because AI can't determine how current the information is.</p>

<div class="tip">
<h3>💡 Quick win</h3>
<p>Add a visible "Last updated: [date]" line near the top of your key articles, and include both <code>datePublished</code> and <code>dateModified</code> in your Article JSON-LD schema. This takes 5 minutes and immediately improves your freshness signals.</p>
</div>`,
  },
];

// ── Troubleshooting ────────────────────────────────────────────────────────

const troubleshootingArticles: SeedArticle[] = [
  {
    title: 'Understanding Your Scores',
    slug: 'understanding-your-scores',
    metricKey: 'understanding-your-scores',
    excerpt:
      'A complete guide to reading your GenReady AI Readiness report — what each score means and how to prioritise improvements.',
    content: `
<h2>How scoring works</h2>
<p>Your GenReady report analyses your page across multiple dimensions and produces scores at three levels: <strong>individual metrics</strong>, <strong>two main categories</strong>, and an <strong>overall AI Readiness score</strong>.</p>

<h3>Overall AI Readiness score (0-100)</h3>
<p>Your overall score is a 50/50 blend of your Content score and your Crawlability score:</p>
<p><strong>AI Readiness = 50% Content + 50% Crawlability</strong></p>

<table>
<thead><tr><th>Score range</th><th>Rating</th><th>What it means</th></tr></thead>
<tbody>
<tr><td>85-100</td><td><strong>Excellent</strong></td><td>Your page is well-optimized for AI crawlers and answer engines</td></tr>
<tr><td>50-84</td><td><strong>Needs Work</strong></td><td>Solid foundation with room for improvement in specific areas</td></tr>
<tr><td>0-49</td><td><strong>Poor</strong></td><td>Significant issues preventing AI from accessing or understanding your content</td></tr>
</tbody>
</table>

<h3>Content score</h3>
<p>The Content score evaluates the quality and structure of your page content. It is made up of five weighted categories:</p>

<table>
<thead><tr><th>Category</th><th>Weight</th><th>What it measures</th></tr></thead>
<tbody>
<tr><td><strong>Density</strong></td><td>35%</td><td>How information-rich your content is (entity density, claim density, filler words)</td></tr>
<tr><td><strong>Factuality</strong></td><td>25%</td><td>Use of citations and topical consistency (outbound links, semantic cohesion)</td></tr>
<tr><td><strong>Structure</strong></td><td>20%</td><td>How well your content is organized (heading hierarchy, tables/lists, schema markup)</td></tr>
<tr><td><strong>Freshness</strong></td><td>10%</td><td>How recently your content was published or updated (excluded for homepages)</td></tr>
<tr><td><strong>Originality</strong></td><td>10%</td><td>How unique and non-generic your content is</td></tr>
</tbody>
</table>

<h3>Crawlability score (0-100)</h3>
<p>The Crawlability score measures whether AI bots can actually reach and read your content. It checks things like HTTPS, robots.txt, response speed, sitemap, JavaScript rendering, and more.</p>

<p>Some issues act as hard caps on your Crawlability score. For example, if your robots.txt blocks all AI crawlers, your Crawlability score cannot go above 10 regardless of other factors.</p>

<table>
<thead><tr><th>Score range</th><th>What it means</th></tr></thead>
<tbody>
<tr><td>85-100</td><td>Excellent crawlability - your site is well-optimized for AI agents</td></tr>
<tr><td>60-84</td><td>Good crawlability with room for improvement</td></tr>
<tr><td>30-59</td><td>Significant issues - AI agents may have difficulty accessing your content</td></tr>
<tr><td>0-29</td><td>Critical failures - AI agents are likely blocked from your content</td></tr>
</tbody>
</table>

<h3>Individual metrics (0-10)</h3>
<p>Each category contains specific metrics scored on a 0-10 scale. These are shown with a status label:</p>

<table>
<thead><tr><th>Score</th><th>Status</th><th>What it means</th></tr></thead>
<tbody>
<tr><td>8-10</td><td><strong>Pass</strong></td><td>This area is in good shape</td></tr>
<tr><td>4-7</td><td><strong>Average</strong></td><td>There is room for improvement</td></tr>
<tr><td>0-3</td><td><strong>Fail</strong></td><td>This area needs attention</td></tr>
</tbody>
</table>

<h2>How to read your report</h2>
<ol>
<li><strong>Start with the overall score</strong> - get the big picture</li>
<li><strong>Check Content and Crawlability</strong> - identify which half is pulling your score down</li>
<li><strong>Look at failing metrics (red)</strong> - these are your highest-impact improvement opportunities</li>
<li><strong>Read the recommendations</strong> - each metric includes specific advice on how to improve</li>
<li><strong>Prioritize Crawlability first</strong> - if AI bots cannot reach your content, nothing else matters</li>
</ol>

<h2>Score calculations</h2>
<p>Scores are calculated by analysing the actual content of your page - not estimated or approximated. GenReady fetches your page the same way an AI crawler would, extracts the content, and runs each metric against the extracted text and HTML.</p>

<p>This means your score reflects <strong>exactly what AI crawlers see</strong>, not what human visitors see in a browser. If your content is JavaScript-rendered and invisible to crawlers, your score will reflect that reality.</p>

<div class="tip">
<h3>💡 Focus on impact</h3>
<p>Don't try to fix everything at once. Improving your three lowest-scoring metrics will have the biggest impact on your overall score. Click on any metric in your report to read its detailed help article with specific improvement steps.</p>
</div>`,
  },

  {
    title: 'Common Errors Explained',
    slug: 'common-errors-explained',
    metricKey: 'common-errors-explained',
    excerpt:
      'What the most common GenReady analysis errors mean and how to resolve them — from timeout errors to blocked crawling.',
    content: `
<h2>Error types</h2>
<p>Sometimes a GenReady analysis can't complete successfully or produces unexpected results. Here are the most common errors and what to do about them.</p>

<h3>Page not reachable (HTTP error)</h3>
<p>GenReady couldn't fetch your page. Common causes:</p>
<ul>
<li><strong>404 Not Found</strong> — The URL doesn't exist. Double-check for typos.</li>
<li><strong>403 Forbidden</strong> — The server is blocking the request. Your server may be blocking bot-like user agents.</li>
<li><strong>500/502/503 Server Error</strong> — Your server had an error. Try again in a few minutes.</li>
<li><strong>SSL/TLS error</strong> — Your site's SSL certificate may be expired or misconfigured.</li>
</ul>

<h3>Timeout error</h3>
<p>The page took too long to respond. GenReady waits up to 30 seconds for a response. If your server is slow or the page is extremely large, it may time out.</p>
<p><strong>Fix:</strong> Check your server's response time. If it's consistently slow, this is also a problem for AI crawlers — they'll skip slow pages too.</p>

<h3>No content extracted</h3>
<p>GenReady received an HTML response but couldn't find any meaningful content. This usually means:</p>
<ul>
<li><strong>Client-side rendering</strong> — Your page is a JavaScript SPA that renders content in the browser. The raw HTML is empty.</li>
<li><strong>Login wall</strong> — The content is behind authentication.</li>
<li><strong>Redirect loop</strong> — The URL redirects multiple times and never reaches actual content.</li>
</ul>
<p><strong>Fix:</strong> Check "View Page Source" on your page. If the HTML doesn't contain your content, you need server-side rendering. See our guide on <a href="/help/fixing-javascript-rendering-for-ai-visibility">fixing JavaScript rendering</a>.</p>

<h3>Robots.txt blocking</h3>
<p>Your <code>robots.txt</code> file blocks the user agent GenReady uses for analysis. While we respect these directives, it means we can't analyse your page — and AI crawlers likely can't either.</p>
<p><strong>Fix:</strong> Review your <code>robots.txt</code> and ensure you're not blocking the crawlers you want to be visible to.</p>

<h3>Redirect detected</h3>
<p>Your URL redirects to a different page. GenReady follows redirects and analyses the final destination. If the redirect target isn't what you expected, you may have entered the wrong URL or your site has redirect rules you're not aware of.</p>

<table>
<thead><tr><th>Error</th><th>Most common cause</th><th>Quick fix</th></tr></thead>
<tbody>
<tr><td>HTTP 404</td><td>Typo in URL</td><td>Check the URL and re-analyse</td></tr>
<tr><td>HTTP 403</td><td>Bot blocking</td><td>Read your firewall log and change the rule that refused the request</td></tr>
<tr><td>Timeout</td><td>Slow server</td><td>Optimise server response time</td></tr>
<tr><td>No content</td><td>CSR / JavaScript</td><td>Implement SSR or pre-rendering</td></tr>
<tr><td>Robots blocked</td><td>Restrictive robots.txt</td><td>Update robots.txt rules</td></tr>
</tbody>
</table>

<div class="tip">
<h3>💡 Still stuck?</h3>
<p>If you're seeing an error you can't resolve, try analysing a different page on your site to see if the issue is site-wide or page-specific. Site-wide issues usually point to server configuration or robots.txt problems.</p>
</div>`,
  },

  {
    title: 'Report Not Loading',
    slug: 'report-not-loading',
    metricKey: 'report-not-loading',
    excerpt:
      "Troubleshooting steps when your GenReady report won't load, is stuck, or shows incomplete results.",
    content: `
<h2>Common loading issues</h2>
<p>If your GenReady report isn't loading or appears stuck, here are the most common causes and solutions.</p>

<h3>Report stuck on "Analysing..."</h3>
<p>A typical GenReady analysis takes 10–30 seconds. If it's been more than 60 seconds:</p>
<ol>
<li><strong>Check your internet connection</strong> — The report loads via your browser, so connectivity issues on your end can prevent it from appearing</li>
<li><strong>Try refreshing the page</strong> — Sometimes the WebSocket connection drops. A refresh will reconnect and show completed results if the analysis finished server-side</li>
<li><strong>Check the URL you submitted</strong> — Very large pages (100,000+ words) or extremely slow servers can cause analysis to take longer than usual</li>
</ol>

<h3>Report shows partial results</h3>
<p>If some sections of your report are empty or show "N/A":</p>
<ul>
<li><strong>Content sections empty</strong> — The page likely uses client-side rendering. GenReady analyses raw HTML, so JavaScript-rendered content won't appear in content metrics.</li>
<li><strong>Structured data section empty</strong> — Your page doesn't have any JSON-LD, Open Graph, or meta tag structured data. This is an area to improve, not an error.</li>
<li><strong>Crawlability section has warnings</strong> — These are real findings, not errors. They indicate issues AI crawlers would also encounter.</li>
</ul>

<h3>Report page is blank or shows an error</h3>
<p>If the entire report page is blank:</p>
<ol>
<li><strong>Clear your browser cache</strong> — Stale cached assets can sometimes cause display issues</li>
<li><strong>Try a different browser</strong> — Rule out browser-specific issues</li>
<li><strong>Disable browser extensions</strong> — Ad blockers and privacy extensions can sometimes interfere with report rendering</li>
<li><strong>Check the URL</strong> — Make sure you're on the correct report URL. Reports have unique IDs; an invalid ID will show a blank page</li>
</ol>

<h3>Previous report not found</h3>
<p>If you're trying to access a report you ran previously and it's not loading:</p>
<ul>
<li>Reports are stored and accessible via their direct URL. If you've lost the link, you may need to re-run the analysis.</li>
<li>Bookmarking your report URL immediately after analysis ensures you can always find it later.</li>
</ul>

<table>
<thead><tr><th>Symptom</th><th>Likely cause</th><th>Solution</th></tr></thead>
<tbody>
<tr><td>Stuck on "Analysing..."</td><td>Slow target server or dropped connection</td><td>Wait 60s, then refresh</td></tr>
<tr><td>Partial results</td><td>CSR site or missing structured data</td><td>Not an error — improve your page</td></tr>
<tr><td>Blank page</td><td>Cache or extension issue</td><td>Clear cache, try incognito</td></tr>
<tr><td>Report not found</td><td>Invalid or lost report URL</td><td>Re-run the analysis</td></tr>
</tbody>
</table>

<div class="tip">
<h3>💡 Pro tip</h3>
<p>After running an analysis, bookmark the report URL or copy it immediately. Each report has a permanent link you can share with your team or revisit later to track improvements over time.</p>
</div>`,
  },
];

// ── Seed runner ────────────────────────────────────────────────────────────

const allArticles = [
  ...crawlerArticles,
  ...contentOptArticles,
  ...authorityArticles,
  ...troubleshootingArticles,
];

async function seed() {
  console.log(`Seeding ${allArticles.length} missing help articles...`);
  let inserted = 0;
  let skipped = 0;

  for (const article of allArticles) {
    // Check if article with this slug already exists
    const [existing] = await db
      .select({ id: articles.id })
      .from(articles)
      .where(eq(articles.slug, article.slug))
      .limit(1);

    if (existing) {
      console.log(`  ⏭  Skipping "${article.slug}" (already exists)`);
      skipped++;
      continue;
    }

    await db.insert(articles).values({
      title: article.title,
      slug: article.slug,
      content: article.content.trim(),
      excerpt: article.excerpt,
      category: 'help',
      status: 'published',
      metricKey: article.metricKey,
      publishedAt: new Date(),
    });

    console.log(`  ✅ Inserted "${article.title}"`);
    inserted++;
  }

  console.log(`\nDone! Inserted: ${inserted}, Skipped: ${skipped}`);
  process.exit(0);
}

seed().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
