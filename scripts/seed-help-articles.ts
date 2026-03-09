/**
 * Seed help articles into the database.
 * Run with: npx tsx scripts/seed-help-articles.ts
 *
 * Uses UPSERT on slug — safe to run multiple times.
 * Articles are published immediately and visible at /help/:slug
 */

import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
const { Pool } = pg;
import { articles } from "../shared/schema";
import { sql } from "drizzle-orm";
import { readFileSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";

// Parse .env manually — no dotenv dependency needed
const __dir = dirname(fileURLToPath(import.meta.url));
const envPath = resolve(__dir, "../.env");
for (const line of readFileSync(envPath, "utf8").split("\n")) {
  const m = line.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}


const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const db = drizzle(pool);

// ── Article content (HTML for prose renderer) ────────────────────────────────

const ARTICLES = [
  {
    slug: "why-some-content-is-invisible-to-ai",
    title: "Why Some Content Is Invisible to AI Crawlers",
    excerpt: "Learn why AI systems like ChatGPT and Perplexity can't see parts of your website — and what to do about it.",
    category: "help" as const,
    metaTitle: "Why Some Content Is Invisible to AI Crawlers | GenReady Help",
    metaDescription: "Discover the three tiers of AI content visibility and learn why sidebars, widgets, and JavaScript-loaded content is often invisible to AI bots like GPTBot and ClaudeBot.",
    content: `
<h2>The librarian vs. the speed-reader</h2>
<p>Imagine two people reading your website. The first is a <strong>speed-reader</strong> — they grab a printout of your page (the raw HTML), skim the main article, and move on. The second is a <strong>librarian</strong> who sits down with a full browser, clicks around, and reads everything including the sidebars.</p>
<p><strong>Most AI crawlers are speed-readers.</strong> Tools like ChatGPT's GPTBot, Anthropic's ClaudeBot, and Perplexity's crawler download the raw HTML and extract only the main article body. They skip sidebars, testimonial carousels, and anything that requires JavaScript to load.</p>

<h2>The three visibility tiers</h2>
<table>
  <thead><tr><th>Tier</th><th>Where is it?</th><th>AI sees it?</th><th>Score impact</th></tr></thead>
  <tbody>
    <tr><td>✅ Visible</td><td>Main article body</td><td>Yes — full credit</td><td>100%</td></tr>
    <tr><td>⚠️ Outside main content</td><td>Sidebars, footers, widgets</td><td>Partial — some bots skip it</td><td>25%</td></tr>
    <tr><td>❌ Invisible to AI</td><td>JavaScript-only content</td><td>No — never seen</td><td>0%</td></tr>
  </tbody>
</table>

<h2>Which AI crawlers behave how?</h2>
<table>
  <thead><tr><th>Crawler</th><th>Used by</th><th>Reads JS?</th><th>Reads sidebars?</th></tr></thead>
  <tbody>
    <tr><td>GPTBot</td><td>ChatGPT</td><td>No</td><td>Rarely</td></tr>
    <tr><td>ClaudeBot</td><td>Claude / Anthropic</td><td>No</td><td>Rarely</td></tr>
    <tr><td>PerplexityBot</td><td>Perplexity</td><td>No</td><td>Rarely</td></tr>
    <tr><td>Googlebot</td><td>Google AI Overview</td><td>Yes</td><td>Yes</td></tr>
    <tr><td>Bingbot</td><td>Copilot / Bing</td><td>Yes</td><td>Partial</td></tr>
  </tbody>
</table>
<p><em>~80% of AI traffic comes from bots that don't execute JavaScript and focus on the main content area only.</em></p>

<h2>The practical takeaway</h2>
<p>For your content to appear in AI-generated answers, your most important quotes, statistics, and key claims need to be inside the <strong>main article body</strong> — not in sidebars, popups, or loaded by JavaScript after the page loads.</p>
<p>GenReady's analysis checks every piece of content on your page and tells you exactly which tier it falls into, so you can prioritise your fixes.</p>
`,
  },

  {
    slug: "how-ai-crawlers-read-your-website",
    title: "How AI Crawlers Read Your Website",
    excerpt: "A plain-language guide to what happens during the 3-second AI bot visit — and exactly what gets kept vs. stripped.",
    category: "help" as const,
    metaTitle: "How AI Crawlers Read Your Website | GenReady Help",
    metaDescription: "Understand what happens when GPTBot, ClaudeBot, or PerplexityBot visits your site. Learn what content gets extracted, what gets stripped, and how to optimise for each.",
    content: `
<h2>The 3-second visit</h2>
<p>When an AI crawler visits your page, it completes the entire process in 2–5 seconds. Here's exactly what happens, step by step:</p>
<ol>
  <li><strong>HTTP Request</strong> — The bot sends a plain web request, identical to how your browser fetches a page.</li>
  <li><strong>HTML Download</strong> — The raw HTML is downloaded. No images, no CSS styling, no JavaScript execution.</li>
  <li><strong>Content Extraction</strong> — An algorithm (similar to your browser's "Reader Mode") finds the main article body and strips everything else.</li>
  <li><strong>Index &amp; Store</strong> — The cleaned text is stored. This is what the AI "knows" about your page.</li>
</ol>

<h2>What gets stripped vs. kept</h2>
<table>
  <thead><tr><th>Element</th><th>Kept?</th><th>Why</th></tr></thead>
  <tbody>
    <tr><td>Article body paragraphs</td><td>✅ Yes</td><td>Primary content</td></tr>
    <tr><td>Headings (H1–H6)</td><td>✅ Yes</td><td>Structure signals</td></tr>
    <tr><td>Blockquotes with cite</td><td>✅ Yes</td><td>Authoritative content</td></tr>
    <tr><td>Tables in article</td><td>✅ Yes</td><td>Structured data</td></tr>
    <tr><td>Navigation menus</td><td>❌ Stripped</td><td>Not content</td></tr>
    <tr><td>Sidebar widgets</td><td>⚠️ Usually stripped</td><td>Outside main body</td></tr>
    <tr><td>Cookie banners</td><td>❌ Stripped</td><td>UI chrome, not content</td></tr>
    <tr><td>JS-loaded testimonials</td><td>❌ Never seen</td><td>JS not executed</td></tr>
    <tr><td>Footer links</td><td>❌ Stripped</td><td>Navigation, not content</td></tr>
  </tbody>
</table>

<h2>How GenReady simulates this</h2>
<p>GenReady uses the same extraction algorithm as the leading AI bots — trafilatura, which is the open-source library used by or modelled after tools like GPTBot's extraction pipeline. When you analyse a page, we extract exactly what these bots would extract and score it for quality and completeness.</p>
`,
  },

  {
    slug: "quotes-and-statistics-ai-visibility",
    title: "Quotes & Statistics: What AI Sees (and What It Misses)",
    excerpt: "Why quotes and statistics are the most citable content on your page — and how to make sure AI bots can actually find them.",
    category: "help" as const,
    metaTitle: "Quotes & Statistics: What AI Sees and Misses | GenReady Help",
    metaDescription: "AI systems look for specific, citable evidence when answering questions. Learn how to make your quotes and statistics visible to AI crawlers like GPTBot and PerplexityBot.",
    content: `
<h2>Why quotes and stats matter for AI</h2>
<p>When an AI like ChatGPT or Perplexity answers a question, it doesn't just copy text — it looks for <strong>specific, citable evidence</strong>: expert quotes, percentages, research findings, and concrete numbers. Pages that contain this type of content are far more likely to be cited in AI responses.</p>
<p>Think of it like a journalist writing an article. They want to quote experts and back up claims with data. AI works the same way — it's looking for the "quotable" parts of your page.</p>

<h2>Where you put them matters as much as having them</h2>
<p>A quote in your main article body scores 100%. The same quote in a testimonial carousel or sidebar widget may score 25% or even 0% — depending on whether the bot can access it.</p>

<h3>AI will see this ✅</h3>
<pre><code>&lt;article&gt;
  &lt;p&gt;According to our 2024 survey,
  &lt;strong&gt;87% of marketers&lt;/strong&gt; now use AI tools weekly.&lt;/p&gt;

  &lt;blockquote&gt;
    "AI has fundamentally changed how we think about content strategy."
    &lt;cite&gt;— Jane Smith, CMO at Acme Corp&lt;/cite&gt;
  &lt;/blockquote&gt;
&lt;/article&gt;</code></pre>

<h3>AI will likely miss this ❌</h3>
<pre><code>&lt;!-- Testimonial carousel loaded by JavaScript --&gt;
&lt;div id="testimonials-widget" data-load="lazy"&gt;
  &lt;!-- Content injected here by React --&gt;
&lt;/div&gt;

&lt;!-- Sidebar stat widget --&gt;
&lt;aside class="sidebar"&gt;
  &lt;div class="stat-box"&gt;87% marketers&lt;/div&gt;
&lt;/aside&gt;</code></pre>

<h2>How to fix it</h2>
<ol>
  <li>Move your best quote from a testimonial carousel into the article body using a <code>&lt;blockquote&gt;</code> element.</li>
  <li>Add the statistic directly in a paragraph with context: "In our 2024 study, 87% of users..." is far better than a styled stat box.</li>
  <li>If you use a JavaScript framework (React, Vue, etc.), enable Server-Side Rendering (SSR) so the content exists in the HTML before JavaScript runs.</li>
  <li>Use <code>&lt;cite&gt;</code> tags inside blockquotes to attribute quotes to sources — this gives AI extra confidence to cite you.</li>
</ol>

<h2>What "Outside main content" means</h2>
<p>When GenReady marks a quote or statistic as "Outside main content", it means the item IS in your page's HTML — any bot can technically read it — but it's in a sidebar, footer, or widget area that AI extractors typically skip. Moving it into the main article body will immediately improve its score.</p>
`,
  },

  {
    slug: "javascript-rendering-and-ai-crawlers",
    title: "JavaScript & AI Crawlers: The Invisible Content Problem",
    excerpt: "Modern JavaScript frameworks can make your content completely invisible to AI bots. Here's what's happening and how to fix it.",
    category: "help" as const,
    metaTitle: "JavaScript Rendering and AI Crawlers | GenReady Help",
    metaDescription: "Understand why JavaScript-rendered content is invisible to AI crawlers like GPTBot and ClaudeBot, and learn how Server-Side Rendering (SSR) solves the AI visibility gap.",
    content: `
<h2>What is JavaScript rendering?</h2>
<p>Modern websites often use JavaScript frameworks (React, Vue, Angular, Next.js) that build the page content in the user's browser. When you visit the site in Chrome, you see the full page. But when an AI bot visits, it often sees only the initial HTML skeleton — before JavaScript has run.</p>

<h2>What an AI bot actually downloads</h2>
<p>Here's a comparison of what the bot gets vs. what a human sees in their browser:</p>
<table>
  <thead><tr><th>What the AI bot gets</th><th>What you see in Chrome</th></tr></thead>
  <tbody>
    <tr>
      <td><pre><code>&lt;html&gt;
&lt;body&gt;
  &lt;div id="root"&gt;
    &lt;!-- Loading... --&gt;
  &lt;/div&gt;
  &lt;script src="app.js"&gt;&lt;/script&gt;
&lt;/body&gt;
&lt;/html&gt;</code></pre><p><em>Empty — no real content</em></p></td>
      <td><pre><code>&lt;html&gt;
&lt;body&gt;
  &lt;article&gt;
    &lt;h1&gt;Your Article&lt;/h1&gt;
    &lt;p&gt;All your content...&lt;/p&gt;
    &lt;blockquote&gt;Your quote&lt;/blockquote&gt;
    &lt;p&gt;87% of users...&lt;/p&gt;
  &lt;/article&gt;
&lt;/body&gt;
&lt;/html&gt;</code></pre><p><em>Full content visible</em></p></td>
    </tr>
  </tbody>
</table>
<p>This gap — between what bots see and what humans see — is called the <strong>AI Visibility Gap</strong>.</p>

<h2>The solution: Server-Side Rendering (SSR)</h2>
<p>SSR means the server builds the full HTML page before sending it — so bots and users both receive complete content immediately. The most popular JavaScript frameworks all support this:</p>
<ul>
  <li><strong>Next.js</strong> — React with SSR built-in (most popular)</li>
  <li><strong>Nuxt</strong> — Vue with SSR built-in</li>
  <li><strong>Astro</strong> — Static + partial hydration (excellent for content sites)</li>
  <li><strong>SvelteKit</strong> — Svelte with SSR built-in</li>
  <li><strong>Gatsby</strong> — React static site generator</li>
  <li><strong>Remix</strong> — React SSR focused</li>
</ul>

<h2>Not a developer? Here's what to tell yours</h2>
<blockquote>
  <p>"Our content isn't visible to AI crawlers because it's rendered by JavaScript. Can we enable Server-Side Rendering (SSR) or pre-rendering so the full content is in the initial HTML response?"</p>
</blockquote>
<p>Most modern frameworks support this with minimal changes. For static content sites, a full static build (SSG — Static Site Generation) is even better: every page is pre-built as pure HTML.</p>
`,
  },

  {
    slug: "why-word-count-affects-ai-readiness",
    title: "Why Word Count Affects Your AI Readiness Score",
    excerpt: "It's not about stuffing words — it's about depth. Learn how content length signals quality to AI systems.",
    category: "help" as const,
    metaTitle: "Why Word Count Affects Your AI Readiness Score | GenReady Help",
    metaDescription: "AI systems prefer comprehensive content. Learn how content length affects your AI readiness score and what word counts work best for different types of pages.",
    content: `
<h2>It's not about stuffing words — it's about depth</h2>
<p>AI systems prefer to cite sources that <strong>thoroughly cover a topic</strong>. A 200-word page about "how to bake sourdough" gives an AI very little to work with. A 1,200-word page with step-by-step instructions, ingredient ratios, and troubleshooting tips gives it everything it needs to quote you confidently.</p>

<h2>The scoring curve</h2>
<table>
  <thead><tr><th>Word Count</th><th>Score</th><th>What it signals</th></tr></thead>
  <tbody>
    <tr><td>Under 300</td><td>1–3/10</td><td>Too thin — AI skips or doesn't cite</td></tr>
    <tr><td>300–600</td><td>3–6/10</td><td>Minimal — covers basics only</td></tr>
    <tr><td>600–1,500</td><td>6–9/10</td><td>Good — solid article or guide</td></tr>
    <tr><td>1,500–3,000</td><td>9–10/10</td><td>Excellent — comprehensive coverage</td></tr>
    <tr><td>Over 3,000</td><td>8–10/10</td><td>Great but watch for padding</td></tr>
  </tbody>
</table>

<h2>Important: this counts only what AI bots see</h2>
<p>The word count shown in your report is what the AI crawler actually extracted — the main content after stripping navigation, sidebars, and footers. Your total page may have more words, but they don't all count toward AI coverage.</p>
<p>This is why a 3,000-word page can still score low if most of its content is in sidebars or JavaScript-loaded sections.</p>

<h2>Quick win: how to increase your AI-visible word count</h2>
<ul>
  <li>Expand the main article body — not sidebars or footer text</li>
  <li>Add concrete examples and case studies</li>
  <li>Answer follow-up questions readers might have (FAQ sections work well)</li>
  <li>Include a step-by-step process or methodology</li>
  <li>Add a summary section at the end recapping key points</li>
</ul>
`,
  },

  {
    slug: "why-authorship-matters-for-ai-visibility",
    title: "Why Authorship Matters for AI Visibility",
    excerpt: "AI systems use authorship as a trust signal. Anonymous content gets deprioritised. Here's how to fix it.",
    category: "help" as const,
    metaTitle: "Why Authorship Matters for AI Visibility | GenReady Help",
    metaDescription: "Learn why AI systems like ChatGPT and Perplexity use author signals as a quality filter, and how to add strong authorship signals to your content.",
    content: `
<h2>AI asks: "Who said this?"</h2>
<p>When an AI decides whether to cite your content, one of its key signals is <strong>who wrote it</strong>. Anonymous content carries less weight than content tied to a named expert. This maps directly to Google's E-E-A-T framework (Experience, Expertise, Authoritativeness, Trustworthiness) — which AI systems have adopted as a quality signal.</p>

<h2>The spectrum of author signals</h2>
<table>
  <thead><tr><th>Author signal</th><th>Trust level</th><th>Example</th></tr></thead>
  <tbody>
    <tr><td>No author at all</td><td>Very low</td><td>(no byline)</td></tr>
    <tr><td>Generic name</td><td>Low</td><td>"By Admin" or "By Staff"</td></tr>
    <tr><td>Full name only</td><td>Basic</td><td>"By Jane Smith"</td></tr>
    <tr><td>Name + title</td><td>Medium</td><td>"By Jane Smith, Senior Researcher"</td></tr>
    <tr><td>Name + bio + credentials</td><td>High</td><td>Full author bio with links</td></tr>
    <tr><td>All of the above + Person schema</td><td>Maximum</td><td>Structured data declares authorship formally</td></tr>
  </tbody>
</table>

<h2>The authorship checklist</h2>
<ul>
  <li>Add the author's real full name (not "Admin" or "Staff")</li>
  <li>Link to an author bio page with credentials</li>
  <li>Include a short bio directly on the page (2–3 sentences)</li>
  <li>Link to the author's LinkedIn or professional social profile</li>
  <li>Use structured data (Person schema) to formally declare authorship</li>
</ul>

<h2>A note on homepages</h2>
<p>Author signals are not evaluated for homepages — they represent your organisation, not an individual author. This metric applies to blog posts, guides, and other editorial content where individual expertise is relevant.</p>
`,
  },

  {
    slug: "content-freshness-and-ai-readiness",
    title: "Content Freshness: Why AI Prefers Up-to-Date Pages",
    excerpt: "AI systems use publication and modification dates as a quality filter. Learn how to signal freshness and improve your recency score.",
    category: "help" as const,
    metaTitle: "Content Freshness and AI Readiness | GenReady Help",
    metaDescription: "Discover why AI systems like Perplexity and ChatGPT prefer fresh content, how publication dates are detected, and how to signal content freshness correctly.",
    content: `
<h2>AI cares about "when" as much as "what"</h2>
<p>AI systems answering user questions want to give accurate, current information. A page about "best AI tools in 2021" published three years ago is likely outdated. AI systems use <strong>publication and modification dates</strong> as a quality filter — fresh content gets preferred for most topics.</p>

<h2>How freshness is scored</h2>
<table>
  <thead><tr><th>Last updated</th><th>Score</th><th>AI treatment</th></tr></thead>
  <tbody>
    <tr><td>Within 30 days</td><td>10/10</td><td>Actively preferred for current topics</td></tr>
    <tr><td>1–3 months</td><td>8.5/10</td><td>Still current for most topics</td></tr>
    <tr><td>3–6 months</td><td>7/10</td><td>Acceptable for evergreen topics</td></tr>
    <tr><td>6–12 months</td><td>5/10</td><td>May be deprioritised for fast-moving fields</td></tr>
    <tr><td>1–2 years</td><td>3/10</td><td>Likely outdated — AI may skip</td></tr>
    <tr><td>Over 2 years</td><td>1/10</td><td>High risk of being ignored entirely</td></tr>
  </tbody>
</table>

<h2>How to signal freshness to AI bots</h2>
<ol>
  <li><strong>HTML date tag</strong> — Add <code>&lt;time datetime="2024-03-01"&gt;</code> around your publish date</li>
  <li><strong>Open Graph meta tags</strong> — Use <code>article:published_time</code> and <code>article:modified_time</code></li>
  <li><strong>Structured data</strong> — Add <code>datePublished</code> and <code>dateModified</code> to your Article JSON-LD</li>
  <li><strong>Content maintenance</strong> — Review and update old articles regularly — even minor updates reset the "modified" date</li>
</ol>

<h2>No date detected?</h2>
<p>If GenReady couldn't detect a date on your page, AI crawlers can't either. Adding a visible "Published: March 2024" line with a proper HTML <code>&lt;time&gt;</code> tag is one of the quickest improvements you can make to your AI readiness score.</p>
`,
  },
];

// ── Seeder ────────────────────────────────────────────────────────────────────

async function seed() {
  console.log(`Seeding ${ARTICLES.length} help articles...`);
  let created = 0;
  let updated = 0;

  for (const article of ARTICLES) {
    const now = new Date();
    const result = await db
      .insert(articles)
      .values({
        title: article.title,
        slug: article.slug,
        content: article.content.trim(),
        excerpt: article.excerpt,
        category: article.category,
        status: "published",
        metaTitle: article.metaTitle,
        metaDescription: article.metaDescription,
        publishedAt: now,
      })
      .onConflictDoUpdate({
        target: articles.slug,
        set: {
          title: article.title,
          content: article.content.trim(),
          excerpt: article.excerpt,
          metaTitle: article.metaTitle,
          metaDescription: article.metaDescription,
          status: "published",
          publishedAt: sql`COALESCE(${articles.publishedAt}, NOW())`,
          updatedAt: now,
        },
      })
      .returning({ id: articles.id, slug: articles.slug });

    if (result.length > 0) {
      const action = result[0] ? 'upserted' : 'skipped';
      console.log(`  ✓ ${action}: /help/${article.slug}`);
      created++;
    }
  }

  console.log(`\nDone. ${created} articles seeded.`);
  console.log("\nPublished at:");
  ARTICLES.forEach(a => console.log(`  https://genready.ai/help/${a.slug}`));
}

seed()
  .catch((err) => { console.error("Seed failed:", err); process.exit(1); })
  .finally(() => pool.end());
