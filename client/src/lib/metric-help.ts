import { PASS_SCORE, FAIR_SCORE } from '@shared/scoreBands';
import { sourceLink } from '@shared/content/sources';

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
    whyItMattersForAI: `An AI answer needs something concrete to quote. In ${sourceLink('geoPaper', 'one research paper (GEO, 2023)')}, adding statistics raised the visibility in AI answers. The share of facts that we ask for is our own choice.`,
    howToImprove:
      'Replace filler phrases with concrete facts, add statistics, name specific people/companies/products, and include dates and numbers wherever relevant.',
  },
  Factuality: {
    title: 'Factuality',
    description: 'Links to sources, and text that stays on its topic',
    whatItMeasures:
      'Factuality has two halves: links to other sites (Links to Sources) and how well the text matches the title (Topic Focus). We do not check if a statement is true.',
    whyItMattersForAI: `A link to the source lets a reader check your claim. In ${sourceLink('geoPaper', 'one research paper (GEO, 2023)')}, pages with added sources were used more in AI answers.`,
    howToImprove:
      'Add links to your sources, include specific statistics with attribution, use blockquotes for expert quotes, and reference published studies or reports.',
  },
  Structure: {
    title: 'Content Structure',
    description: 'How well-organized your content is, for people and for software',
    whatItMeasures:
      'Structure measures how well your page is organized using HTML semantic elements - headings, lists, tables, and structured data markup.',
    whyItMattersForAI: `Clear headings, lists and tables make a fact easy to find, for people, for screen readers and for tools that cut a page into parts. Google says that its AI features need ${sourceLink('googleAiFeatures', 'no special format')}.`,
    howToImprove:
      'Ensure a clean heading hierarchy without skips, add structured data (JSON-LD), use tables for comparative data, and include lists for step-by-step content.',
  },
  Freshness: {
    title: 'Content Freshness',
    description:
      'How recently your content was published or updated, including temporal references',
    whatItMeasures:
      'Freshness measures how recently your content was published or last updated, with a minor bonus for temporal references (dates, years, "recently") in the text.',
    whyItMattersForAI: `A ${sourceLink('ahrefsFreshness', 'study by Ahrefs')} (2025) found that AI assistants cite somewhat newer pages than Google does. The average cited page was still almost 3 years old. The date matters most for topics that change.`,
    howToImprove:
      'Show the publication date and the date of the last change, with HTML time tags. Check the facts on older pages and correct what is old. Change the date only after a real change.',
    helpSlug: 'content-freshness-and-ai-readiness',
  },
  'Content Repetition': {
    title: 'Content Repetition',
    description:
      'How much your content repeats itself - sentence similarity and vocabulary diversity',
    whatItMeasures:
      'Content Repetition measures how much new wording your page brings as it goes. The score comes from the share of distinct words inside every rolling 100-word window (a moving-average type-token ratio), which is why a long article is not punished for its length the way a raw unique-word percentage would punish it. Typical pages land around 70%; below 55% the page is recycling vocabulary heavily. On top of that, sentences repeated near-verbatim anywhere on the page subtract from the score, up to 4 points. A low score means that the page often uses the same words or repeats sentences.',
    whyItMattersForAI:
      'A repeated paragraph gives a reader and an AI nothing new to quote. We know of no AI search engine that says it ranks a page lower for repetition.',
    howToImprove:
      'Cut restated paragraphs rather than rewording them. If a section makes a point an earlier section already made, delete it, or turn it into something you have not said yet. Replace a repeated claim with a specific fact or number: one sentence with the figure says more than "speed matters for conversions" three times. Compare your intro with your conclusion: a summary often repeats the first paragraph. Look at your section templates too, because the same sentence with another product name counts as a repeat. Do not swap words only for the score. The check counts words, so synonyms can move the number, but the reader still learns nothing new.',
    helpSlug: 'lexical-diversity-ttr',
  },
  Originality: {
    title: 'Originality',
    description: 'How much fresh, specific wording your content brings',
    whatItMeasures:
      'Originality measures two things: whether your content repeats itself (Content Repetition) and how many patterns common in AI-generated writing it contains (AI Text).',
    whyItMattersForAI:
      'Repeated wording and stock phrases say little per word, so there is less to quote. The AI Text part reads writing patterns. It cannot tell who or what wrote the text.',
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
      'Stock phrases say little per word, so there is less to quote. The check looks for writing patterns. It cannot tell who or what wrote the text, and we know of no proof that AI search ranks human text higher.',
    howToImprove:
      'Rewrite with your own voice, add personal experiences and anecdotes, vary your sentence structure naturally, and replace AI-typical phrases with your own wording.',
  },
  'Facts & Details': {
    title: 'Facts & Details',
    description: 'Ratio of named entities and per-sentence information density',
    whatItMeasures:
      'This metric counts how many named entities (people, places, brands, organizations, numbers, dates) appear relative to your total word count. A higher ratio means more specific information and fewer vague statements.',
    whyItMattersForAI: `An AI answer needs something concrete to quote. In ${sourceLink('geoPaper', 'one research paper (GEO, 2023)')}, adding statistics raised the visibility in AI answers. The exact share that we ask for is our own choice.`,
    howToImprove:
      'Name the people, companies, places and dates that you write about, and use real numbers with their source. Replace general terms like "experts say" or "studies show."',
    helpSlug: 'entity-to-token-ratio',
  },
  'Thin Content': {
    title: 'Thin Content',
    description: 'How many words of text we can extract from the page',
    whatItMeasures:
      'This counts the words that a text extractor finds on the page. We show a reminder when an article has fewer than 500 words, documentation or a general page fewer than 300, a product page fewer than 200, or a homepage fewer than 150. These limits are our own. They are only a reminder and do not change the score.',
    whyItMattersForAI: `A page with few words can be right. Google says that ${sourceLink('googleAiFeatures', 'there is no ideal page length')}. What counts is that the page answers the question of the reader.`,
    howToImprove:
      'Check if the page answers the question of the reader. If it does not, add the missing answer: numbers, dates, named examples and real cases. Do not make the text longer only for the number. If the page looks thin but reads long to you, check the Crawlability section first: text rendered by JavaScript can be entirely absent from what a crawler receives, and no amount of writing fixes that.',
    helpSlug: 'why-word-count-affects-ai-readiness',
  },
  'Filler Words': {
    title: 'Filler Words',
    description: 'Percentage of filler words (stopwords, adjectives, adverbs) - lower is better',
    whatItMeasures:
      'This metric counts words that add nothing, like "very" and "in order to", and shows them as a percentage of your content.',
    whyItMattersForAI:
      'Shorter sentences are easier to read and to quote. This is a writing rule, not a known ranking factor.',
    howToImprove:
      'Cut unnecessary qualifiers ("very," "really," "extremely"), replace vague descriptions with specific data, and trim sentences to their essential meaning.',
    helpSlug: 'fluff-bloat-penalty',
  },
  'Links to Sources': {
    title: 'Links to Sources',
    description: 'External links in your content body that cite sources',
    whatItMeasures:
      'This metric counts the number of external links within your main content body that cite sources, research, or authoritative references.',
    whyItMattersForAI: `A link to the source lets a reader check your claim. In ${sourceLink('geoPaper', 'one research paper (GEO, 2023)')}, pages with added sources were used more in AI answers.`,
    howToImprove:
      'Link to the original sources of any statistics you mention, reference studies and reports, and link to authoritative sources when making claims about industry trends or best practices.',
    helpSlug: 'outbound-citation-density',
  },
  'Topic Focus': {
    title: 'Topic Focus',
    description: 'How well your body content matches what the title promises',
    whatItMeasures:
      'This metric compares the title with the text of the page. If your title promises "10 Tips for Better SEO" but the content wanders into unrelated topics, cohesion drops.',
    whyItMattersForAI:
      'If the title and the text do not match, a reader does not get what the title says. This is our own measure. We know of no AI search engine that publishes one.',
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
      'Clear headings help people, screen readers and tools that cut a page into parts. Google says that the order of headings does not matter for its ranking.',
    howToImprove:
      'Use H2 for main sections and H3 for subsections, and do not skip a level. One main heading (H1) is the usual form.',
    helpSlug: 'dom-heading-cleanliness',
  },
  'Tables and Lists': {
    title: 'Tables and Lists',
    description: 'Percentage of content inside tables, lists, and structured elements',
    whatItMeasures:
      'This metric measures what percentage of your content is organized inside HTML tables, ordered/unordered lists, and definition lists.',
    whyItMattersForAI:
      'Lists and tables make steps and comparisons easy to find, for people and for software. We found no proof that a table alone brings more citations.',
    howToImprove:
      'Use a table where you compare things, a numbered list for steps, and a bulleted list for key points. Leave other text as it is.',
    helpSlug: 'table-list-density',
  },
  'Schema Markup': {
    title: 'Schema Markup',
    description: 'Whether valid structured data markup exists on the page',
    whatItMeasures:
      'This metric checks whether your page includes JSON-LD structured data - a block for machines that says what the page is (Article, Product, etc.), who wrote it and when it was published.',
    whyItMattersForAI: `Schema markup states facts such as author and date in a form for machines. Google uses it for rich results. ${sourceLink('ahrefsSchema', 'A study by Ahrefs')} (2026) did not find more AI citations after a page added it.`,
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
      'A real name gives a reader a reason to trust the page. Google recommends to show who made the content, and it also says that E-E-A-T is not a ranking factor. We know of no AI company that says how it uses an author name.',
    howToImprove:
      'Put a real person\'s name on the page. "Admin" or your company name gives a reader nothing to check. Add a short bio saying why this person knows the subject: what they do, and how long they have done it. Then add the same person to your Article schema through the author property, with a sameAs link to their profile elsewhere if you have one. The visible byline and the structured-data author are two different things, and having one without the other is common. A byline in the design with nothing in the markup leaves machines guessing. An author in your JSON-LD with no visible byline means readers never see it. Pages written by several people can list several authors in the schema. Pages with no individual author, like a pricing page or a policy, are fine left as they are.',
    helpSlug: 'why-authorship-matters-for-ai-visibility',
  },

  'Fast vs Deep Crawlers': {
    title: 'Fast Crawlers vs Deep Crawlers',
    description: 'Understand why some AI bots see your full page and others see almost nothing',
    whatItMeasures: `<p>Not all AI bots read your website the same way. We call a bot that reads only the raw HTML a Fast Crawler, and a bot that can run JavaScript a Deep Crawler.</p>

<p>If your website uses JavaScript to load content (common with React, Angular, Vue, or single-page apps), <strong>Fast Crawlers may see a nearly empty page</strong> - even though human visitors see everything just fine.</p>

<p>Deep Crawlers open your page like a real browser and wait for everything to load, so they usually see your full content.</p>`,
    whyItMattersForAI: `<ul>
<li>If Fast Crawlers see <strong>much less content</strong> than Deep Crawlers, the bots of ChatGPT, Claude and Perplexity probably miss most of your page</li>
<li>A bot cannot quote text that it did not get</li>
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
<tr><td><strong>Who</strong></td><td>The bots of OpenAI, Anthropic and Perplexity, in tests</td><td>Googlebot, Bingbot</td></tr>
<tr><td><strong>How they work</strong></td><td>Download raw HTML only</td><td>Open a full browser, run JavaScript</td></tr>
<tr><td><strong>JavaScript content</strong></td><td>❌ Not visible</td><td>✅ Visible</td></tr>
<tr><td><strong>Speed</strong></td><td>Very fast</td><td>Slower, but sees everything</td></tr>
</tbody>
</table>

<div class="tip">
<h3>💡 Tip</h3>
<p>Compare the word counts shown for Fast Crawlers and Deep Crawlers. If the Fast Crawler count is much lower, many AI bots probably miss that text. The names in the Fast Crawlers column come from ${sourceLink('vercelCrawlers', 'a study by Vercel and MERJ')} (December 2024). The crawler pages of OpenAI, Anthropic and Perplexity do not say this, and it can change.</p>
</div>`,
    helpSlug: 'how-ai-crawlers-read-your-website',
  },

  'Content Visibility': {
    title: 'Content Visibility: AI-Visible vs Filtered Words',
    description: 'How much of the page is main text, and how much is menu, header and footer',
    whatItMeasures: `<p>Many tools that read web pages first remove the text around the main content: menus, headers, footers, sidebars and cookie banners. We do the same with a text extractor, and show how many words stay. We know of no AI search engine that publishes the details.</p>`,
    whyItMattersForAI: `<ul>
<li><strong>Low AI-visible ratio</strong> means that most of the page is menu, header, footer or other text around the content, so there is little to quote</li>
<li><strong>High AI-visible ratio</strong> means that most of the page is main text</li>
<li>An article normally has a higher ratio than a homepage</li>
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
<tr><td><strong>AI-visible</strong></td><td>The main text that our extractor finds</td><td>628 words</td></tr>
<tr><td><strong>Filtered out</strong></td><td>Navigation, footer, sidebar, and other boilerplate text that gets stripped away during extraction</td><td>816 words</td></tr>
</tbody>
</table>

<div class="tip">
<h3>💡 Tip</h3>
<p>We use Trafilatura, the tool behind the ${sourceLink('fineweb', 'FineWeb')} training data. We know of no AI search engine that publishes the details.</p>
</div>`,
    helpSlug: 'why-some-content-is-invisible-to-ai',
  },

  'JavaScript Rendering Gap': {
    title: 'JavaScript Rendering Gap',
    description: 'How much of your content only appears after JavaScript runs',
    whatItMeasures: `<p>This metric compares the raw HTML your server returns with the page a browser shows once JavaScript has finished running. A bot that does not run JavaScript gets only the first version.</p>

<p>The report shows the result as the percentage of your content that a bot without JavaScript does not get. A reading of 62% means roughly six words in ten appear only after JavaScript executes. Where GenReady can identify the framework behind the page, it names it, so the issue text may mention React, Next.js, Vue or similar.</p>

<p>This is a separate question from Content Visibility, which measures how much of an already-loaded page survives boilerplate filtering. This check asks something earlier: is your content in the file the server sent at all?</p>`,
    whyItMattersForAI: `<p>In ${sourceLink('vercelCrawlers', 'a study by Vercel and MERJ')} (December 2024), the bots of OpenAI, Anthropic, Meta, ByteDance and Perplexity did not run JavaScript. Googlebot and Bingbot can run it.</p>

<p>The crawler pages of OpenAI, Anthropic and Perplexity do not say this, and it can change. Text in the raw HTML is safe in every case.</p>

<p>Sites built on React, Vue or Angular without server-side rendering are the common case. The page looks fine to readers and to Googlebot, which can keep the gap hidden for a long time.</p>`,
    howToImprove: `<ul>
<li><strong>Server-side rendering</strong> - render pages on the server so the HTML arrives complete. Next.js, Nuxt and SvelteKit support this without rewriting your components.</li>
<li><strong>Static site generation</strong> - pre-build pages as finished HTML files. Suits content that changes rarely, like articles and documentation.</li>
<li><strong>Pre-rendering service</strong> - serve a cached static snapshot to crawlers while browsers keep the client-rendered app. More setup, but it leaves your build alone.</li>
</ul>

<p>Start with the pages carrying content you want cited. A logged-in dashboard has nothing to cite, so leaving it client-rendered costs you nothing.</p>`,
    extra: `<table>
<thead><tr><th>Crawler</th><th>Company</th><th>Runs JavaScript</th></tr></thead>
<tbody>
<tr><td><strong>GPTBot</strong></td><td>OpenAI</td><td>No, in tests</td></tr>
<tr><td><strong>ClaudeBot</strong></td><td>Anthropic</td><td>No, in tests</td></tr>
<tr><td><strong>PerplexityBot</strong></td><td>Perplexity</td><td>No, in tests</td></tr>
<tr><td><strong>Googlebot</strong></td><td>Google</td><td>Yes</td></tr>
<tr><td><strong>Bingbot</strong></td><td>Microsoft</td><td>Yes, with limits</td></tr>
</tbody>
</table>

<div class="tip">
<h3>💡 Tip</h3>
<p>Check it yourself in about a minute. Turn off JavaScript in your browser settings and reload the page. Whatever disappears is what a bot without JavaScript does not get. Viewing source works too: search the raw HTML for a sentence from the middle of your article, and if it is not there, it was rendered client-side.</p>
</div>`,
    helpSlug: 'ai-content-visibility',
  },

  'Image Descriptions': {
    title: 'Image Descriptions',
    description: 'Whether your images have alt text, or are marked as decorative',
    whatItMeasures: `<p>This check counts the images on your page that have alt text or a label, or are correctly marked as decorative. It flags the others. An empty alt text is not enough when the image is the only content of a link or button, and nothing else names that link or button.</p>`,
    whyItMattersForAI: `<p>Alt text says what an image shows, for people who cannot see it and for software that reads only text.</p>

<p>This costs you most where the image is doing real work: a chart with the numbers in it, or a screenshot showing where a setting lives. If the text beside the image does not repeat that information, a reader without the image misses it.</p>`,
    howToImprove: `<ul>
<li>Describe what the image conveys in this context, not what the file contains. The same photo can warrant different alt text on two different pages.</li>
<li>Drop "image of" and "photo of" openings. The tag already says it is an image.</li>
<li>Give decorative images an empty alt attribute (<code>alt=""</code>) rather than invented text. A divider or a background texture has nothing to describe, and empty alt tells assistive tech to skip it.</li>
<li>When only an image can name a link or button, do not leave its alt text empty. Say where the link goes or what the button does.</li>
<li>Write down the data in charts and diagrams. Put the numbers in the alt text, or in a caption or paragraph beside the image. A bot that reads only text cannot see your chart.</li>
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
    whyItMattersForAI: `<p>Search engines read your content. Agents can also act on it: book, buy, ask, pay. The standards below are proposals for how a site can tell an agent what it offers. They are new, and we do not know which ones will stay. Add one only if you have a use for it, for example an API or a shop.</p>

<p>Almost no site has any of these yet, so this category is bonus-only: each detected standard adds +1 to your total score, up to +4. Missing them never costs you anything, and the check runs free on every scan.</p>`,
    howToImprove: `<ol>
<li><strong>Pick the standard that fits your site</strong> - an MCP or A2A card if you already have an API or agent, and Markdown for agents if you do not</li>
<li><strong>Start with the cheapest win</strong> - Markdown for agents and Agent Skills indices can take a few hours of work, not a new service</li>
<li><strong>Publish one well-known file at a time</strong> - each standard lives at its own path, so you can ship them independently</li>
<li><strong>Re-scan after each addition</strong> - GenReady rechecks agent readiness on every scan, cached or fresh</li>
</ol>`,
    extra: `<table>
<thead><tr><th>Standard</th><th>What it enables</th></tr></thead>
<tbody>
<tr><td><strong>MCP Server Card</strong></td><td>Describes your MCP server for AI clients</td></tr>
<tr><td><strong>A2A Agent Card</strong></td><td>Other agents discover and work with yours</td></tr>
<tr><td><strong>webMCP</strong></td><td>Browser agents call defined page functions instead of guessing at buttons</td></tr>
<tr><td><strong>NLWeb</strong></td><td>Agents ask your site questions in plain language</td></tr>
<tr><td><strong>Markdown for agents</strong></td><td>Agents read the content, not HTML that costs tokens</td></tr>
<tr><td><strong>Agent Skills</strong></td><td>Agents load ready-made instructions for using your product</td></tr>
<tr><td><strong>UCP Commerce</strong></td><td>Shopping agents that support UCP can buy from your store</td></tr>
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
    description: 'A file that describes your MCP server for AI clients',
    whatItMeasures: `<p>GenReady looks for <code>/.well-known/ai-catalog.json</code>, the address in the standard. It counts when the file is a valid catalog that lists an MCP server card. We do not open the link to the card. A card at one of the older addresses also counts, if it is valid JSON with a name and a way to connect. A 200 status alone is not enough.</p>`,
    whyItMattersForAI: `<p>MCP (Model Context Protocol) is how AI clients like Claude connect to external tools and data. If your product runs an MCP server, the card describes it: name, address and how to connect. We do not know of an AI assistant that looks for it on its own. A detected card adds +1 to your total score.</p>`,
    howToImprove: `<ol>
<li><strong>Publish the card</strong> - a JSON file with your server's name, version, description, address and transport type. The standard recommends the address of your MCP server plus <code>/server-card</code></li>
<li><strong>List the card in the catalog</strong> - add an entry with a link to the card in <code>/.well-known/ai-catalog.json</code></li>
<li><strong>Add auth details</strong> - describe how clients authenticate, if your server requires it</li>
<li><strong>Link OAuth discovery</strong> - if you support RFC 8414 OAuth discovery, GenReady records it as an enrichment detail on your card</li>
</ol>`,
    extra: `<div class="tip">
<h3>💡 Quick win</h3>
<p>If you already have an MCP server running, the card and the catalog are two small JSON files - no new infrastructure.</p>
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
    whatItMeasures: `<p>GenReady scans your page's actual HTML for webMCP tool declarations - <code>&lt;script&gt;</code> registrations, or calls to <code>document.modelContext</code> (the name in the Chrome guide) or <code>window.toolManager</code> (the name in the newest draft) in your code. The older name <code>navigator.modelContext</code> also counts. It only matches real implementations, never articles or text that simply mention "webMCP," so an article about the standard does not count. We read only the scripts inside the page, not the files that it loads.</p>`,
    whyItMattersForAI: `<p>Browser-based AI agents normally interact with your site the way a person would: clicking buttons, filling forms, guessing at what things do. webMCP gives them defined functions to call instead. It is an experiment in Chrome and Edge, and both run an origin trial. Detected integrations add +1 to your total score.</p>`,
    howToImprove: `<ol>
<li><strong>Identify your key user actions</strong> - search, add to cart, submit a form: the things you'd want an agent to do reliably</li>
<li><strong>Register them as tools</strong> - the names in the API still change, so follow the ${sourceLink('chromeWebMcp', 'Chrome guide')} of today</li>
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
    whyItMattersForAI: `<p>NLWeb turns your site into something agents can ask questions of directly, instead of scraping your pages and guessing at the answer. Every NLWeb instance also runs as an MCP server at <code>/mcp</code>, so one setup gives you both. Detected endpoints add +1 to your total score.</p>`,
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
    whyItMattersForAI: `<p>These lines are a wish: a company can respect them or not. This check is informational and does not change your score.</p>`,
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
    whatItMeasures: `<p>GenReady asks your page for markdown. The request has the Accept header that some coding agents send: <code>text/markdown, text/html;q=0.9, */*;q=0.8</code>. The check passes when your server sends a 2xx status, the Content-Type header <code>text/markdown</code> and a body that is markdown, not HTML.</p>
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
    whatItMeasures: `<p>GenReady looks for <code>/.well-known/agent-skills/index.json</code>, the address in the draft of the standard, and checks for a valid JSON <code>skills</code> array whose first entry has a name. An index at the older address also counts. A missing file or an index that doesn't match this shape counts as not detected.</p>`,
    whyItMattersForAI: `<p>Agent Skills package step-by-step instructions - SKILL.md files - that teach an agent how to do a specific task with your site or product. The format started at Anthropic and is an open standard. We do not know of an AI assistant that looks for the index of a website on its own. Detected indices add +1 to your total score.</p>`,
    howToImprove: `<ol>
<li><strong>Write a SKILL.md per task</strong> - one file per distinct thing an agent needs to do with your product</li>
<li><strong>Publish the index</strong> - list each skill's name and description in <code>/.well-known/agent-skills/index.json</code>, the address in the draft of the standard</li>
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
    whyItMattersForAI: `<p>UCP (Universal Commerce Protocol) is an open standard for buying through AI agents. The manifest declares what your store sells, which capabilities you support, and how agents pay. ${sourceLink('googleUcp', 'Google uses it')} for AI Mode and Gemini. ChatGPT has its own way: a product feed. Without UCP, your products can still appear in AI answers. Detected manifests add +1 to your total score.</p>`,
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
    whatItMeasures: `<p>GenReady fetches <code>/.well-known/x402.json</code> and checks for a valid JSON manifest advertising paid resources and payment schemes. It does not look at the 402 answers of your server.</p>`,
    whyItMattersForAI: `<p>x402 revives the old HTTP 402 "Payment Required" status code for machine-to-machine payments: an agent hits your paid resource, gets payment instructions back, pays programmatically, and receives the content - no account, no API key, no human signing up first. Directories like Coinbase's Agent.market index sites that support it. It fits a site that sells data, API access, or paid content. We look for the file <code>x402.json</code>. The x402 documentation does not name this file, so a site can use x402 without it. Detected manifests add +1 to your total score.</p>`,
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
    whyItMattersForAI: `<p>AI assistants can only quote pages they are able to fetch and read. A serious access problem therefore limits the score.</p><p>Crawlability works with caps. One blocking problem holds a page at 10 out of 100 even when the writing on it is excellent. Your homepage carries the heaviest weight, so a block there pulls the site score down a long way.</p>`,
    howToImprove: `<p>Check first whether any page hit a cap. Open a page from the worst-scoring list and read its Crawlability section: lifting one block moves the number further than any amount of editing.</p><p>Usually the cause is a firewall rule against AI bots, a robots.txt disallow, or content that only appears once JavaScript has run. Once nothing is capped, work on the content of your heaviest pages, starting with the homepage.</p>`,
    extra: `<p><strong>What caps a page score</strong></p><table><thead><tr><th>Problem found</th><th>Score capped at</th></tr></thead><tbody><tr><td>Firewall blocks AI bots, or robots.txt blocks every AI search bot we check (or all crawlers)</td><td>10</td></tr><tr><td>90% or more of the content is invisible without JavaScript</td><td>15</td></tr><tr><td>noindex tag, a paywall, or no HTTPS</td><td>30</td></tr><tr><td>50-89% of the content is invisible without JavaScript</td><td>35</td></tr><tr><td>robots.txt blocks some, but not all, of the AI search bots we check</td><td>50</td></tr><tr><td>30-49% of the content is invisible without JavaScript</td><td>55</td></tr></tbody></table><p><strong>How pages are weighted</strong></p><p>The site score is a weighted average, not a plain one. We sample pages per section instead of scanning every URL, then scale each result up to the real size of that section. A page that we could not scan does not count in the score.</p><table><thead><tr><th>Page type</th><th>Weight</th></tr></thead><tbody><tr><td>Homepage</td><td>3.0</td></tr><tr><td>Landing page</td><td>2.0</td></tr><tr><td>Product page</td><td>1.5</td></tr><tr><td>Blog post</td><td>1.5</td></tr><tr><td>Documentation</td><td>1.2</td></tr><tr><td>Informational</td><td>1.0</td></tr><tr><td>Utility</td><td>0.5</td></tr></tbody></table><p>A homepage moves the site score about three times as much as an ordinary informational page.</p><p><strong>Reading the number:</strong> ${PASS_SCORE} and above shows green with the label Pass, ${FAIR_SCORE} to ${PASS_SCORE - 1} shows amber with the label Fair, and below ${FAIR_SCORE} shows red with the label Fail. Pages and the whole site use the same scale.</p>`,
  },
};
