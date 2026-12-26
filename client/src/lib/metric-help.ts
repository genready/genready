import { PASS_SCORE, FAIR_SCORE } from '@shared/scoreBands';

export interface MetricHelp {
  title: string;
  description: string;
  /**
   * The three canonical sections every help drawer renders, in this order.
   * Plain text or HTML - the panel renders both through the same prose styles.
   */
  whatItMeasures: string;
  whyItMattersForAI: string;
  howToImprove: string;
  /** Anything that follows the three sections: comparison tables, tip callouts. */
  extra?: string;
  /**
   * The drawer's "Read full article" target. Must be a help article defined in
   * scripts/seed-data/help-articles.ts - shared/helpContent.test.ts fails CI
   * otherwise. Leave it unset until the article exists: the drawer then links
   * to /help instead of a 404.
   */
  helpSlug?: string;
}

export const metricHelpContent: Record<string, MetricHelp> = {
  // === Category-level help ===
  Density: {
    title: 'Information Density',
    description: 'How much useful information your content packs per word',
    whatItMeasures:
      'Information Density measures the ratio of meaningful content (named entities, facts, numbers, specific claims) to total word count.',
    whyItMattersForAI:
      'AI systems prefer content that is packed with concrete, citable information rather than vague generalities. Pages with higher density are more likely to be quoted in AI-generated answers because they provide specific data points AI can reference.',
    howToImprove:
      'Replace filler phrases with concrete facts, add statistics, name specific people/companies/products, and include dates and numbers wherever relevant.',
  },
  Factuality: {
    title: 'Factuality',
    description: 'Evidence and citations that prove your claims are trustworthy',
    whatItMeasures:
      'Factuality measures how well your content backs up its claims with verifiable evidence.',
    whyItMattersForAI:
      'AI search engines strongly prefer content that cites sources, includes statistics, and links to authoritative references. Pages with outbound citations to credible sources signal to AI that your content is well-researched and trustworthy.',
    howToImprove:
      'Add links to your sources, include specific statistics with attribution, use blockquotes for expert quotes, and reference published studies or reports.',
  },
  Structure: {
    title: 'Content Structure',
    description: 'How well-organized your content is for AI to parse and navigate',
    whatItMeasures:
      'Structure measures how well your page is organized using HTML semantic elements - headings, lists, tables, and structured data markup.',
    whyItMattersForAI:
      "AI crawlers rely on proper heading hierarchy (H1→H2→H3) to understand your content's outline, and they extract tables and lists as structured data. Good structure makes your content easier for AI to parse, index, and cite specific sections.",
    howToImprove:
      'Ensure a clean heading hierarchy without skips, add structured data (JSON-LD), use tables for comparative data, and include lists for step-by-step content.',
  },
  Freshness: {
    title: 'Content Freshness',
    description:
      'How recently your content was published or updated, including temporal references',
    whatItMeasures:
      'Freshness measures how recently your content was published or last updated, with a minor bonus for temporal references (dates, years, "recently") in the text.',
    whyItMattersForAI:
      'AI systems increasingly prefer fresh content, especially for topics that change over time. Pages with clear publication dates and recent updates get prioritized in AI-generated answers.',
    howToImprove:
      'Add visible publication and modification dates using proper HTML time tags, reference current years and recent events, and regularly review and update older articles.',
    helpSlug: 'content-freshness-and-ai-readiness',
  },
  'Content Repetition': {
    title: 'Content Repetition',
    description:
      'How much your content repeats itself - sentence similarity and vocabulary diversity',
    whatItMeasures:
      'Content Repetition measures how much new wording your page brings as it goes. The score comes from the share of distinct words inside every rolling 100-word window (a moving-average type-token ratio), which is why a long article is not punished for its length the way a raw unique-word percentage would punish it. Typical pages land around 70%; below 55% the page is recycling vocabulary heavily. On top of that, sentences repeated near-verbatim anywhere on the page subtract from the score, up to 4 points. A low score means the page keeps returning to the same points in the same words instead of adding something new.',
    whyItMattersForAI:
      'AI search engines pull short passages out of a page and cite them, so repetition shrinks the part of your page that is usable. A page that states one idea five ways gives an engine one thing to cite where a denser page gives five, and the rest of your writing never reaches an answer. Heavy repetition also looks like low-effort or machine-generated filler, which AI search deprioritizes when better sources exist for the same query. There is no documented ranking penalty for repetition by itself, but a repetitive page competes badly against one that says more per paragraph.',
    howToImprove:
      'Cut restated paragraphs rather than rewording them. If a section makes a point an earlier section already made, delete it, or turn it into something you have not said yet. Replace a repeated claim with a specific fact or number: writing "speed matters for conversions" three times scores worse than one sentence with the figure attached. Compare your intro with your conclusion, since summaries that restate the opening paragraph are a common source of flagged pairs. Watch your section templates too. If every product or feature block follows the same sentence pattern, the embeddings see near-identical sentences even when the subjects differ. Swapping in synonyms will not move the score, because the check compares meaning rather than wording, and a rephrased duplicate still registers as a duplicate.',
    helpSlug: 'lexical-diversity-ttr',
  },
  Originality: {
    title: 'Originality',
    description: 'How much fresh, specific wording your content brings',
    whatItMeasures:
      'Originality measures two things: whether your content repeats itself (Content Repetition) and how many patterns common in AI-generated writing it contains (AI Text).',
    whyItMattersForAI:
      'AI search engines quote passages that add something specific. Repeated wording and stock phrases say little per word, so they give an engine fewer reasons to cite the page. The AI Text part reads writing patterns. It cannot tell who or what wrote the text.',
    howToImprove:
      'Say each point once, add specific facts and your own experience, vary your sentence structure, and replace stock phrases with plain, specific words.',
  },

  // === Sub-metric help ===
  'AI Text': {
    title: 'AI-Style Text',
    description: 'How many patterns common in AI-generated writing your text contains',
    whatItMeasures:
      'This metric analyzes your text for patterns commonly found in AI-generated content: overuse of em dashes, AI-typical phrases like "delve into" or "stands as a testament," vocabulary overused by AI models like "comprehensive," "leverage," and "streamline," uniform paragraph and sentence structure, and statistical patterns in word distribution.',
    whyItMattersForAI:
      'AI search engines quote pages that say something clear and specific. Stock phrases and uniform sentences say little per word, so they give an engine fewer reasons to cite the page. The check looks for writing patterns. It cannot tell who or what wrote the text.',
    howToImprove:
      'Rewrite with your own voice, add personal experiences and anecdotes, vary your sentence structure naturally, and replace AI-typical phrases with your own wording.',
  },
  'Facts & Details': {
    title: 'Facts & Details',
    description: 'Ratio of named entities and per-sentence information density',
    whatItMeasures:
      'This metric counts how many named entities (people, places, brands, organizations, numbers, dates) appear relative to your total word count. A higher ratio means your content is rich in specific, citable information rather than vague statements.',
    whyItMattersForAI:
      'AI systems extract entities to build knowledge graphs and prefer content dense with identifiable facts.',
    howToImprove:
      'Mention specific people, companies, locations, statistics, and dates throughout your content instead of using generic terms like "experts say" or "studies show."',
    helpSlug: 'entity-to-token-ratio',
  },
  'Thin Content': {
    title: 'Thin Content',
    description: 'Whether the page carries enough extractable text to be worth citing',
    whatItMeasures:
      'This counts the words an AI system can actually extract from the page, then compares that against what pages of this type usually need. The bar moves with the page: an article is held to 500 words, documentation and general pages to 300, a product page to 200, a homepage to 150. A homepage is not thin for being short, and an article is not substantial for being long enough to be a homepage.',
    whyItMattersForAI:
      'AI search answers by quoting passages, so a page needs enough text for a quotable passage to exist in it. Below a few hundred words there is usually not enough context to answer a question from your page rather than from a competitor covering the same ground at length. Thin pages also lose on comparison: when an engine picks between two sources it takes the one that answers the whole question, not the one that starts to.',
    howToImprove:
      'Add material that answers what a reader actually arrives wanting to know, a section per question, rather than padding the existing paragraphs. Specifics carry more weight than volume here - numbers, dates, named examples and real cases give an engine something to cite, where more adjectives give it nothing new. If the page looks thin but reads long to you, check the Crawlability section first: text rendered by JavaScript can be entirely absent from what a crawler receives, and no amount of writing fixes that.',
    helpSlug: 'why-word-count-affects-ai-readiness',
  },
  'Filler Words': {
    title: 'Filler Words',
    description: 'Percentage of filler words (stopwords, adjectives, adverbs) - lower is better',
    whatItMeasures:
      'This metric measures the percentage of your content made up of filler words - excessive stopwords, vague adjectives, and unnecessary adverbs that dilute your key messages.',
    whyItMattersForAI:
      'A lower percentage means leaner, more focused content that AI can extract meaningful information from more efficiently. High bloat makes it harder for AI to identify your key claims.',
    howToImprove:
      'Cut unnecessary qualifiers ("very," "really," "extremely"), replace vague descriptions with specific data, and trim sentences to their essential meaning.',
    helpSlug: 'fluff-bloat-penalty',
  },
  'Links to Sources': {
    title: 'Links to Sources',
    description: 'External links in your content body that cite sources',
    whatItMeasures:
      'This metric counts the number of external links within your main content body that cite sources, research, or authoritative references.',
    whyItMattersForAI:
      'Outbound citations signal to AI that your content is well-researched and connected to the broader knowledge ecosystem. Pages that cite their sources are seen as more trustworthy and authoritative.',
    howToImprove:
      'Link to the original sources of any statistics you mention, reference studies and reports, and link to authoritative sources when making claims about industry trends or best practices.',
    helpSlug: 'outbound-citation-density',
  },
  'Topic Focus': {
    title: 'Topic Focus',
    description: 'How well your body content matches what the title promises',
    whatItMeasures:
      'Semantic Cohesion measures the alignment between your page title/headings and the actual body content. If your title promises "10 Tips for Better SEO" but the content wanders into unrelated topics, cohesion drops.',
    whyItMattersForAI:
      'AI uses this to assess whether your page truly delivers on what it claims to cover. High cohesion means AI can confidently cite your page for the topic it addresses.',
    howToImprove:
      'Ensure every section relates back to your main topic, remove tangential content, and make sure your title accurately reflects what the article covers.',
    helpSlug: 'semantic-cohesion',
  },

  'Heading Structure': {
    title: 'Heading Structure',
    description: 'Proper H1→H2→H3 hierarchy without skips or duplicates',
    whatItMeasures:
      'This metric checks whether your HTML heading structure follows a clean hierarchy - a single H1, followed by H2 sections, with H3 subsections nested properly.',
    whyItMattersForAI:
      "AI crawlers use heading hierarchy to understand your content's outline and determine what each section covers. Skipping levels (H1→H3) or having duplicate headings confuses AI parsers.",
    howToImprove:
      'Ensure exactly one H1 tag (your page title), use H2 for main sections, H3 for subsections, and never skip heading levels.',
    helpSlug: 'dom-heading-cleanliness',
  },
  'Tables and Lists': {
    title: 'Tables and Lists',
    description: 'Percentage of content inside tables, lists, and structured elements',
    whatItMeasures:
      'This metric measures what percentage of your content is organized inside HTML tables, ordered/unordered lists, and definition lists.',
    whyItMattersForAI:
      "AI systems love structured content because it's easy to parse and extract into direct answers. Content in tables and lists is more likely to be featured in AI-generated responses.",
    howToImprove:
      'Convert comparative information into tables, use ordered lists for step-by-step processes, use unordered lists for feature lists or key points, and add summary tables for data-heavy sections.',
    helpSlug: 'table-list-density',
  },
  'Schema Markup': {
    title: 'Schema Markup',
    description: 'Whether valid structured data markup exists on the page',
    whatItMeasures:
      'This metric checks whether your page includes JSON-LD structured data - machine-readable markup that explicitly tells AI what your content is about, who wrote it, when it was published, and what type of content it is (Article, Product, FAQ, etc.).',
    whyItMattersForAI:
      'Structured data gives AI systems high-confidence metadata they can use without guessing.',
    howToImprove:
      "Add an Article or WebPage schema with author, datePublished, dateModified, and headline properties. Use Google's Rich Results Test or the Schema Markup Validator to validate your markup.",
    helpSlug: 'json-ld-schema',
  },

  'Author Info': {
    title: 'Author Info',
    description: 'Whether a named author is attached to your page, in the text and in your markup',
    whatItMeasures:
      'This check looks for author information on the page: a byline naming who wrote it, and author details in your structured data. It flags pages where it finds neither. It runs as a contributing factor rather than a standalone failure, so it appears when your overall content score is already low, next to the other things pulling that score down.',
    whyItMattersForAI:
      'Who made a claim is part of how AI systems judge the claim. A page with no author has no provenance: nothing connects the writing to a person, or to any reason for trusting that person on the subject. Given two pages saying much the same thing, the one with a named author who plausibly knows the topic is the easier one to quote. This is the thinking behind E-E-A-T, though nobody outside the search engines can tell you how it is weighted in practice. Treat authorship as removing a reason to doubt you rather than as a ranking lever.',
    howToImprove:
      'Put a real person\'s name on the page. "Admin" or your company name gives a reader nothing to check. Add a short bio saying why this person knows the subject: what they do, and how long they have done it. Then add the same person to your Article schema through the author property, with a sameAs link to their profile elsewhere if you have one. The visible byline and the structured-data author are two different things, and having one without the other is common. A byline in the design with nothing in the markup leaves machines guessing. An author in your JSON-LD with no visible byline means readers never see it. Pages written by several people can list several authors in the schema. Pages with no individual author, like a pricing page or a policy, are fine left as they are.',
    helpSlug: 'why-authorship-matters-for-ai-visibility',
  },

  'Fast vs Deep Crawlers': {
    title: 'Fast Crawlers vs Deep Crawlers',
    description: 'Understand why some AI bots see your full page and others see almost nothing',
    whatItMeasures: `<p>Not all AI bots visit your website the same way. This difference can mean your content is invisible to certain AI search engines.</p>

<p>If your website uses JavaScript to load content (common with React, Angular, Vue, or single-page apps), <strong>Fast Crawlers may see a nearly empty page</strong> - even though human visitors see everything just fine.</p>

<p>Deep Crawlers open your page like a real browser and wait for everything to load, so they usually see your full content.</p>`,
    whyItMattersForAI: `<ul>
<li>If Fast Crawlers see <strong>much less content</strong> than Deep Crawlers, ChatGPT, Claude, and Perplexity are missing most of your page</li>
<li>AI search engines can't cite content they can't see</li>
<li>The bigger the gap between the two word counts, the more urgent it is to fix</li>
</ul>`,
    howToImprove: `<ul>
<li><strong>Server-side rendering (SSR)</strong> - render your pages on the server so the HTML already contains all content</li>
<li><strong>Static site generation (SSG)</strong> - pre-build pages as complete HTML files</li>
<li><strong>Hybrid approach</strong> - use SSR for important content and client-side rendering for interactive elements only</li>
</ul>`,
    extra: `<table>
<thead><tr><th></th><th>Fast Crawlers</th><th>Deep Crawlers</th></tr></thead>
<tbody>
<tr><td><strong>Who</strong></td><td>GPTBot (ChatGPT), ClaudeBot, PerplexityBot</td><td>Googlebot</td></tr>
<tr><td><strong>How they work</strong></td><td>Download raw HTML only</td><td>Open a full browser, run JavaScript</td></tr>
<tr><td><strong>JavaScript content</strong></td><td>❌ Not visible</td><td>✅ Visible</td></tr>
<tr><td><strong>Speed</strong></td><td>Very fast</td><td>Slower, but sees everything</td></tr>
</tbody>
</table>

<div class="tip">
<h3>💡 Tip</h3>
<p>Compare the word counts shown for Fast Crawlers and Deep Crawlers. If the Fast Crawler count is much lower, your most important content is likely invisible to most AI search engines.</p>
</div>`,
    helpSlug: 'how-ai-crawlers-read-your-website',
  },

  'Content Visibility': {
    title: 'Content Visibility: AI-Visible vs Filtered Words',
    description: 'Understand how much of your page content AI search engines actually index',
    whatItMeasures: `<p>When AI search engines like ChatGPT, Perplexity, or Google AI crawl your page, they don't index everything they see. They use content extraction algorithms to separate your main content from the surrounding "page chrome" - navigation menus, headers, footers, sidebars, cookie banners, and other boilerplate elements.</p>`,
    whyItMattersForAI: `<ul>
<li><strong>Low AI-visible ratio</strong> means most of your page is boilerplate - AI has very little content to work with and cite</li>
<li><strong>High AI-visible ratio</strong> means your page is content-rich - AI has plenty of material to index and reference</li>
<li>A typical blog post has 60-80% AI-visible content. Landing pages and homepages are often 20-40%</li>
</ul>`,
    howToImprove: `<ul>
<li>Add more substantive content to your main body area</li>
<li>Keep navigation and footer lean - don't stuff them with keywords</li>
<li>Use proper HTML semantic elements (<code>&lt;main&gt;</code>, <code>&lt;article&gt;</code>, <code>&lt;nav&gt;</code>, <code>&lt;footer&gt;</code>) so extractors can clearly identify your main content</li>
<li>Avoid repeating the same links or text across multiple page sections</li>
</ul>`,
    extra: `<h3>What the three numbers mean</h3>

<table>
<thead><tr><th>Metric</th><th>What it measures</th><th>Example</th></tr></thead>
<tbody>
<tr><td><strong>Total words on page</strong></td><td>Every word visible on your page - main content, nav, footer, sidebar, everything</td><td>1,444 words</td></tr>
<tr><td><strong>AI-visible</strong></td><td>The main body content that AI search engines extract and index - this is what they actually read and may cite</td><td>628 words</td></tr>
<tr><td><strong>Filtered out</strong></td><td>Navigation, footer, sidebar, and other boilerplate text that gets stripped away during extraction</td><td>816 words</td></tr>
</tbody>
</table>

<div class="tip">
<h3>💡 Tip</h3>
<p>The AI-visible word count is a close approximation of what tools like Readability, Trafilatura, and other content extractors pull from your page - the same libraries used by AI search engines to process web content.</p>
</div>`,
    helpSlug: 'why-some-content-is-invisible-to-ai',
  },

  'JavaScript Rendering Gap': {
    title: 'JavaScript Rendering Gap',
    description: 'How much of your content only appears after JavaScript runs',
    whatItMeasures: `<p>This metric compares the raw HTML your server returns with the page a browser shows once JavaScript has finished running. Anything that exists only in the second version is content most AI crawlers never receive.</p>

<p>The report shows the result as the percentage of your content invisible to AI crawlers. A reading of 62% means roughly six words in ten appear only after JavaScript executes. Where GenReady can identify the framework behind the page, it names it, so the issue text may mention React, Next.js, Vue or similar.</p>

<p>This is a separate question from Content Visibility, which measures how much of an already-loaded page survives boilerplate filtering. This check asks something earlier: is your content in the file the server sent at all?</p>`,
    whyItMattersForAI: `<p>Most AI crawlers read the raw HTML and stop there. GPTBot (ChatGPT), ClaudeBot and PerplexityBot do not run a browser engine, so your JavaScript never executes for them. Googlebot, which feeds Google AI and Gemini, and Bingbot, which feeds Copilot, do render pages with a headless browser.</p>

<p>Bots that skip JavaScript account for roughly 80% of AI crawl traffic, so a rendering gap costs you most of it. Those crawlers are not ranking your page down. They just never receive that portion of it.</p>

<p>Sites built on React, Vue or Angular without server-side rendering are the common case. The page looks fine to readers and to Googlebot, which can keep the gap hidden for a long time.</p>`,
    howToImprove: `<ul>
<li><strong>Server-side rendering</strong> - render pages on the server so the HTML arrives complete. Next.js, Nuxt and SvelteKit support this without rewriting your components.</li>
<li><strong>Static site generation</strong> - pre-build pages as finished HTML files. Suits content that changes rarely, like articles and documentation.</li>
<li><strong>Pre-rendering service</strong> - serve a cached static snapshot to crawlers while browsers keep the client-rendered app. More setup, but it leaves your build alone.</li>
</ul>

<p>Start with the pages carrying content you want cited. A logged-in dashboard has nothing to cite, so leaving it client-rendered costs you nothing.</p>`,
    extra: `<table>
<thead><tr><th>Crawler</th><th>Feeds</th><th>Runs JavaScript</th></tr></thead>
<tbody>
<tr><td><strong>GPTBot</strong></td><td>ChatGPT</td><td>No</td></tr>
<tr><td><strong>ClaudeBot</strong></td><td>Claude</td><td>No</td></tr>
<tr><td><strong>PerplexityBot</strong></td><td>Perplexity</td><td>No</td></tr>
<tr><td><strong>Googlebot</strong></td><td>Google AI, Gemini</td><td>Yes</td></tr>
<tr><td><strong>Bingbot</strong></td><td>Copilot</td><td>Yes</td></tr>
</tbody>
</table>

<div class="tip">
<h3>💡 Tip</h3>
<p>Check it yourself in about a minute. Turn off JavaScript in your browser settings and reload the page. Whatever disappears is what GPTBot, ClaudeBot and PerplexityBot get. Viewing source works too: search the raw HTML for a sentence from the middle of your article, and if it is not there, it was rendered client-side.</p>
</div>`,
    helpSlug: 'ai-content-visibility',
  },

  'Image Descriptions': {
    title: 'Image Descriptions',
    description: 'Whether your images carry alt text that describes what they show',
    whatItMeasures: `<p>This check reads the alt text on the images on your page and flags the ones with no description of what the image shows.</p>`,
    whyItMattersForAI: `<p>Alt text is usually the only description of an image a crawler ever receives. AI systems build their model of a page from its text, and an undescribed image adds nothing to that model. Whatever the picture explains is simply absent.</p>

<p>This costs you most where the image is doing real work: a chart with the numbers in it, or a screenshot showing where a setting lives. If the surrounding text does not repeat that information, the crawler leaves without it. Screen readers hit the same wall for the same reason, so accessibility and AI readability take one fix here rather than two.</p>`,
    howToImprove: `<ul>
<li>Describe what the image conveys in this context, not what the file contains. The same photo can warrant different alt text on two different pages.</li>
<li>Drop "image of" and "photo of" openings. The tag already says it is an image.</li>
<li>Give decorative images an empty alt attribute (<code>alt=""</code>) rather than invented text. A divider or a background texture has nothing to describe, and empty alt tells assistive tech to skip it.</li>
<li>Write down the data in charts and diagrams. Put the numbers in the alt text, or in a caption or paragraph beside the image. The crawler cannot see your chart.</li>
<li>One clear sentence is usually enough. If a description runs to a paragraph, that information probably belongs in the body text where every reader gets it.</li>
</ul>`,
    extra: `<div class="tip">
<h3>💡 Tip</h3>
<p>Read your alt text on its own, without looking at the image. If it does not tell you what you would be missing, rewrite it.</p>
</div>`,
  },

  // === Agent Readiness (bonus-only category) ===
  'Agent Readiness': {
    title: 'Agent Readiness',
    description: 'Whether AI agents can act on your site - not just read it',
    whatItMeasures: `<p>GenReady probes your site for eight emerging standards that let AI agents discover, query, and transact with it directly, instead of just reading your pages. Each probe checks the standard's actual well-known file or behavior - correct content type and required fields, not just a 200 response - so a standard only counts as detected when it's genuinely implemented.</p>`,
    whyItMattersForAI: `<p>Search engines read your content. Agents act on it: booking, buying, querying, paying. The standards below are how agents find out what your site can do and how to talk to it.</p>

<p>Almost no sites implement any of these yet, so this category is bonus-only: each detected standard adds +1 to your total score, up to +4. Missing them never costs you anything, and the check runs free on every scan.</p>`,
    howToImprove: `<ol>
<li><strong>Pick the standard that fits your site</strong> - an MCP or A2A card if you already have an API or agent, and Markdown for agents if you do not</li>
<li><strong>Start with the cheapest win</strong> - Markdown for agents and Agent Skills indices can take a few hours of work, not a new service</li>
<li><strong>Publish one well-known file at a time</strong> - each standard lives at its own path, so you can ship them independently</li>
<li><strong>Re-scan after each addition</strong> - GenReady rechecks agent readiness on every scan, cached or fresh</li>
</ol>`,
    extra: `<table>
<thead><tr><th>Standard</th><th>What it enables</th></tr></thead>
<tbody>
<tr><td><strong>MCP Server Card</strong></td><td>AI clients auto-connect to your MCP server</td></tr>
<tr><td><strong>A2A Agent Card</strong></td><td>Other agents discover and work with yours</td></tr>
<tr><td><strong>webMCP</strong></td><td>Browser agents call defined page functions instead of guessing at buttons</td></tr>
<tr><td><strong>NLWeb</strong></td><td>Agents ask your site questions in plain language</td></tr>
<tr><td><strong>Markdown for agents</strong></td><td>Agents read the content, not HTML that costs tokens</td></tr>
<tr><td><strong>Agent Skills</strong></td><td>Agents load ready-made instructions for using your product</td></tr>
<tr><td><strong>UCP Commerce</strong></td><td>Shopping agents find your products and complete purchases</td></tr>
<tr><td><strong>x402 Payments</strong></td><td>Agents pay for your content or API without a human account</td></tr>
</tbody>
</table>

<div class="tip">
<h3>💡 Quick win</h3>
<p>Add Markdown for agents first. Send a markdown version of your pages when the Accept header contains <code>text/markdown</code>. It is the smallest change of the eight standards, and it adds one point.</p>
</div>`,
    helpSlug: 'what-is-agent-readiness',
  },
  'MCP Server Card': {
    title: 'MCP Server Card',
    description: 'A discovery file that lets AI clients auto-connect to your MCP server',
    whatItMeasures: `<p>GenReady fetches <code>/.well-known/mcp/server-card.json</code>, falling back to <code>/.well-known/mcp.json</code> and then <code>/.well-known/mcp</code>. It only counts as detected if the response is valid JSON with the fields an MCP client needs - name and transport/endpoint - not just a 200 status.</p>`,
    whyItMattersForAI: `<p>MCP (Model Context Protocol) is how AI clients like Claude connect to external tools and data. If your product runs an MCP server, the server card is the auto-discovery file that lets clients find and connect to it without a human copying a config into a settings file. No card means every user has to be walked through manual setup. Detected cards add +1 to your total score.</p>`,
    howToImprove: `<ol>
<li><strong>Publish the card</strong> - a JSON file at <code>/.well-known/mcp/server-card.json</code> with your server's name, endpoint, and transport type</li>
<li><strong>Add auth details</strong> - describe how clients authenticate, if your server requires it</li>
<li><strong>Link OAuth discovery</strong> - if you support RFC 8414 OAuth discovery, GenReady records it as an enrichment detail on your card</li>
<li><strong>Keep the fallback paths in sync</strong> - if you already serve <code>/.well-known/mcp.json</code>, mirror it at the primary path so newer clients find it first</li>
</ol>`,
    extra: `<div class="tip">
<h3>💡 Quick win</h3>
<p>If you already have an MCP server running, publishing the card is a five-minute JSON file - no new infrastructure.</p>
</div>`,
    helpSlug: 'mcp-server-cards-explained',
  },
  'A2A Agent Card': {
    title: 'A2A Agent Card',
    description: 'A machine-readable card describing your agent to other agents',
    whatItMeasures: `<p>GenReady fetches <code>/.well-known/agent-card.json</code>, the current A2A (Agent2Agent) spec path, falling back to the legacy <code>/.well-known/agent.json</code>. It only counts as detected when the response is valid JSON with the fields an agent needs to act on - name, url, and capabilities/skills.</p>`,
    whyItMattersForAI: `<p>A2A lets autonomous agents find and work with each other without a human wiring the integration by hand. Your agent card declares your agent's name, endpoint, skills, and how to authenticate, so other agents can decide whether and how to collaborate with yours. Detected cards add +1 to your total score.</p>`,
    howToImprove: `<ol>
<li><strong>Expose an agent card</strong> - publish <code>/.well-known/agent-card.json</code> with name, url, and a skills or capabilities list</li>
<li><strong>Move off the legacy path</strong> - if you're still serving <code>/.well-known/agent.json</code>, add the current path alongside it</li>
<li><strong>Document your skills accurately</strong> - agents use this list to decide whether your agent can help before they ever call it</li>
<li><strong>Flag extension support</strong> - if your card supports A2UI or other capability extensions, list them so agents relying on those extensions can find you</li>
</ol>`,
    extra: `<div class="tip">
<h3>💡 Quick win</h3>
<p>If you don't run an agent yet, this one doesn't apply - build the agent first, then add the card as its last step.</p>
</div>`,
    helpSlug: 'a2a-agent-cards-explained',
  },
  webMCP: {
    title: 'webMCP',
    description: 'In-page tool declarations that browser-based AI agents can call',
    whatItMeasures: `<p>GenReady scans your page's actual HTML for webMCP tool declarations - <code>&lt;script&gt;</code> registrations or <code>navigator.modelContext</code> calls in your code. It only matches real implementations, never articles or text that simply mention "webMCP," so this can't be gamed by writing about the standard.</p>`,
    whyItMattersForAI: `<p>Browser-based AI agents normally interact with your site the way a person would: clicking buttons, filling forms, guessing at what things do. webMCP gives them defined functions to call instead, so an agent can complete a task on your site without misclicking through a checkout flow. Detected integrations add +1 to your total score.</p>`,
    howToImprove: `<ol>
<li><strong>Identify your key user actions</strong> - search, add to cart, submit a form: the things you'd want an agent to do reliably</li>
<li><strong>Register them as tools</strong> - declare each action via <code>navigator.modelContext</code> or the equivalent script-based registration</li>
<li><strong>Keep tool definitions in sync with your UI</strong> - a tool that no longer matches the page will fail silently for agents relying on it</li>
<li><strong>Test with a browser-driving agent</strong> - confirm it can complete the task end-to-end before shipping</li>
</ol>`,
    extra: `<div class="tip">
<h3>💡 Quick win</h3>
<p>Start with your single most-used action - search or add-to-cart - rather than trying to cover the whole site at once.</p>
</div>`,
    helpSlug: 'what-is-webmcp',
  },
  NLWeb: {
    title: 'NLWeb',
    description: 'A natural-language /ask endpoint backed by your schema.org data',
    whatItMeasures: `<p>GenReady sends a minimal POST request - <code>{"query": "..."}</code> - to your site's <code>/ask</code> endpoint. It only counts as detected if the response is JSON shaped like schema.org data (with <code>@type</code> entries), so a generic 404 page or catch-all route that happens to return 200 doesn't pass.</p>`,
    whyItMattersForAI: `<p>NLWeb turns your site into something agents can ask questions of directly, instead of scraping your pages and guessing at the answer. Every NLWeb instance also runs as an MCP server at <code>/mcp</code>, so setting it up plugs you into both the conversational and tool-calling sides of the agent ecosystem at once. Detected endpoints add +1 to your total score.</p>`,
    howToImprove: `<ol>
<li><strong>Add an <code>/ask</code> endpoint</strong> - accept a POST with a natural-language query</li>
<li><strong>Back it with your schema.org data</strong> - return structured results drawn from the markup you likely already have on your pages</li>
<li><strong>Use an existing NLWeb implementation</strong> - the open-source project handles the MCP and response-shape details for you</li>
<li><strong>Test with a trivial query</strong> - confirm the response is valid JSON with real <code>@type</code> entries, not just a 200 status</li>
</ol>`,
    extra: `<div class="tip">
<h3>💡 Quick win</h3>
<p>If your pages already carry good schema.org markup, NLWeb mostly wraps data you've already published - the setup cost is lower than it looks.</p>
</div>`,
    helpSlug: 'what-is-nlweb',
  },
  'AI Usage Preferences': {
    title: 'AI Usage Preferences',
    description: 'Content-Signal lines in robots.txt that say how AI systems can use your content',
    whatItMeasures: `<p>GenReady reads your robots.txt and looks for <code>Content-Signal</code> lines (and the IETF <code>Content-Usage</code> rule). Each line says yes or no to three uses: <code>search</code>, <code>ai-input</code> (AI answers that read your page) and <code>ai-train</code> (model training). We also check that each line sits in the right User-agent group.</p>`,
    whyItMattersForAI: `<p>AI companies that respect these signals read them before they use a page. Without a signal, they guess. This check is informational and does not change your score.</p>`,
    howToImprove: `<ol>
<li>Add <code>Content-Signal: search=yes, ai-input=yes, ai-train=no</code> under <code>User-agent: *</code></li>
<li>Add the same line to each AI crawler that has its own group, because that crawler does not read the <code>*</code> group</li>
<li>Put the line after the group's Allow or Disallow rules, never between two User-agent lines</li>
<li>On Cloudflare, set the signals in the managed robots.txt setting</li>
</ol>`,
    helpSlug: 'ai-usage-preferences-content-signals',
  },
  'Markdown for agents': {
    title: 'Markdown for agents',
    description: 'Your server sends a markdown version of a page when an AI agent asks for it',
    whatItMeasures: `<p>GenReady asks your page for markdown. The request has the Accept header that AI agents send: <code>text/markdown, text/html;q=0.9, */*;q=0.8</code>. The check passes when your server sends a 2xx status, the Content-Type header <code>text/markdown</code> and a body that is markdown, not HTML.</p>
<p>If your server sends HTML, GenReady looks for a .md link on the page. A .md link is <code>rel="alternate" type="text/markdown"</code>. A working .md link also passes. A markdown response without <code>Vary: Accept</code> passes with a warning.</p>`,
    whyItMattersForAI: `<p>An AI agent pays for each token that it reads. Most of an HTML page is navigation, scripts and layout. On the pages that we tested in October 2026, the markdown version was 84% to 99% smaller than the HTML. A detected markdown version adds +1 to your total score.</p>`,
    howToImprove: `<ol>
<li><strong>Find your platform in the setup guide.</strong> Some platforms need one setting only.</li>
<li><strong>Send the markdown version when the Accept header contains text/markdown.</strong> Browsers do not send this header, so they keep getting HTML.</li>
<li><strong>Set the Content-Type header to text/markdown.</strong> Markdown text with the Content-Type header text/plain or text/html does not pass.</li>
<li><strong>Add Vary: Accept to both responses.</strong> Without it, a CDN can send the wrong version.</li>
</ol>`,
    extra: `<div class="tip">
<h3>💡 Test it</h3>
<p>Run <code>curl -s -D - -o /dev/null -H "Accept: text/markdown" https://yoursite.com/</code>. Look for <code>content-type: text/markdown</code> and <code>vary: Accept</code> in the output.</p>
</div>`,
    helpSlug: 'markdown-content-negotiation',
  },
  'Agent Skills': {
    title: 'Agent Skills',
    description: 'Packaged instructions AI agents can load to work with your product',
    whatItMeasures: `<p>GenReady fetches <code>/.well-known/skills/index.json</code> and checks for a valid JSON <code>skills</code> array with name and description entries for each skill. A missing file or an index that doesn't match this shape counts as not detected.</p>`,
    whyItMattersForAI: `<p>Agent Skills package step-by-step instructions - SKILL.md files - that teach an agent how to do a specific task with your site or product. Publishing an index lets agents discover and load the right skill on demand instead of improvising from your documentation. The format started at Anthropic and has since been adopted as an open standard by dozens of agent products. Detected indices add +1 to your total score.</p>`,
    howToImprove: `<ol>
<li><strong>Write a SKILL.md per task</strong> - one file per distinct thing an agent needs to do with your product</li>
<li><strong>Publish the index</strong> - list each skill's name and description in <code>/.well-known/skills/index.json</code></li>
<li><strong>Keep skills scoped and specific</strong> - narrow, single-purpose skills load and execute more reliably than one giant catch-all file</li>
<li><strong>Update the index when skills change</strong> - agents rely on this list being current, not cached from months ago</li>
</ol>`,
    extra: `<div class="tip">
<h3>💡 Quick win</h3>
<p>Turn your best "how to integrate with us" doc page into a single SKILL.md and index it - that's often the entire first version.</p>
</div>`,
    helpSlug: 'agent-skills-for-websites',
  },
  'UCP Commerce': {
    title: 'UCP (Universal Commerce Protocol)',
    description: 'A manifest that lets AI shopping agents transact with your store',
    whatItMeasures: `<p>GenReady fetches <code>/.well-known/ucp</code> and checks for a valid JSON manifest - a dated <code>version</code> field plus <code>services</code>, <code>capabilities</code>, or <code>payment</code> objects. A 200 response without this manifest shape counts as not detected.</p>`,
    whyItMattersForAI: `<p>UCP (Universal Commerce Protocol) is Google's open standard for agentic commerce. The manifest declares what your store sells, which capabilities you support, and how agents pay, so AI shopping assistants in Google AI Mode, ChatGPT, and Perplexity can find your products and complete a purchase without a human in the loop. Without it, agents skip your store entirely and buy from a competitor who has one. Detected manifests add +1 to your total score.</p>`,
    howToImprove: `<ol>
<li><strong>Publish the manifest</strong> - a JSON file at <code>/.well-known/ucp</code> with a dated version and your services/capabilities</li>
<li><strong>List what you actually sell</strong> - use reverse-domain notation for services so agents can match them to a shopping query</li>
<li><strong>Declare your payment options</strong> - specify how agents can complete a purchase against your store</li>
<li><strong>Keep it current with your catalog</strong> - a stale manifest surfaces products you no longer carry</li>
</ol>`,
    extra: `<div class="tip">
<h3>💡 Quick win</h3>
<p>If you run a commerce platform, check whether it already ships a UCP manifest generator before building one from scratch.</p>
</div>`,
    helpSlug: 'ucp-universal-commerce-protocol',
  },
  'x402 Payments': {
    title: 'x402 Payments',
    description: 'HTTP micropayments that let agents pay for your content or API',
    whatItMeasures: `<p>GenReady fetches <code>/.well-known/x402.json</code> and checks for a valid JSON manifest advertising paid resources and payment schemes. It also opportunistically records a detail flag if any probe on your site returns an HTTP 402 response with x402 payment headers, though the manifest is the primary signal.</p>`,
    whyItMattersForAI: `<p>x402 revives the old HTTP 402 "Payment Required" status code for machine-to-machine payments: an agent hits your paid resource, gets payment instructions back, pays programmatically, and receives the content - no account, no API key, no human signing up first. Directories like Coinbase's Agent.market index sites that support it. If you sell data, API access, or gated content, x402 opens it up to paying agents who'd otherwise bounce off a login wall. Detected manifests add +1 to your total score.</p>`,
    howToImprove: `<ol>
<li><strong>Publish the manifest</strong> - a JSON file at <code>/.well-known/x402.json</code> listing what you offer and at what price</li>
<li><strong>Return proper 402 responses</strong> - paid endpoints should respond with HTTP 402 and x402 payment instructions, not a generic paywall page</li>
<li><strong>List in a directory</strong> - submitting to Agent.market or similar makes your priced resources discoverable to shopping and paying agents</li>
<li><strong>Start with one resource</strong> - pick a single API endpoint or content set to price before rolling it out further</li>
</ol>`,
    extra: `<div class="tip">
<h3>💡 Quick win</h3>
<p>If you already gate content behind an API key, x402 is often a thin payment layer in front of the same endpoint, not a rebuild.</p>
</div>`,
    helpSlug: 'x402-micropayments-for-agents',
  },
  // === Domain (site-wide) report ===
  'Site Health Score': {
    title: 'Site Health Score',
    description: 'Your whole site scored 0-100 on how well AI systems can reach and read it.',
    whatItMeasures: `<p>The large ring is the score for your whole site. The two smaller rings show its halves: Content and Crawlability.</p><p>Every page we scan is scored 50% on content quality and 50% on crawlability, plus up to 4 bonus points when we find agent standards on the page. The Agents badge shows how many of those standards we detected out of the number we check.</p>`,
    whyItMattersForAI: `<p>AI assistants can only quote pages they are able to fetch and read. Access problems therefore count for more here than writing quality does.</p><p>Crawlability works with caps. One blocking problem holds a page at 10 out of 100 even when the writing on it is excellent. Your homepage carries the heaviest weight, so a block there pulls the site score down a long way.</p>`,
    howToImprove: `<p>Check first whether any page hit a cap. Open a page from the worst-scoring list and read its Crawlability section: lifting one block moves the number further than any amount of editing.</p><p>Usually the cause is a firewall rule against AI bots, a robots.txt disallow, or content that only appears once JavaScript has run. Once nothing is capped, work on the content of your heaviest pages, starting with the homepage.</p>`,
    extra: `<p><strong>What caps a page score</strong></p><table><thead><tr><th>Problem found</th><th>Score capped at</th></tr></thead><tbody><tr><td>Firewall blocks AI bots, or robots.txt blocks every AI search bot we check (or all crawlers)</td><td>10</td></tr><tr><td>90% or more of the content is invisible without JavaScript</td><td>15</td></tr><tr><td>noai or noindex tag, a paywall, or no HTTPS</td><td>30</td></tr><tr><td>50-89% of the content is invisible without JavaScript</td><td>35</td></tr><tr><td>robots.txt blocks some, but not all, of the AI search bots we check</td><td>50</td></tr><tr><td>30-49% of the content is invisible without JavaScript</td><td>55</td></tr></tbody></table><p><strong>How pages are weighted</strong></p><p>The site score is a weighted average, not a plain one. We sample pages per section instead of scanning every URL, then scale each result up to the real size of that section.</p><table><thead><tr><th>Page type</th><th>Weight</th></tr></thead><tbody><tr><td>Homepage</td><td>3.0</td></tr><tr><td>Landing page</td><td>2.0</td></tr><tr><td>Product page</td><td>1.5</td></tr><tr><td>Blog post</td><td>1.5</td></tr><tr><td>Documentation</td><td>1.2</td></tr><tr><td>Informational</td><td>1.0</td></tr><tr><td>Utility</td><td>0.5</td></tr></tbody></table><p>A homepage moves the site score about three times as much as an ordinary informational page.</p><p><strong>Reading the number:</strong> ${PASS_SCORE} and above shows green with the label Pass, ${FAIR_SCORE} to ${PASS_SCORE - 1} shows amber with the label Fair, and below ${FAIR_SCORE} shows red with the label Fail. Pages and the whole site use the same scale.</p>`,
  },
};
