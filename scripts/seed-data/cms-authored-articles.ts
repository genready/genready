/**
 * Help articles that were authored directly in the CMS.
 *
 * These existed only in the production database - not in the seed script and
 * not in Den - so they had no version-controlled copy and nothing to roll
 * back to. Captured here from the live /api/articles response so they are
 * tracked in git like the rest.
 *
 * They are standalone /help/ pages and FAQs, not help-drawer content: each
 * one's metricKey equals its own slug and no report metric resolves to it.
 * That is why they do not carry the three canonical drawer sections, and why
 * scripts/help-content-audit.ts does not check them for those.
 *
 * Content is byte-identical to what production served when captured. Edit it
 * here and re-seed with --force rather than editing in the CMS, or the two
 * will drift apart again.
 */
import type { SeedArticle } from './help-articles';

export const cmsAuthoredArticles: SeedArticle[] = [
  {
    title: 'Common Errors Explained',
    slug: 'common-errors-explained',
    helpCategory: 'troubleshooting',
    helpOrder: 10,
    metricKey: 'common-errors-explained',
    excerpt:
      'What the most common GenReady analysis errors mean and how to resolve them — from timeout errors to blocked crawling.',
    content: `<h2>Error types</h2>
<p>Sometimes a GenReady analysis can't complete successfully or produces unexpected results. Here are the most common errors and what to do about them.</p>

<h3>Page not reachable (HTTP error)</h3>
<p>GenReady couldn't fetch your page. Common causes:</p>
<ul>
<li><strong>404 Not Found</strong> — The URL doesn't exist. Double-check for typos.</li>
<li><strong>403 Forbidden</strong> - The server refused our bot. The same is true for 401 and 402. We take that as the answer and do not read the page. If it is your site, add it to your sites and scan the page again. We then ask once more with the name of a desktop browser. You get a report if the site sends the page.</li>
<li><strong>500/502/503 Server Error</strong> — Your server had an error. Try again in a few minutes.</li>
<li><strong>SSL/TLS error</strong> — Your site's SSL certificate may be expired or misconfigured.</li>
</ul>

<h3>Timeout error</h3>
<p>The page took too long to respond. GenReady waits up to 30 seconds for a response. If your server is slow or the page is extremely large, it may time out.</p>
<p><strong>Fix:</strong> Check your server's response time. If it is often slow, a bot can give up too. OpenAI, Anthropic and Perplexity do not publish their time limits.</p>

<h3>No content extracted</h3>
<p>GenReady received an HTML response but couldn't find any meaningful content. This usually means:</p>
<ul>
<li><strong>Client-side rendering</strong> - The page builds its text with JavaScript, and our browser did not get the text in time.</li>
<li><strong>Login wall</strong> — The content is behind authentication.</li>
<li><strong>Redirect loop</strong> — The URL redirects multiple times and never reaches actual content.</li>
</ul>
<p><strong>Fix:</strong> Check "View Page Source" on your page. If your text is not in the HTML, use server-side rendering. See our guide on <a href="/help/fixing-javascript-rendering-for-ai-visibility">fixing JavaScript rendering</a>.</p>

<h3>Robots.txt blocking</h3>
<p>A one-page check still runs, because you asked for the page yourself. A scan of the full site skips the pages that <code>robots.txt</code> blocks for our bot. <a href="/bot">This page</a> explains what our bot does.</p>
<p><strong>Fix:</strong> Read your <code>robots.txt</code>. Check that it does not block the bots that may read your site.</p>

<h3>Redirect detected</h3>
<p>Your URL redirects to a different page. GenReady follows redirects and analyses the final destination. If the redirect target isn't what you expected, you may have entered the wrong URL or your site has redirect rules you're not aware of.</p>

<table>
<thead><tr><th>Error</th><th>Most common cause</th><th>Quick fix</th></tr></thead>
<tbody>
<tr><td>HTTP 404</td><td>Typo in URL</td><td>Check the URL and re-analyse</td></tr>
<tr><td>HTTP 403</td><td>Bot blocking</td><td>If it is your site, add it to your sites and scan again</td></tr>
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
    title: 'Keeping Content Fresh: A Practical Guide',
    slug: 'content-freshness-and-ai-readiness',
    helpCategory: 'freshness',
    helpOrder: 20,
    metricKey: 'content-freshness-and-ai-readiness',
    excerpt:
      'What is known about new and old pages in AI answers, and how to keep your facts and dates right.',
    content: `<h2>Why freshness matters</h2>
<p>A <a href="https://ahrefs.com/blog/do-ai-assistants-prefer-to-cite-fresh-content/">study by Ahrefs</a> (July 2025) found that AI assistants cite somewhat newer pages than Google does. The average cited page was still almost 3 years old. The date matters most for topics that change, like prices, laws and software.</p>

<h2>What freshness signals exist</h2>

<table>
<thead><tr><th>Signal</th><th>Where it appears</th><th>What it tells</th></tr></thead>
<tbody>
<tr><td>Published date</td><td>Visible on page + <code>datePublished</code> in schema</td><td>When the page was made</td></tr>
<tr><td>Last modified date</td><td><code>dateModified</code> in schema + HTTP headers</td><td>When it last changed</td></tr>
<tr><td>Year references in content</td><td>"As of [month, year]"</td><td>When a statement was true</td></tr>
<tr><td>Sitemap <code>&lt;lastmod&gt;</code></td><td>XML sitemap</td><td>When the page changed. Google uses it only if it is correct</td></tr>
<tr><td>Update notes</td><td>"Updated [month, year]: new prices"</td><td>What changed</td></tr>
</tbody>
</table>

<h2>How the age changes our score</h2>
<p>The score goes down evenly over one year. These steps are our own choice.</p>
<ol>
<li><strong>New page</strong>: close to 10 of 10</li>
<li><strong>6 months old</strong>: about 5 of 10</li>
<li><strong>One year old or more</strong>: 0 of 10. A page on a topic that does not change can still be right</li>
<li><strong>No date</strong>: 5 of 10, because we cannot tell the age</li>
</ol>

<h2>How to keep content fresh</h2>
<ol>
<li><strong>Add a "Last updated" date</strong> on the page and in your schema markup. Change it only after a real change: <a href="https://developers.google.com/search/docs/fundamentals/creating-helpful-content">Google names a new date without a real change</a> as a warning sign</li>
<li><strong>Review quarterly</strong> — Set a reminder to check your top 20 pages for outdated statistics, broken links, or stale references</li>
<li><strong>Check the years in the text</strong> - look up the number again, then correct the number and the year together</li>
<li><strong>Add new data</strong> — When fresh industry reports come out, update your articles with the latest numbers</li>
<li><strong>Use <code>dateModified</code></strong> in your Article schema - this is the date in a form for machines</li>
</ol>

<h2>What GenReady checks</h2>
<p>GenReady's report looks for visible publication dates, <code>datePublished</code> and <code>dateModified</code> in structured data, and references to recent years in your content. A page without a date gets 5 of 10.</p>

<div class="tip">
<h3>💡 Quick win</h3>
<p>Open your most important article and correct the facts that are old. Then change the visible date and <code>dateModified</code> in the schema markup.</p>
</div>`,
  },
  {
    title: 'How to Fix JavaScript Rendering for AI Crawlers',
    slug: 'fixing-javascript-rendering-for-ai-visibility',
    helpCategory: 'javascript-rendering',
    helpOrder: 30,
    metricKey: 'fixing-javascript-rendering-for-ai-visibility',
    excerpt:
      'Step-by-step guide to making JavaScript-rendered content visible to AI crawlers using SSR, pre-rendering, and hybrid approaches.',
    content: `<h2>The goal</h2>
<p>Make your content appear in the raw HTML response so that a bot can read it without JavaScript. Here are the practical approaches, ordered from most to least recommended.</p>

<h2>Option 1: Server-Side Rendering (SSR)</h2>
<p>This is the safest way. Your server executes the JavaScript and sends fully-rendered HTML to every visitor - human or bot.</p>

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
<li><strong>Hugo / Jekyll / 11ty</strong> - Pure static generators, so the text is always in the HTML</li>
</ul>

<h2>Option 3: Pre-rendering services</h2>
<p>If you can't switch frameworks, a pre-rendering service sits between your server and crawlers, executing JavaScript and serving the resulting HTML to bots:</p>
<ul>
<li><strong>Prerender.io</strong> — detects bot user-agents and serves cached static HTML</li>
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
<p>Fix your most important pages first - homepage, key product/service pages, and top blog posts. Use GenReady to identify which pages need attention.</p>
</div>`,
  },
  {
    title: 'How AI Crawlers Read Your Website',
    slug: 'how-ai-crawlers-read-your-website',
    helpCategory: 'getting-started',
    helpOrder: 20,
    metricKey: 'how-ai-crawlers-read-your-website',
    excerpt:
      'A practical guide to how GPTBot, ClaudeBot, PerplexityBot, and other AI crawlers discover, fetch, and process your web pages.',
    content: `<h2>What are AI crawlers?</h2>
<p>AI crawlers are bots of AI companies. Some collect pages to train a model. Some build an index for AI search. Others open a page at the moment a user asks about it.</p>

<p>Examples:</p>
<table>
<thead><tr><th>Crawler</th><th>Operator</th><th>Purpose</th></tr></thead>
<tbody>
<tr><td>GPTBot</td><td>OpenAI</td><td>Training data for OpenAI models</td></tr>
<tr><td>OAI-SearchBot</td><td>OpenAI</td><td>Search results and citations in ChatGPT</td></tr>
<tr><td>ClaudeBot</td><td>Anthropic</td><td>Training data for Claude models</td></tr>
<tr><td>PerplexityBot</td><td>Perplexity AI</td><td>Search in Perplexity, not training</td></tr>
<tr><td>Google-Extended</td><td>Google</td><td>A name in robots.txt for Gemini training. It has no bot of its own</td></tr>
<tr><td>Bytespider</td><td>ByteDance</td><td>Training data for ByteDance</td></tr>
</tbody>
</table>

<h2>How they work — step by step</h2>
<ol>
<li><strong>Discovery</strong> - The crawler finds your URL through sitemaps, internal links, or external backlinks. A sitemap helps Google and Bing. OpenAI, Anthropic and Perplexity do not say if their bots read it.</li>
<li><strong>Robots.txt check</strong> — The bot reads your <code>robots.txt</code> to see whether it's allowed to crawl. Each AI bot has its own user-agent string, so you can allow or block them individually.</li>
<li><strong>Fetch</strong> - The bot asks your server for the page. In <a href="https://vercel.com/blog/the-rise-of-the-ai-crawler">a study by Vercel and MERJ</a> (December 2024), the bots of OpenAI, Anthropic and Perplexity did not run JavaScript.</li>
<li><strong>Parse &amp; extract</strong> - Many tools remove navigation and ads and keep the main text. We know of no AI search engine that publishes the details.</li>
<li><strong>Index / embed</strong> - The text goes into a search index or into training data.</li>
</ol>

<h2>What makes a page easy to use</h2>
<p>These points help a reader and a tool that reads the page:</p>
<ul>
<li><strong>Clearly structured</strong> - Headings (<code>&lt;h1&gt;</code>–<code>&lt;h3&gt;</code>), lists and tables make the parts of a page easy to find.</li>
<li><strong>Fact-rich</strong> - Names, numbers, dates and quotes give an answer something concrete to use.</li>
<li><strong>Self-contained</strong> — Pages that answer a question completely are more useful than pages that require clicking through multiple links.</li>
<li><strong>Accessible in raw HTML</strong> - A bot can miss text that needs JavaScript, a login or a scroll.</li>
</ul>

<div class="tip">
<h3>💡 Quick check</h3>
<p>View your page source (<code>Ctrl+U</code> in most browsers) and search for your main content. If your text is there, a bot does not need JavaScript to read it. If you see an empty <code>&lt;div id="root"&gt;&lt;/div&gt;</code>, a bot without JavaScript gets no text.</p>
</div>

<h2>How GenReady helps</h2>
<p>GenReady's AI Readiness report analyses your page from an AI crawler's perspective - checking whether your content is visible in raw HTML, well structured, and specific enough to quote. The Crawlability section specifically flags issues that would prevent AI bots from accessing your content.</p>`,
  },
  {
    title: 'JavaScript Rendering Explained: SSR, SSG and Client-Side',
    slug: 'javascript-rendering-and-ai-crawlers',
    helpCategory: 'javascript-rendering',
    helpOrder: 20,
    metricKey: 'javascript-rendering-and-ai-crawlers',
    excerpt:
      'What a bot without JavaScript gets from your site, and which ways of rendering (SSR, SSG, ISR) put your text in the HTML.',
    content: `<h2>The JavaScript problem</h2>
<p>Modern web development loves JavaScript frameworks - React, Next.js, Vue, Nuxt, Angular, Svelte. They create fast, interactive user experiences. But many AI bots do not run JavaScript. In <a href="https://vercel.com/blog/the-rise-of-the-ai-crawler">a study by Vercel and MERJ</a> (December 2024), the bots of OpenAI, Anthropic, Meta, ByteDance and Perplexity <strong>read only the raw HTML</strong>. Googlebot and Bingbot can run JavaScript.</p>

<p>The crawler pages of OpenAI, Anthropic and Perplexity do not say this, and it can change. Text in the raw HTML is safe in every case. If your HTML has only a <code>&lt;script&gt;</code> tag, a bot without JavaScript gets an empty page.</p>

<h2>Rendering strategies explained</h2>

<table>
<thead><tr><th>Strategy</th><th>How it works</th><th>Text in the raw HTML?</th></tr></thead>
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
<li><strong>Use GenReady</strong> - our report loads the raw HTML, opens the page in a browser, and shows the difference.</li>
</ol>

<h2>Common framework defaults</h2>
<ul>
<li><strong>Create React App</strong> - CSR only (❌ no text in the raw HTML)</li>
<li><strong>Next.js</strong> — SSR/SSG by default (✅ but check each route)</li>
<li><strong>Gatsby</strong> - SSG (✅)</li>
<li><strong>Nuxt</strong> - SSR by default (✅)</li>
<li><strong>Angular (standard)</strong> - CSR only (❌ no text in the raw HTML)</li>
<li><strong>Angular Universal</strong> - SSR (✅)</li>
<li><strong>SvelteKit</strong> - SSR by default (✅)</li>
<li><strong>WordPress</strong> - Server-rendered PHP (✅, but a theme with much JavaScript can break it)</li>
</ul>

<div class="tip">
<h3>💡 The fastest fix</h3>
<p>If you're on a CSR framework like Create React App, one way is to move to a framework with server-side rendering, like Next.js for React. If that is too much work, consider a pre-rendering service that generates static HTML snapshots for crawlers.</p>
</div>`,
  },
  {
    title: 'Quotes and Statistics: Give an Answer Something to Use',
    slug: 'quotes-and-statistics-ai-visibility',
    helpCategory: 'content-substance',
    helpOrder: 30,
    metricKey: 'quotes-and-statistics-ai-visibility',
    excerpt:
      'What a research paper found about sources, quotes and statistics, and how to add real ones.',
    content: `<h2>What is known</h2>
<p>In <a href="https://arxiv.org/abs/2311.09735">one research paper (GEO, 2023)</a>, pages with added sources, quotes and statistics got 15 to 40% more visibility in AI answers, depending on the measure. It was a test, and the effect depends on the topic. The paper did not test our own checks.</p>
<p>Only use real numbers and real quotes, and link to the source.</p>

<h2>Why it helps a reader</h2>

<ul>
<li><strong>A number says more than "most"</strong> - and a reader can check it if you link to the source</li>
<li><strong>A name can be checked</strong> - "[name], [job] at [company], says" tells a reader who said it</li>
<li><strong>A short fact is easy to quote</strong> - it makes sense also outside your page</li>
</ul>

<h2>What counts as a "quote or statistic"</h2>
<table>
<thead><tr><th>Type</th><th>Example</th><th>Can a reader check it?</th></tr></thead>
<tbody>
<tr><td>Expert quote</td><td>"[quote]" - [name], [job], [company]</td><td>Yes, with a link to the quote</td></tr>
<tr><td>Named statistic</td><td>According to [source], [number]% of [group] do this</td><td>Yes, with a link to the source</td></tr>
<tr><td>Research finding</td><td>A study by [name] ([year]) found that…</td><td>Yes, with a link to the study</td></tr>
<tr><td>Percentage / number</td><td>Revenue grew [number]% in one year</td><td>Only if you say where the number comes from</td></tr>
<tr><td>Vague claim</td><td>"Studies show that most people…"</td><td>No</td></tr>
</tbody>
</table>

<h2>How to add more data to your content</h2>
<ol>
<li><strong>Find industry reports</strong> — Gartner, McKinsey, Forrester, Statista, and government agencies publish data you can cite</li>
<li><strong>Interview experts</strong> - Ask a person who knows the topic for one sentence, and ask if you may print it</li>
<li><strong>Use your own data</strong> - Internal metrics, survey results, and case study numbers exist only on your site</li>
<li><strong>Add dates to statistics</strong> - The year tells a reader how old the number is</li>
<li><strong>Attribute everything</strong> — Name the source, person, or organization behind every data point</li>
</ol>

<div class="tip">
<h3>💡 Quick win</h3>
<p>Find one claim in your article that a reader could doubt. Add a real number to it and a link to the source.</p>
</div>`,
  },
  {
    title: 'Report Not Loading',
    slug: 'report-not-loading',
    helpCategory: 'troubleshooting',
    helpOrder: 20,
    metricKey: 'report-not-loading',
    excerpt:
      "Troubleshooting steps when your GenReady report won't load, is stuck, or shows incomplete results.",
    content: `<h2>Common loading issues</h2>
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
<li><strong>Content sections empty</strong> - We found no text to measure, also after we opened the page in a browser. A login, a consent window or a very slow page can be the cause.</li>
<li><strong>Structured data section empty</strong> — Your page doesn't have any JSON-LD, Open Graph, or meta tag structured data. This is an area to improve, not an error.</li>
<li><strong>Crawlability section has warnings</strong> - These are real findings, not errors. Each one says what to do.</li>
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
<tr><td>Partial results</td><td>No text found, or no structured data</td><td>Not an error - improve your page</td></tr>
<tr><td>Blank page</td><td>Cache or extension issue</td><td>Clear cache, try incognito</td></tr>
<tr><td>Report not found</td><td>Invalid or lost report URL</td><td>Re-run the analysis</td></tr>
</tbody>
</table>

<div class="tip">
<h3>💡 Pro tip</h3>
<p>After running an analysis, bookmark the report URL or copy it immediately. Each report has a permanent link you can share with your team or revisit later to track improvements over time.</p>
</div>`,
  },
  {
    title: 'Understanding Your Scores',
    slug: 'understanding-your-scores',
    helpCategory: 'getting-started',
    helpOrder: 10,
    metricKey: 'understanding-your-scores',
    excerpt:
      'A complete guide to reading your GenReady AI Readiness report — what each score means and how to prioritise improvements.',
    content: `<h2>How scoring works</h2>
<p>Your GenReady report analyses your page across multiple dimensions and produces scores at three levels: <strong>individual metrics</strong>, <strong>two main categories</strong>, and an <strong>overall AI Readiness score</strong>.</p>

<h3>Overall AI Readiness score (0-100)</h3>
<p>Your overall score is a 50/50 blend of your Content score and your Crawlability score:</p>
<p><strong>AI Readiness = 50% Content + 50% Crawlability</strong></p>

<table>
<thead><tr><th>Score range</th><th>Rating</th><th>What it means</th></tr></thead>
<tbody>
<tr><td>85-100</td><td><strong>Pass</strong></td><td>We found few problems on this page</td></tr>
<tr><td>50-84</td><td><strong>Fair</strong></td><td>We found some problems. The report lists them</td></tr>
<tr><td>0-49</td><td><strong>Fail</strong></td><td>We found serious problems. Fix them first</td></tr>
</tbody>
</table>

<h3>Content score</h3>
<p>The Content score looks at the text of your page. It has five categories. We chose the weights ourselves:</p>

<table>
<thead><tr><th>Category</th><th>Weight</th><th>What it measures</th></tr></thead>
<tbody>
<tr><td><strong>Density</strong></td><td>33%</td><td>Names, numbers and dates in your text, and words that add nothing</td></tr>
<tr><td><strong>Factuality</strong></td><td>25%</td><td>Links to other sites, and the match between title and text. Not counted for homepages, product pages, landing pages and other pages that are not articles</td></tr>
<tr><td><strong>Structure</strong></td><td>20%</td><td>How well your content is organized (heading hierarchy, tables/lists, schema markup)</td></tr>
<tr><td><strong>Freshness</strong></td><td>9%</td><td>The date of the page. Not counted for the same pages. The other categories then count more</td></tr>
<tr><td><strong>Originality</strong></td><td>13%</td><td>Repeated words and sentences on the page, and stock phrases</td></tr>
</tbody>
</table>

<h3>Crawlability score (0-100)</h3>
<p>The Crawlability score measures if bots can reach your page and get its text. It checks things like HTTPS, robots.txt, response speed, sitemap, JavaScript rendering, and more.</p>

<p>Some issues act as hard caps on your Crawlability score. For example, if your robots.txt blocks all AI crawlers, your Crawlability score cannot go above 10 regardless of other factors.</p>

<table>
<thead><tr><th>Score range</th><th>What it means</th></tr></thead>
<tbody>
<tr><td>85-100</td><td>We found no serious access problem</td></tr>
<tr><td>50-84</td><td>We found some access problems</td></tr>
<tr><td>0-49</td><td>We found serious access problems</td></tr>
</tbody>
</table>

<h3>Individual metrics (0-10)</h3>
<p>Each category contains specific metrics scored on a 0-10 scale. These are shown with a status label:</p>

<table>
<thead><tr><th>Score</th><th>Status</th><th>What it means</th></tr></thead>
<tbody>
<tr><td>8-10</td><td><strong>Pass</strong></td><td>This area is in good shape</td></tr>
<tr><td>4-7</td><td><strong>Warn</strong></td><td>There is room for improvement</td></tr>
<tr><td>0-3</td><td><strong>Fail</strong></td><td>This area needs attention</td></tr>
</tbody>
</table>

<h2>How to read your report</h2>
<ol>
<li><strong>Start with the overall score</strong> - get the big picture</li>
<li><strong>Check Content and Crawlability</strong> - identify which half is pulling your score down</li>
<li><strong>Look at failing metrics (red)</strong> - start with these</li>
<li><strong>Read the recommendations</strong> - each metric includes specific advice on how to improve</li>
<li><strong>Prioritize Crawlability first</strong> - if a bot cannot reach your page, a better text does not help it</li>
</ol>

<h2>Score calculations</h2>
<p>We load the raw HTML, and we open the page in a browser. The content score uses the full text. The crawlability score goes down if a bot without JavaScript gets less text.</p>

<p>The score is a checklist with numbers. It does not predict if an AI cites your page. Use it to compare your page with itself after a change. <a href="/how-the-score-works">How the score works</a> shows the points of each access check and the weight of each content group.</p>

<div class="tip">
<h3>💡 Focus on impact</h3>
<p>Don't try to fix everything at once. Start with the first problems in the fix list of your report. Click on any metric in your report to read its detailed help article with specific improvement steps.</p>
</div>`,
  },
  {
    title: 'Author Info: Show Who Wrote the Page',
    slug: 'why-authorship-matters-for-ai-visibility',
    helpCategory: 'trust-authority',
    helpOrder: 30,
    metricKey: 'why-authorship-matters-for-ai-visibility',
    excerpt: 'Why a real author name helps your readers, and what is known about AI search.',
    content: `<h2>Why it matters</h2>
<p>A real name gives a reader a reason to trust the page. <a href="https://developers.google.com/search/docs/fundamentals/creating-helpful-content">Google recommends</a> to show who made the content. It <a href="https://developers.google.com/search/docs/fundamentals/seo-starter-guide">also says</a> that E-E-A-T (experience, expertise, authoritativeness, trustworthiness) is not a ranking factor. We know of no AI company that says how it uses an author name.</p>
<p>In GenReady, the name of an author, with a bio, contact details and a social link, can add up to 0.5 of 10 points to the content score. The name alone adds 0.15. A page without one loses nothing.</p>

<h2>What helps a reader</h2>

<ul>
<li><strong>Author name</strong> - A real name says more than "Admin"</li>
<li><strong>Credentials and expertise</strong> - On a health article, a reader wants to know if a doctor wrote it</li>
<li><strong>Author bio / about page</strong> - A linked page shows what else the person did</li>
<li><strong>Structured data</strong> - JSON-LD <code>author</code> markup in <code>Article</code> schema states the author in a form for machines</li>
<li><strong>Consistent identity</strong> - Write the name in the same way everywhere</li>
</ul>

<table>
<thead><tr><th>What you show</th><th>Example</th><th>What a reader learns</th></tr></thead>
<tbody>
<tr><td>No author</td><td>Page with no byline or attribution</td><td>Nothing</td></tr>
<tr><td>Generic author</td><td>"By Admin" or "Staff Writer"</td><td>Almost nothing</td></tr>
<tr><td>Named author</td><td>"By [name]"</td><td>Who wrote it</td></tr>
<tr><td>Named + credentials</td><td>"By [name], [job]"</td><td>Who wrote it, and why they know the topic</td></tr>
<tr><td>Named + bio + schema</td><td>Full byline with linked author page &amp; JSON-LD</td><td>The same, and a way to check it</td></tr>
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
<p>If your articles currently show "Admin" or no author, add a real byline with the writer's name and a one-line credential. "By [name], [job] at [company]" is enough.</p>
</div>`,
  },
  {
    title: 'Why Some Content Is Invisible to AI',
    slug: 'why-some-content-is-invisible-to-ai',
    helpCategory: 'getting-started',
    helpOrder: 30,
    metricKey: 'why-some-content-is-invisible-to-ai',
    excerpt:
      'Common reasons your content might not appear in AI-generated answers — from JavaScript rendering to robots.txt blocks.',
    content: `<h2>The visibility problem</h2>
<p>A page can look fine in your browser, and a bot still gets no text from it. Check these causes before you change the text. A bot that can read the page can still decide not to cite it.</p>

<h2>What can hide your text from a bot</h2>

<h3>1. Client-side JavaScript rendering</h3>
<p>If your site is built with React, Vue, Angular, or another SPA framework and relies on client-side rendering, the initial HTML response is often just an empty shell:</p>
<pre><code>&lt;div id="app"&gt;&lt;/div&gt;
&lt;script src="/bundle.js"&gt;&lt;/script&gt;</code></pre>
<p>Human visitors see the full page because their browser executes the JavaScript. A bot without JavaScript gets no text. In <a href="https://vercel.com/blog/the-rise-of-the-ai-crawler">a study by Vercel and MERJ</a> (December 2024), the bots of OpenAI, Anthropic and Perplexity did not run JavaScript.</p>

<h3>2. Robots.txt blocking</h3>
<p>A plugin or a template can block AI search bots without your knowledge. Check your <code>robots.txt</code> for rules like:</p>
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
<p>This does not hide your text. Schema markup is useful for Google's rich results. <a href="https://ahrefs.com/blog/schema-ai-citations/">A study by Ahrefs</a> (May 2026) did not find more AI citations after a page added it.</p>

<table>
<thead><tr><th>Issue</th><th>Impact</th><th>Fix difficulty</th></tr></thead>
<tbody>
<tr><td>Client-side JS rendering</td><td>Critical — content completely missing</td><td>Medium (requires SSR/SSG)</td></tr>
<tr><td>Robots.txt blocks</td><td>Critical - the bots are asked to stay away</td><td>Easy (edit one file)</td></tr>
<tr><td>Auth / paywalls</td><td>High — content inaccessible</td><td>Varies</td></tr>
<tr><td>Lazy loading</td><td>Medium — some content missing</td><td>Easy</td></tr>
<tr><td>No structured data</td><td>Low - the text is there</td><td>Easy</td></tr>
</tbody>
</table>

<div class="tip">
<h3>💡 Quick test</h3>
<p>Run <code>curl -s https://yoursite.com/page | grep "your key phrase"</code> in a terminal. If the text does not appear, a bot without JavaScript does not get it. GenReady does this check automatically in every report.</p>
</div>`,
  },
  {
    title: 'Thin Content: When a Page Has Few Words',
    slug: 'why-word-count-affects-ai-readiness',
    helpCategory: 'content-structure',
    helpOrder: 40,
    metricKey: 'why-word-count-affects-ai-readiness',
    excerpt: 'Why there is no ideal number of words, and what to check on a short page.',
    content: `<h2>There is no ideal length</h2>
<p>Google says that <a href="https://developers.google.com/search/docs/fundamentals/seo-starter-guide">there is no magical word count target</a>, and that <a href="https://developers.google.com/search/docs/fundamentals/ai-optimization-guide">there is no ideal page length</a> for its AI features. We know of no other AI company that names a number.</p>

<h2>What GenReady does with the number</h2>
<p>We count the words of the main text. If a page has few words, the report shows a reminder. The reminder does not change your score. Our limit is our own choice.</p>

<h2>What to check on a short page</h2>
<ol>
<li><strong>Does it answer the question of the reader?</strong> If yes, a short page can be right. A contact page does not need 1,000 words.</li>
<li><strong>Is a part missing?</strong> Think of the next question that a reader has: the price, the size, an example, a limit. Add the answer.</li>
<li><strong>Is the text there, but only after JavaScript runs?</strong> Then a bot without JavaScript gets a short page. See <a href="/help/fixing-javascript-rendering-for-ai-visibility">fixing JavaScript rendering</a>.</li>
</ol>

<h2>Do not add words only for the number</h2>
<p>Filler and repeated sentences lower your score. A text that says something new in each paragraph is better than a long one.</p>

<div class="tip">
<h3>💡 Quick win</h3>
<p>Ask a person who does not know your product to read the page. Write down the first question they ask, and answer it on the page.</p>
</div>`,
  },
];
