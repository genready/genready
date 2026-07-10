export interface MetricHelp {
  title: string;
  description: string;
  details: string;
  helpSlug?: string;
}

export const metricHelpContent: Record<string, MetricHelp> = {
  // === Category-level help ===
  Density: {
    title: 'Information Density',
    description: 'How much useful information your content packs per word',
    details:
      'Information Density measures the ratio of meaningful content (named entities, facts, numbers, specific claims) to total word count. AI systems prefer content that is packed with concrete, citable information rather than vague generalities. Pages with higher density are more likely to be quoted in AI-generated answers because they provide specific data points AI can reference. To improve density, replace filler phrases with concrete facts, add statistics, name specific people/companies/products, and include dates and numbers wherever relevant.',
  },
  Factuality: {
    title: 'Factuality',
    description: 'Evidence and citations that prove your claims are trustworthy',
    details:
      'Factuality measures how well your content backs up its claims with verifiable evidence. AI search engines strongly prefer content that cites sources, includes statistics, and links to authoritative references. Pages with outbound citations to credible sources signal to AI that your content is well-researched and trustworthy. To improve factuality, add links to your sources, include specific statistics with attribution, use blockquotes for expert quotes, and reference published studies or reports.',
  },
  Structure: {
    title: 'Content Structure',
    description: 'How well-organized your content is for AI to parse and navigate',
    details:
      "Structure measures how well your page is organized using HTML semantic elements - headings, lists, tables, and structured data markup. AI crawlers rely on proper heading hierarchy (H1→H2→H3) to understand your content's outline, and they extract tables and lists as structured data. Good structure makes your content easier for AI to parse, index, and cite specific sections. To improve, ensure a clean heading hierarchy without skips, add structured data (JSON-LD), use tables for comparative data, and include lists for step-by-step content.",
  },
  Freshness: {
    title: 'Content Freshness',
    description:
      'How recently your content was published or updated, including temporal references',
    details:
      'Freshness measures how recently your content was published or last updated, with a minor bonus for temporal references (dates, years, "recently") in the text. AI systems increasingly prefer fresh content, especially for topics that change over time. Pages with clear publication dates and recent updates get prioritized in AI-generated answers. To improve freshness, add visible publication and modification dates using proper HTML time tags, reference current years and recent events, and regularly review and update older articles.',
    helpSlug: 'content-freshness-and-ai-readiness',
  },
  'Content Repetition': {
    title: 'Content Repetition',
    description:
      'How much your content repeats itself - sentence similarity and vocabulary diversity',
    details:
      'Content Repetition combines two signals: sentence redundancy (primary, 70%) and vocabulary diversity (secondary, 30%). Sentence redundancy uses AI embeddings to compare all sentence pairs across your page, detecting repeated ideas even when they appear far apart. Vocabulary diversity measures your type-token ratio - the proportion of unique words to total words. Together, they assess whether your content offers genuinely new information in each sentence, or repeats itself with limited vocabulary. AI systems use these signals to distinguish high-quality content from thin, repetitive, or AI-generated filler.',
  },
  Originality: {
    title: 'Originality',
    description: 'How original and authentically human your content is',
    details:
      'Originality measures two dimensions: whether your content repeats itself (Content Repetition) and whether it shows signs of being AI-generated (AI Text). AI search engines like Google and Perplexity strongly prefer original, human-written content with authentic voice and expertise. Content that appears AI-generated gets heavily deprioritized regardless of how well-structured or factual it is. To improve originality, write in your own voice, add personal experience and unique insights, vary your sentence structure naturally, and avoid AI-typical phrases and vocabulary.',
  },

  // === Sub-metric help ===
  'AI Text': {
    title: 'AI Text Detection',
    description: 'Whether your content appears human-written or AI-generated',
    details:
      'This metric analyzes your text for patterns commonly found in AI-generated content: overuse of em dashes, AI-typical phrases like "delve into" or "stands as a testament," vocabulary overused by AI models like "comprehensive," "leverage," and "streamline," uniform paragraph and sentence structure, and statistical patterns in word distribution. AI search engines heavily penalize content that appears AI-generated, preferring authentic human perspectives with original insights. To improve, rewrite with your own voice, add personal experiences and anecdotes, vary your sentence structure naturally, and replace AI-typical phrases with your own wording.',
  },
  'Facts & Details': {
    title: 'Facts & Details',
    description: 'Ratio of named entities and per-sentence information density',
    details:
      'This metric counts how many named entities (people, places, brands, organizations, numbers, dates) appear relative to your total word count. A higher ratio means your content is rich in specific, citable information rather than vague statements. AI systems extract entities to build knowledge graphs and prefer content dense with identifiable facts. To improve, mention specific people, companies, locations, statistics, and dates throughout your content instead of using generic terms like "experts say" or "studies show."',
  },
  'Filler Words': {
    title: 'Filler Words',
    description: 'Percentage of filler words (stopwords, adjectives, adverbs) - lower is better',
    details:
      'This metric measures the percentage of your content made up of filler words - excessive stopwords, vague adjectives, and unnecessary adverbs that dilute your key messages. A lower percentage means leaner, more focused content that AI can extract meaningful information from more efficiently. High bloat makes it harder for AI to identify your key claims. To improve, cut unnecessary qualifiers ("very," "really," "extremely"), replace vague descriptions with specific data, and trim sentences to their essential meaning.',
  },
  'Links to Sources': {
    title: 'Links to Sources',
    description: 'External links in your content body that cite sources',
    details:
      'This metric counts the number of external links within your main content body that cite sources, research, or authoritative references. Outbound citations signal to AI that your content is well-researched and connected to the broader knowledge ecosystem. Pages that cite their sources are seen as more trustworthy and authoritative. To improve, link to the original sources of any statistics you mention, reference studies and reports, and link to authoritative sources when making claims about industry trends or best practices.',
  },
  'Topic Focus': {
    title: 'Topic Focus',
    description: 'How well your body content matches what the title promises',
    details:
      'Semantic Cohesion measures the alignment between your page title/headings and the actual body content. If your title promises "10 Tips for Better SEO" but the content wanders into unrelated topics, cohesion drops. AI uses this to assess whether your page truly delivers on what it claims to cover. High cohesion means AI can confidently cite your page for the topic it addresses. To improve, ensure every section relates back to your main topic, remove tangential content, and make sure your title accurately reflects what the article covers.',
  },

  'Heading Structure': {
    title: 'Heading Structure',
    description: 'Proper H1→H2→H3 hierarchy without skips or duplicates',
    details:
      "This metric checks whether your HTML heading structure follows a clean hierarchy - a single H1, followed by H2 sections, with H3 subsections nested properly. AI crawlers use heading hierarchy to understand your content's outline and determine what each section covers. Skipping levels (H1→H3) or having duplicate headings confuses AI parsers. To improve, ensure exactly one H1 tag (your page title), use H2 for main sections, H3 for subsections, and never skip heading levels.",
    helpSlug: 'how-ai-crawlers-read-your-website',
  },
  'Tables and Lists': {
    title: 'Tables and Lists',
    description: 'Percentage of content inside tables, lists, and structured elements',
    details:
      "This metric measures what percentage of your content is organized inside HTML tables, ordered/unordered lists, and definition lists. AI systems love structured content because it's easy to parse and extract into direct answers. Content in tables and lists is more likely to be featured in AI-generated responses. To improve, convert comparative information into tables, use ordered lists for step-by-step processes, use unordered lists for feature lists or key points, and add summary tables for data-heavy sections.",
    helpSlug: 'how-ai-crawlers-read-your-website',
  },
  'Schema Markup': {
    title: 'Schema Markup',
    description: 'Whether valid structured data markup exists on the page',
    details:
      "This metric checks whether your page includes JSON-LD structured data - machine-readable markup that explicitly tells AI what your content is about, who wrote it, when it was published, and what type of content it is (Article, Product, FAQ, etc.). Structured data gives AI systems high-confidence metadata they can use without guessing. To improve, add an Article or WebPage schema with author, datePublished, dateModified, and headline properties. Use Google's Structured Data Testing Tool to validate your markup.",
    helpSlug: 'how-ai-crawlers-read-your-website',
  },

  'Fast vs Deep Crawlers': {
    title: 'Fast Crawlers vs Deep Crawlers',
    description: 'Understand why some AI bots see your full page and others see almost nothing',
    details: `Not all AI bots visit your website the same way. This difference can mean your content is invisible to certain AI search engines.

<table>
<thead><tr><th></th><th>Fast Crawlers</th><th>Deep Crawlers</th></tr></thead>
<tbody>
<tr><td><strong>Who</strong></td><td>GPTBot (ChatGPT), ClaudeBot, PerplexityBot</td><td>Googlebot</td></tr>
<tr><td><strong>How they work</strong></td><td>Download raw HTML only</td><td>Open a full browser, run JavaScript</td></tr>
<tr><td><strong>JavaScript content</strong></td><td>❌ Not visible</td><td>✅ Visible</td></tr>
<tr><td><strong>Speed</strong></td><td>Very fast</td><td>Slower, but sees everything</td></tr>
</tbody>
</table>

<h3>What this means for your site</h3>

<p>If your website uses JavaScript to load content (common with React, Angular, Vue, or single-page apps), <strong>Fast Crawlers may see a nearly empty page</strong> - even though human visitors see everything just fine.</p>

<p>Deep Crawlers open your page like a real browser and wait for everything to load, so they usually see your full content.</p>

<h3>Why this matters</h3>

<ul>
<li>If Fast Crawlers see <strong>much less content</strong> than Deep Crawlers, ChatGPT, Claude, and Perplexity are missing most of your page</li>
<li>AI search engines can't cite content they can't see</li>
<li>The bigger the gap between the two word counts, the more urgent it is to fix</li>
</ul>

<h3>How to fix it</h3>

<ul>
<li><strong>Server-side rendering (SSR)</strong> - render your pages on the server so the HTML already contains all content</li>
<li><strong>Static site generation (SSG)</strong> - pre-build pages as complete HTML files</li>
<li><strong>Hybrid approach</strong> - use SSR for important content and client-side rendering for interactive elements only</li>
</ul>

<div class="tip">
<h3>💡 Tip</h3>
<p>Compare the word counts shown for Fast Crawlers and Deep Crawlers. If the Fast Crawler count is much lower, your most important content is likely invisible to most AI search engines.</p>
</div>`,
  },

  'Content Visibility': {
    title: 'Content Visibility: AI-Visible vs Filtered Words',
    description: 'Understand how much of your page content AI search engines actually index',
    details: `When AI search engines like ChatGPT, Perplexity, or Google AI crawl your page, they don't index everything they see. They use content extraction algorithms to separate your main content from the surrounding "page chrome" - navigation menus, headers, footers, sidebars, cookie banners, and other boilerplate elements.

<h3>What the three numbers mean</h3>

<table>
<thead><tr><th>Metric</th><th>What it measures</th><th>Example</th></tr></thead>
<tbody>
<tr><td><strong>Total words on page</strong></td><td>Every word visible on your page - main content, nav, footer, sidebar, everything</td><td>1,444 words</td></tr>
<tr><td><strong>AI-visible</strong></td><td>The main body content that AI search engines extract and index - this is what they actually read and may cite</td><td>628 words</td></tr>
<tr><td><strong>Filtered out</strong></td><td>Navigation, footer, sidebar, and other boilerplate text that gets stripped away during extraction</td><td>816 words</td></tr>
</tbody>
</table>

<h3>Why this matters</h3>

<ul>
<li><strong>Low AI-visible ratio</strong> means most of your page is boilerplate - AI has very little content to work with and cite</li>
<li><strong>High AI-visible ratio</strong> means your page is content-rich - AI has plenty of material to index and reference</li>
<li>A typical blog post has 60-80% AI-visible content. Landing pages and homepages are often 20-40%</li>
</ul>

<h3>How to improve</h3>

<ul>
<li>Add more substantive content to your main body area</li>
<li>Keep navigation and footer lean - don't stuff them with keywords</li>
<li>Use proper HTML semantic elements (<code>&lt;main&gt;</code>, <code>&lt;article&gt;</code>, <code>&lt;nav&gt;</code>, <code>&lt;footer&gt;</code>) so extractors can clearly identify your main content</li>
<li>Avoid repeating the same links or text across multiple page sections</li>
</ul>

<div class="tip">
<h3>💡 Tip</h3>
<p>The AI-visible word count is a close approximation of what tools like Readability, Trafilatura, and other content extractors pull from your page - the same libraries used by AI search engines to process web content.</p>
</div>`,
  },

  // === Agent Readiness (bonus-only category) ===
  'Agent Readiness': {
    title: 'Agent Readiness',
    description: 'Whether AI agents can act on your site - not just read it',
    details:
      'Agent Readiness checks your site for eight emerging standards that let AI agents discover, query, and transact with it: MCP Server Cards, A2A Agent Cards, webMCP, NLWeb, Markdown content negotiation, Agent Skills, UCP, and x402. Almost no sites implement these yet, so this category is bonus-only: each detected standard adds one point to your total score (up to four), and missing them never costs you anything. Adding even one puts you ahead of nearly every site on the web as AI agents become a real traffic source.',
    helpSlug: 'what-is-agent-readiness',
  },
  'MCP Server Card': {
    title: 'MCP Server Card',
    description: 'A discovery file that lets AI clients auto-connect to your MCP server',
    details:
      'An MCP server card is a small JSON file at /.well-known/mcp/server-card.json (or /.well-known/mcp.json) that describes your Model Context Protocol server: its name, endpoint, transport, and authentication. AI clients like Claude fetch this card to connect without any manual setup. If you run an MCP server for your product or data, publishing a card makes it discoverable. Detected cards add +1 to your total score.',
    helpSlug: 'mcp-server-cards-explained',
  },
  'A2A Agent Card': {
    title: 'A2A Agent Card',
    description: 'A machine-readable card describing your agent to other agents',
    details:
      "The Agent2Agent (A2A) protocol lets autonomous agents find and work with each other. Your agent card at /.well-known/agent-card.json declares your agent's name, endpoint, skills, and how to authenticate. Other agents fetch it to decide whether and how to collaborate with yours. If your business exposes an agent, the card is how the rest of the agent ecosystem finds it. Detected cards add +1 to your total score.",
    helpSlug: 'a2a-agent-cards-explained',
  },
  webMCP: {
    title: 'webMCP',
    description: 'In-page tool declarations that browser-based AI agents can call',
    details:
      'webMCP embeds tool definitions directly in your web pages - via script declarations or the navigator.modelContext browser API - so AI agents driving a browser can interact with your site through defined functions instead of guessing at buttons and forms. That means fewer failed interactions and more completed tasks when agents visit on behalf of users. Detected integrations add +1 to your total score.',
    helpSlug: 'what-is-webmcp',
  },
  NLWeb: {
    title: 'NLWeb',
    description: 'A natural-language /ask endpoint backed by your schema.org data',
    details:
      "NLWeb gives your site a conversational interface: agents POST a natural-language question to your /ask endpoint and get back structured, schema.org-shaped answers drawn from your content. Every NLWeb instance also doubles as an MCP server, so it plugs straight into the agent ecosystem. It's the difference between agents scraping your pages and agents asking your site directly. Detected endpoints add +1 to your total score.",
    helpSlug: 'what-is-nlweb',
  },
  'Markdown for Agents': {
    title: 'Markdown for Agents',
    description: 'Serving clean Markdown when a client asks for text/markdown',
    details:
      'AI agents pay for every token they read. When your server honors the Accept: text/markdown request header and returns Markdown instead of HTML, agents get your content without the markup noise - cheaper to process, easier to cite accurately. Several CDNs and frameworks now support this with minimal configuration. Detected support adds +1 to your total score.',
    helpSlug: 'markdown-content-negotiation',
  },
  'Agent Skills': {
    title: 'Agent Skills',
    description: 'Packaged instructions AI agents can load to work with your product',
    details:
      'Agent Skills are folders of instructions (SKILL.md files) that teach AI agents how to do specific tasks with your site, product, or API. Publishing an index at /.well-known/skills/index.json lets agents discover and load them on demand. The format started at Anthropic and is now an open standard adopted by dozens of agent products. Detected indices add +1 to your total score.',
    helpSlug: 'agent-skills-for-websites',
  },
  'UCP Commerce': {
    title: 'UCP (Universal Commerce Protocol)',
    description: 'A manifest that lets AI shopping agents transact with your store',
    details:
      "UCP is Google's open standard for agentic commerce. A JSON manifest at /.well-known/ucp declares what your store sells, which capabilities you support, and how agents pay - so AI shopping assistants in Google AI Mode, ChatGPT, and Perplexity can find your products and complete purchases. Without a manifest, agents skip your store entirely. For commerce sites this is quickly becoming table stakes. Detected manifests add +1 to your total score.",
    helpSlug: 'ucp-universal-commerce-protocol',
  },
  'x402 Payments': {
    title: 'x402 Payments',
    description: 'HTTP micropayments that let agents pay for your content or API',
    details:
      'x402 revives the HTTP 402 "Payment Required" status code for machine payments: agents hit your paid resource, receive payment instructions, pay programmatically, and get the content - no accounts or API keys. A manifest at /.well-known/x402.json advertises what you offer and at what price, and directories like Coinbase\'s Agent.market index it. If you sell data, API access, or content, x402 opens it to paying AI agents. Detected manifests add +1 to your total score.',
    helpSlug: 'x402-micropayments-for-agents',
  },
};
