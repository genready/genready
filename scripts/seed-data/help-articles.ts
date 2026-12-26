/**
 * Version-controlled definitions of every help article, and the source of
 * truth that scripts/seed-help-articles.ts writes to the database and
 * scripts/help-content-drift.ts compares production against.
 *
 * Pure data with no database import, so tests can load it: see
 * shared/helpContent.test.ts, which fails CI when an article has no help
 * category or when the report links to a help slug that is not defined here.
 */
import type { HelpCategoryId } from '../../shared/helpCategories';
import { cmsAuthoredArticles } from './cms-authored-articles';
import { agentReadinessArticles } from './agent-readiness-articles';
import { usingGenreadyArticles } from './using-genready-articles';

export interface SeedArticle {
  title: string;
  slug: string;
  /** Help center section on /help. Required: an article without one is how articles went missing. */
  helpCategory: HelpCategoryId;
  /** Position within the category, ascending. Steps of 10 leave room to insert. */
  helpOrder: number;
  metricKey: string;
  excerpt: string;
  content: string;
}

// ── Content Metric Articles ────────────────────────────────────────────────

const contentArticles: SeedArticle[] = [
  {
    title: 'Facts & Details: Packing Your Content with Citable Facts',
    slug: 'entity-to-token-ratio',
    helpCategory: 'content-substance',
    helpOrder: 20,
    metricKey: 'Entity-to-Token Ratio',
    excerpt: 'How named entities (people, places, numbers) affect whether AI cites your content.',
    content: `
<h2>What it measures</h2>
<p>Facts &amp; Details (technically, the entity-to-token ratio) counts how many <strong>named entities</strong> — people, places, brands, organizations, numbers, and dates — appear relative to your total word count. A higher ratio means your content is rich in specific, citable information rather than vague statements.</p>

<h2>Why it matters for AI</h2>
<p>AI systems like ChatGPT, Claude, and Perplexity extract named entities to build knowledge graphs and generate answers. When your content is packed with specific facts, AI has concrete data points to quote and cite. Content full of vague generalities gets skipped in favour of pages with real information.</p>

<table>
<thead><tr><th>Entity Ratio</th><th>Score</th><th>What it signals</th></tr></thead>
<tbody>
<tr><td>&lt; 5%</td><td>Low</td><td>Too vague — mostly filler with few specific facts</td></tr>
<tr><td>5–10%</td><td>Average</td><td>Some specific information but could be richer</td></tr>
<tr><td>≥ 10%</td><td>Good</td><td>Information-dense — AI can extract many data points</td></tr>
</tbody>
</table>

<h2>How to improve</h2>
<ol>
<li><strong>Replace vague phrases with named sources</strong> — Instead of "experts say", write "Dr. Jane Smith, Professor of AI at MIT, says"</li>
<li><strong>Add specific statistics and percentages</strong> — "87% of marketers" is far more citable than "most marketers"</li>
<li><strong>Mention real people, companies, and locations</strong> — Named entities give AI concrete reference points</li>
<li><strong>Include dates and numbers</strong> — "In Q3 2024, revenue grew 23%" is more useful than "revenue grew recently"</li>
</ol>

<div class="tip">
<h3>💡 Quick win</h3>
<p>Find your three vaguest paragraphs and add at least one named entity to each — a person, company, statistic, or specific date.</p>
</div>`,
  },

  {
    title: 'Filler Words: Cutting the Fluff from Your Content',
    slug: 'fluff-bloat-penalty',
    helpCategory: 'content-substance',
    helpOrder: 40,
    metricKey: 'Fluff/Bloat Penalty',
    excerpt: 'How filler words and vague language dilute your key messages for AI systems.',
    content: `
<h2>What it measures</h2>
<p>This metric measures the percentage of your content made up of <strong>filler words</strong> — excessive stopwords, vague adjectives like "very" and "really", and unnecessary adverbs that dilute your key messages.</p>

<h2>Why it matters for AI</h2>
<p>AI systems extract meaning from your text, and filler words add noise without adding information. Content with lower bloat gives AI a cleaner signal — it can identify your key claims faster and with more confidence. High-bloat content makes it harder for AI to determine what your page is actually about.</p>

<table>
<thead><tr><th>Filler words</th><th>Score</th><th>What it signals</th></tr></thead>
<tbody>
<tr><td>Up to 10% of words</td><td>7–10 (Good)</td><td>Clean, focused writing</td></tr>
<tr><td>10–20%</td><td>3–7 (Average)</td><td>Moderate bloat — could be tighter</td></tr>
<tr><td>Over 20%</td><td>1–3 (Poor)</td><td>Heavy filler diluting key messages</td></tr>
</tbody>
</table>

<h2>How to improve</h2>
<ol>
<li><strong>Cut unnecessary qualifiers</strong> — Remove "very", "really", "extremely", "quite", and "basically" unless they add real meaning</li>
<li><strong>Replace vague descriptions with specific data</strong> — "a significant increase" → "a 34% increase"</li>
<li><strong>Break long sentences into shorter ones</strong> — Shorter sentences naturally have less filler</li>
<li><strong>Read your content aloud</strong> — Filler words become obvious when you hear them</li>
</ol>

<div class="tip">
<h3>💡 Quick win</h3>
<p>Search your text for "very", "really", and "just" — delete every instance that doesn't change the meaning of the sentence.</p>
</div>`,
  },

  {
    title: 'Links to Sources: Backing Up Claims with Citations',
    slug: 'outbound-citation-density',
    helpCategory: 'trust-authority',
    helpOrder: 20,
    metricKey: 'Outbound Citation Density',
    excerpt: 'Why linking to external sources makes AI more likely to trust and cite your content.',
    content: `
<h2>What it measures</h2>
<p>This metric measures how many <strong>external links your main content body</strong> carries for every 1,000 words: links that cite sources, research, or authoritative references. Links in the navigation and footer do not count.</p>

<h2>Why it matters for AI</h2>
<p>Outbound citations signal to AI that your content is well-researched and connected to the broader knowledge ecosystem. Pages that cite their sources are seen as more trustworthy and authoritative. When GPTBot or ClaudeBot encounters a claim backed by a link to a published study, it has much higher confidence in citing your page as a source.</p>

<table>
<thead><tr><th>Links per 1,000 words (articles)</th><th>Score</th><th>AI perception</th></tr></thead>
<tbody>
<tr><td>Under 0.5</td><td>1–3 (Poor)</td><td>Claims appear unsupported</td></tr>
<tr><td>0.5–2</td><td>3–7 (Average)</td><td>Some evidence, but could be stronger</td></tr>
<tr><td>2 or more</td><td>7–10 (Good)</td><td>Well-researched, trustworthy</td></tr>
</tbody>
</table>
<p>Pages that are not articles, such as product and landing pages, are held to a lower bar: no links scores 3, and about 5 per 1,000 words scores 7.</p>

<h2>How to improve</h2>
<ol>
<li><strong>Link to original sources</strong> — When citing statistics, link to the actual study or report</li>
<li><strong>Reference published research</strong> — Academic papers, industry reports, and official documentation add authority</li>
<li><strong>Cite authoritative industry sources</strong> — Link to recognised organisations and well-known publications</li>
</ol>

<div class="tip">
<h3>💡 Quick win</h3>
<p>For every statistic or claim in your article, add a hyperlink to the original source.</p>
</div>`,
  },

  {
    title: 'Topic Focus: Does Your Content Deliver on Its Title?',
    slug: 'semantic-cohesion',
    helpCategory: 'content-substance',
    helpOrder: 60,
    metricKey: 'Semantic Cohesion',
    excerpt: 'How well your body content aligns with what your title and headings promise.',
    content: `
<h2>What it measures</h2>
<p>Topic Focus (technically, semantic cohesion) measures the <strong>alignment between your page title/headings and the actual body content</strong>. It uses vector similarity to check whether the content delivers on what the title promises.</p>

<h2>Why it matters for AI</h2>
<p>AI uses this alignment to determine whether it can confidently cite your page for a specific topic. If your title says "10 Tips for Better SEO" but the content wanders into unrelated areas, AI loses confidence. High cohesion means the AI can match your page to user queries with certainty.</p>

<table>
<thead><tr><th>Score</th><th>Rating</th><th>Meaning</th></tr></thead>
<tbody>
<tr><td>&lt; 4/10</td><td>Low</td><td>Content drifts significantly from the title's promise</td></tr>
<tr><td>4–8/10</td><td>Average</td><td>Mostly on-topic with some tangential sections</td></tr>
<tr><td>≥ 8/10</td><td>Good</td><td>Excellent title-to-content alignment</td></tr>
</tbody>
</table>

<h2>How to improve</h2>
<ol>
<li><strong>Ensure every section relates to the main topic</strong> — If a paragraph doesn't support the title's promise, cut it or move it to a different page</li>
<li><strong>Make your title accurately reflect the article's scope</strong> — Don't promise "Ultimate Guide" and deliver a thin overview</li>
<li><strong>Remove tangential content</strong> — Side topics dilute cohesion even if they're interesting</li>
</ol>

<div class="tip">
<h3>💡 Quick win</h3>
<p>Read your title, then read each section heading. If any heading feels off-topic, either refocus it or remove it.</p>
</div>`,
  },

  {
    title: 'Heading Structure: Organising Headings for AI Parsing',
    slug: 'dom-heading-cleanliness',
    helpCategory: 'content-structure',
    helpOrder: 20,
    metricKey: 'DOM Heading Cleanliness',
    excerpt: 'Why proper H1→H2→H3 hierarchy helps AI understand and cite your content.',
    content: `
<h2>What it measures</h2>
<p>This metric checks whether your HTML heading structure follows a <strong>clean hierarchy</strong> — a single H1 tag, followed by H2 sections, with H3 subsections nested properly, without skips or duplicates.</p>

<h2>Why it matters for AI</h2>
<p>AI crawlers use heading hierarchy to understand your content's outline and determine what each section covers. When GPTBot or ClaudeBot reads your page, it builds a mental model of the content structure from headings. Skipping levels (H1→H3) or having duplicate headings confuses this model and reduces citation confidence.</p>

<table>
<thead><tr><th>Issue</th><th>Impact</th><th>Example</th></tr></thead>
<tbody>
<tr><td>No H1 tag</td><td>Severe</td><td>AI can't determine the page's main topic</td></tr>
<tr><td>Multiple H1 tags</td><td>Moderate</td><td>AI sees competing "main topics"</td></tr>
<tr><td>Hierarchy skip</td><td>Moderate</td><td>H1→H3 (missing H2) breaks the outline</td></tr>
<tr><td>Duplicate headings</td><td>Minor</td><td>Repeated headings create ambiguity</td></tr>
</tbody>
</table>

<h2>How to improve</h2>
<ol>
<li><strong>Use exactly one H1 tag</strong> — This should be your page's main title</li>
<li><strong>Follow H1→H2→H3 order</strong> — Never skip from H1 directly to H3</li>
<li><strong>Make each heading unique</strong> — Duplicate headings confuse AI parsers</li>
<li><strong>Use headings for structure, not styling</strong> — Don't use H3 for visual size; use CSS instead</li>
</ol>

<div class="tip">
<h3>💡 Quick win</h3>
<p>Install a browser extension like "HeadingsMap" to visualise your heading hierarchy — issues become immediately obvious.</p>
</div>`,
  },

  {
    title: 'Tables and Lists: Structured Content AI Can Extract',
    slug: 'table-list-density',
    helpCategory: 'content-structure',
    helpOrder: 30,
    metricKey: 'Table/List Density',
    excerpt: 'How tables and lists make your content easier for AI to parse and cite.',
    content: `
<h2>What it measures</h2>
<p>This metric measures what percentage of your content is organized inside <strong>HTML tables, ordered lists, unordered lists, and definition lists</strong>.</p>

<h2>Why it matters for AI</h2>
<p>AI systems love structured content because it's easy to parse and extract into direct answers. When a user asks "what are the steps to..." or "compare X vs Y", AI looks for content already organized in lists or tables. Pages with this structure are significantly more likely to be featured in AI-generated responses.</p>

<table>
<thead><tr><th>Density</th><th>Score</th><th>AI impact</th></tr></thead>
<tbody>
<tr><td>&lt; 5%</td><td>Low</td><td>AI has to extract structure from prose — harder and less accurate</td></tr>
<tr><td>5–10%</td><td>Average</td><td>Some structured content but room for more</td></tr>
<tr><td>≥ 10%</td><td>Good</td><td>Easy for AI to extract data and comparisons</td></tr>
</tbody>
</table>

<h2>How to improve</h2>
<ol>
<li><strong>Convert comparisons into HTML tables</strong> — Any "X vs Y" content benefits from a table</li>
<li><strong>Use ordered lists for processes</strong> — Step-by-step instructions should be &lt;ol&gt; lists</li>
<li><strong>Add summary tables</strong> — For data-heavy sections, add a comparison or summary table</li>
<li><strong>Use unordered lists for features/benefits</strong> — Key points and feature lists should be &lt;ul&gt; lists</li>
</ol>

<div class="tip">
<h3>💡 Quick win</h3>
<p>Find your longest paragraph that lists multiple items and convert it into a proper HTML list.</p>
</div>`,
  },

  {
    title: "Schema Markup (JSON-LD): Speaking AI's Language",
    slug: 'json-ld-schema',
    helpCategory: 'machine-readable',
    helpOrder: 20,
    metricKey: 'JSON-LD Schema',
    excerpt: 'How structured data markup helps AI understand your content with confidence.',
    content: `
<h2>What it measures</h2>
<p>This metric checks whether your page includes <strong>JSON-LD structured data</strong> — machine-readable markup that explicitly tells AI what your content is about, who wrote it, when it was published, and what type of content it is (Article, Product, FAQ, etc.).</p>

<h2>Why it matters for AI</h2>
<p>Structured data is like adding name tags to your content. Without it, AI has to <em>guess</em> what "Jane Smith — CEO, Acme Corp" means. With JSON-LD, you're explicitly telling AI: "Jane Smith is the author, she's a CEO, and she works at Acme Corp." This eliminates guesswork and gives AI high-confidence metadata.</p>

<table>
<thead><tr><th>Without structured data</th><th>With structured data (JSON-LD)</th></tr></thead>
<tbody>
<tr><td>AI sees text. Guesses context.</td><td>AI knows exact types, roles, and relationships.</td></tr>
<tr><td>"Jane Smith" — person? brand? product?</td><td>Person → name: "Jane Smith", jobTitle: "CEO"</td></tr>
<tr><td>Date ambiguous: US or EU format?</td><td>ISO 8601: "2024-03-01T10:00:00Z"</td></tr>
<tr><td>Page type unknown</td><td>@type: "Article" — clear content classification</td></tr>
</tbody>
</table>

<h2>How to improve</h2>
<ol>
<li><strong>Add Article or WebPage JSON-LD</strong> — Include author, datePublished, dateModified, and headline</li>
<li><strong>Use Google's Rich Results Test</strong> — Validate your markup at <code>search.google.com/test/rich-results</code></li>
<li><strong>Include key properties</strong> — author (Person), publisher (Organization), image, and description</li>
<li><strong>Add FAQ schema for Q&A content</strong> — If your page answers common questions, add FAQPage schema</li>
</ol>

<div class="tip">
<h3>💡 Quick win</h3>
<p>Add a basic Article schema with headline, author, datePublished, and dateModified — this covers the most important signals.</p>
</div>`,
  },

  {
    title: 'Metadata Quality: Giving AI Context Before It Reads Your Content',
    slug: 'metadata-quality',
    helpCategory: 'machine-readable',
    helpOrder: 30,
    metricKey: 'Metadata Quality',
    excerpt: 'How meta descriptions, OG tags, and semantic HTML help AI understand your page.',
    content: `
<h2>What it measures</h2>
<p>This metric evaluates the completeness of your page's <strong>metadata</strong> — meta description, Open Graph tags (og:title, og:description, og:image), Twitter cards, canonical URL, and semantic HTML5 elements.</p>

<h2>Why it matters for AI</h2>
<p>Complete metadata helps AI understand your content's purpose and context before reading the body. It's like a cover letter for your page — AI uses it to quickly assess relevance. Missing or incomplete metadata means AI has to guess, reducing its confidence in citing your page.</p>

<table>
<thead><tr><th>Tag</th><th>Purpose</th><th>Impact if missing</th></tr></thead>
<tbody>
<tr><td>Meta description</td><td>Page summary for search/AI</td><td>AI generates its own (often worse) summary</td></tr>
<tr><td>og:title</td><td>Page title for sharing/AI</td><td>Fallback to &lt;title&gt; tag (usually fine)</td></tr>
<tr><td>og:description</td><td>Rich preview description</td><td>No social preview context</td></tr>
<tr><td>og:image</td><td>Visual context for the page</td><td>No visual preview</td></tr>
<tr><td>Canonical URL</td><td>Avoid duplicate content</td><td>AI may index multiple URLs for same content</td></tr>
</tbody>
</table>

<h2>How to improve</h2>
<ol>
<li><strong>Add a meta description</strong> — 120–160 characters, summarising what the page covers</li>
<li><strong>Include all 5 OG tags</strong> — og:title, og:description, og:image, og:url, og:type</li>
<li><strong>Add a canonical URL</strong> — Prevents duplicate content confusion</li>
<li><strong>Use semantic HTML5 elements</strong> — &lt;article&gt;, &lt;main&gt;, &lt;section&gt;, &lt;time&gt;</li>
</ol>

<div class="tip">
<h3>💡 Quick win</h3>
<p>Add a 150-character meta description that clearly states what this page teaches. AI uses it as a quick relevance check.</p>
</div>`,
  },

  {
    title: "Metadata Freshness: How AI Judges Your Content's Recency",
    slug: 'metadata-freshness',
    helpCategory: 'freshness',
    helpOrder: 30,
    metricKey: 'Metadata Freshness',
    excerpt: 'Why publication and modification dates matter for AI citation preference.',
    content: `<h2>What it measures</h2>
<p>This metric evaluates the <strong>publication or last-modified date</strong> found in your page's metadata — including meta tags, JSON-LD structured data, and Open Graph article timestamps.</p>

<h2>Why it matters for AI</h2>
<p>AI systems use dates to determine content recency and decide whether to cite your page for time-sensitive queries. A page about "best AI tools in 2021" will be deprioritised in favour of a 2024 version. Missing dates are worse than old dates — at least old dates give AI something to work with.</p>

<table>
<thead><tr><th>Last updated</th><th>Score</th><th>AI treatment</th></tr></thead>
<tbody>
<tr><td>Within 90 days</td><td>7.5–10/10</td><td>Actively preferred for current topics</td></tr>
<tr><td>90–365 days</td><td>0–7.5/10</td><td>Score declines linearly over the year</td></tr>
<tr><td>&gt; 365 days</td><td>0/10</td><td>Score bottoms out for content over a year old</td></tr>
<tr><td>No date found</td><td>5/10 (neutral)</td><td>AI cannot assess freshness — score defaults to midpoint</td></tr>
</tbody>
</table>

<h2>How to improve</h2>
<ol>
<li><strong>Add article:published_time OG meta tag</strong> — &lt;meta property="article:published_time" content="2024-03-01T10:00:00Z" /&gt;</li>
<li><strong>Add article:modified_time OG meta tag</strong> — Update this every time you revise the content</li>
<li><strong>Include datePublished and dateModified in JSON-LD</strong> — The most reliable way for AI to read dates</li>
<li><strong>Regularly review and update content</strong> — Even minor updates reset the "modified" date</li>
</ol>

<div class="tip">
<h3>💡 Quick win</h3>
<p>If we couldn't detect a date on your page, adding a visible "Published: March 2024" with a proper HTML &lt;time&gt; tag is one of the quickest improvements.</p>
</div>`,
  },

  {
    title: 'Temporal Word Density: Anchoring Content in Time',
    slug: 'temporal-word-density',
    helpCategory: 'freshness',
    helpOrder: 40,
    metricKey: 'Temporal Word Density',
    excerpt:
      "How references to dates, years, and time words help AI assess your content's relevance.",
    content: `
<h2>What it measures</h2>
<p>This metric counts <strong>temporal references</strong> in your content — mentions of specific years, months, dates, and time-related words like "recently", "this year", or "2024".</p>

<h2>Why it matters for AI</h2>
<p>Temporal references help AI assess whether your content discusses current information or outdated topics. Pages with frequent time markers signal active, up-to-date coverage. When someone asks AI "What's the best approach to X in 2024?", it prefers pages that actually mention 2024.</p>

<table>
<thead><tr><th>References</th><th>Score</th><th>Impact</th></tr></thead>
<tbody>
<tr><td>0</td><td>Poor</td><td>AI can't tell when this information applies</td></tr>
<tr><td>1–2</td><td>Average</td><td>Some time context but could be stronger</td></tr>
<tr><td>≥ 3</td><td>Good</td><td>Good temporal anchoring</td></tr>
</tbody>
</table>

<h2>How to improve</h2>
<ol>
<li><strong>Reference specific dates when citing statistics</strong> — "In 2024, 87% of..." rather than "studies show..."</li>
<li><strong>Mention the current year for trends</strong> — "The 2024 landscape..." signals current coverage</li>
<li><strong>Use time-anchoring phrases</strong> — "As of March 2024..." or "Updated for Q1 2024"</li>
</ol>

<div class="tip">
<h3>💡 Quick win</h3>
<p>Add "Updated for [current year]" near the top of your article and reference specific dates for your key statistics.</p>
</div>`,
  },

  {
    title: 'Content Repetition: Vocabulary Variety for AI Trust',
    slug: 'lexical-diversity-ttr',
    helpCategory: 'content-substance',
    helpOrder: 50,
    metricKey: 'Lexical Diversity (TTR)',
    excerpt: 'How varied wording signals original, high-quality content to AI systems.',
    content: `
<h2>What it measures</h2>
<p>This metric measures how much <strong>new wording</strong> your page brings as it goes. It reads the share of distinct words inside every rolling 100-word window and averages the result — a moving-average type-token ratio.</p>
<p>The rolling window matters. A plain "unique words ÷ total words" ratio falls off steeply as a page gets longer: a 60-word stub scores about 85% and a 3,000-word article about 25%, on writing of identical quality. Scored directly, that ratio would pass every thin page and fail every real article. The rolling window removes the length effect, so a long guide and a short one are judged on the same scale.</p>
<p>On top of that, sentences repeated near-verbatim elsewhere on the page subtract from the score, up to 4 points. Pages under 100 words are too short for a rolling window, so they are compared against the unique-word share pages of that length normally reach; under 40 words the metric stays neutral.</p>

<h2>Why it matters for AI</h2>
<p>AI systems use vocabulary variety as a quality signal to distinguish human-quality content from thin, repetitive pages. Content that keeps adding new language is perceived as more natural and authoritative. Heavily recycled wording often indicates keyword stuffing, boilerplate templates or auto-generated content, which AI deprioritises.</p>

<table>
<thead><tr><th>Varied wording</th><th>Score</th><th>What it signals</th></tr></thead>
<tbody>
<tr><td>&lt; 55%</td><td>Low</td><td>Heavily recycled wording — reads as templated or auto-generated</td></tr>
<tr><td>55–70%</td><td>Average</td><td>Typical for directory, category and listing pages</td></tr>
<tr><td>≥ 70%</td><td>Good</td><td>Varied wording — natural, original writing</td></tr>
</tbody>
</table>

<h2>How to improve</h2>
<ol>
<li><strong>Use synonyms</strong> — Avoid repeating the same terms; vary your word choices</li>
<li><strong>Write naturally</strong> — Focus on communicating ideas rather than optimising for keyword density</li>
<li><strong>Vary sentence structure</strong> — Mix short punchy sentences with longer explanatory ones</li>
</ol>

<div class="tip">
<h3>💡 Quick win</h3>
<p>Search your text for your three most-repeated non-common words. Replace at least half of their occurrences with synonyms.</p>
</div>`,
  },

  {
    title: 'Tone Analysis: Matching Your Voice to Your Audience',
    slug: 'tone-analysis',
    helpCategory: 'content-substance',
    helpOrder: 80,
    metricKey: 'Tone Analysis',
    excerpt: 'How AI evaluates whether your writing tone matches your target audience.',
    content: `
<h2>What it measures</h2>
<p>Tone Analysis evaluates whether your <strong>writing tone and style</strong> match the expectations of your target audience and content type. It assesses formality, clarity, warmth, and professionalism.</p>

<h2>Why it matters for AI</h2>
<p>AI evaluates tone as a quality signal. A B2B whitepaper with casual slang may confuse AI about the content's authority. Conversely, overly academic language on a consumer blog reduces accessibility. Matched tone increases AI's confidence in citing your content for the right audience.</p>

<h2>How to improve</h2>
<ol>
<li><strong>Know your audience</strong> — Technical content should be precise; consumer content should be conversational</li>
<li><strong>Be consistent</strong> — Don't mix very formal and very casual tones within the same piece</li>
<li><strong>Match the content type</strong> — Guides should be instructional, opinion pieces should be authoritative</li>
<li><strong>Read it aloud</strong> — Does it sound like someone your audience would trust?</li>
</ol>

<div class="tip">
<h3>💡 Quick win</h3>
<p>Pick three sentences that feel tonally "off" and rewrite them to match the rest of the article's voice.</p>
</div>`,
  },
];

// ── Category-Level Articles ────────────────────────────────────────────────

const categoryArticles: SeedArticle[] = [
  {
    title: 'Information Density: How Much Useful Information Your Content Packs',
    slug: 'information-density-category',
    helpCategory: 'content-substance',
    helpOrder: 10,
    metricKey: 'Density',
    excerpt: 'Why information density determines whether AI quotes your content or skips it.',
    content: `
<h2>What it measures</h2>
<p>Information Density measures the ratio of <strong>meaningful content</strong> (named entities, facts, numbers, specific claims) to total word count. It's the category score combining Entity-to-Token Ratio and Fluff/Bloat Penalty.</p>

<h2>Why it matters for AI</h2>
<p>AI systems prefer content that is packed with concrete, citable information rather than vague generalities. Pages with higher density are more likely to be quoted in AI-generated answers because they provide specific data points AI can reference confidently.</p>

<h2>How to improve</h2>
<ol>
<li><strong>Replace filler phrases with concrete facts</strong> — Every sentence should earn its place</li>
<li><strong>Add statistics with sources</strong> — Numbers are the currency of AI citations</li>
<li><strong>Name specific people, companies, and products</strong> — Generic references get skipped</li>
<li><strong>Include dates and numbers wherever relevant</strong> — Temporal anchoring adds density</li>
</ol>

<div class="tip">
<h3>💡 Quick win</h3>
<p>For every claim you make, ask: "Could AI quote this sentence with confidence?" If not, add specifics.</p>
</div>`,
  },

  {
    title: 'Factuality: Evidence and Citations AI Can Trust',
    slug: 'factuality-category',
    helpCategory: 'trust-authority',
    helpOrder: 10,
    metricKey: 'Factuality',
    excerpt: 'How evidence and citations prove your claims are trustworthy to AI systems.',
    content: `
<h2>What it measures</h2>
<p>Factuality measures how well your content <strong>backs up its claims with verifiable evidence</strong>. It combines outbound citation density and semantic cohesion — are your claims supported, and does your content stay on topic?</p>

<h2>Why it matters for AI</h2>
<p>AI search engines strongly prefer content that cites sources, includes statistics, and links to authoritative references. Pages with outbound citations to credible sources signal that your content is well-researched and trustworthy.</p>

<h2>How to improve</h2>
<ol>
<li><strong>Add links to your sources</strong> — Every statistic should link to its origin</li>
<li><strong>Include specific statistics with attribution</strong> — "According to Gartner (2024)..."</li>
<li><strong>Use blockquotes for expert quotes</strong> — Attributed quotes carry extra weight</li>
<li><strong>Reference published studies or reports</strong> — Primary sources beat secondary coverage</li>
</ol>

<div class="tip">
<h3>💡 Quick win</h3>
<p>Add at least 3 outbound links to authoritative sources in your article body.</p>
</div>`,
  },

  {
    title: 'Content Structure: Organising Your Page for AI Parsing',
    slug: 'content-structure-category',
    helpCategory: 'content-structure',
    helpOrder: 10,
    metricKey: 'Structure',
    excerpt: 'How headings, lists, tables, and structured data help AI navigate your content.',
    content: `<h2>What it measures</h2>
<p>Structure measures how well your page is organized using <strong>HTML semantic elements</strong> — headings, lists, tables, and structured data markup. It combines DOM Heading Cleanliness (40%), Table/List Density (35%), and JSON-LD Schema (25%).</p>

<h2>Why it matters for AI</h2>
<p>AI crawlers rely on proper heading hierarchy (H1→H2→H3) to understand your content's outline, and they extract tables and lists as structured data. Good structure makes your content easier for AI to parse, index, and cite specific sections.</p>

<h2>How to improve</h2>
<ol>
<li><strong>Ensure a clean heading hierarchy</strong> — H1→H2→H3 without skips</li>
<li><strong>Add structured data (JSON-LD)</strong> — Article schema with author, dates, and headline</li>
<li><strong>Use tables for comparative data</strong> — AI extracts tables into structured answers</li>
<li><strong>Include lists for step-by-step content</strong> — Ordered lists for processes, unordered for features</li>
</ol>

<div class="tip">
<h3>💡 Quick win</h3>
<p>Add a JSON-LD Article schema with headline, author, datePublished, and dateModified.</p>
</div>`,
  },

  {
    title: 'Freshness Score: Why AI Prefers Up-to-Date Pages',
    slug: 'freshness-category-help',
    helpCategory: 'freshness',
    helpOrder: 10,
    metricKey: 'Freshness',
    excerpt: 'How content recency affects whether AI trusts and cites your page.',
    content: `<h2>What it measures</h2>
<p>Freshness measures how recently your content was <strong>published or last updated</strong>, plus how many temporal references appear in the text. The score is based on the most recent date found in your metadata, with a small bonus (up to +1 point) for temporal references in the text such as specific years and dates.</p>

<h2>Why it matters for AI</h2>
<p>AI systems increasingly prefer fresh content, especially for topics that change over time. A page about "best AI tools" from 2021 will be skipped in favour of a 2024 update. Clear publication dates and recent updates signal to AI that your information is current and reliable.</p>

<p><strong>Note:</strong> The Freshness category is excluded from scoring for page types where recency is not meaningful — including homepages, landing pages, product pages, category pages, FAQ pages, contact pages, checkout pages, and several others. When excluded, its weight is redistributed to the remaining categories.</p>

<table>
<thead><tr><th>Last updated</th><th>Score</th><th>AI treatment</th></tr></thead>
<tbody>
<tr><td>Within 30 days</td><td>~9/10</td><td>Actively preferred for current topics</td></tr>
<tr><td>1–3 months</td><td>7.5–9/10</td><td>Still current for most topics</td></tr>
<tr><td>3–6 months</td><td>5–7.5/10</td><td>Acceptable for evergreen topics</td></tr>
<tr><td>6–12 months</td><td>0–5/10</td><td>May be deprioritised</td></tr>
<tr><td>&gt; 1 year</td><td>0/10</td><td>Score bottoms out — only temporal word bonus applies</td></tr>
<tr><td>No date found</td><td>5/10</td><td>Neutral — AI cannot assess freshness at all</td></tr>
</tbody>
</table>

<h2>How to improve</h2>
<ol>
<li><strong>Add date meta tags</strong> — article:published_time and article:modified_time</li>
<li><strong>Include dates in JSON-LD</strong> — datePublished and dateModified in Article schema</li>
<li><strong>Reference current dates in content</strong> — "As of 2024..." anchors your content in time</li>
<li><strong>Review and update regularly</strong> — Even minor updates reset the modified date</li>
</ol>

<div class="tip">
<h3>💡 Quick win</h3>
<p>Add a visible "Last updated: [date]" line with a proper HTML &lt;time&gt; tag.</p>
</div>`,
  },

  {
    title: 'Content Uniqueness: Standing Out in the AI Knowledge Base',
    slug: 'content-uniqueness-category',
    helpCategory: 'content-substance',
    helpOrder: 70,
    metricKey: 'Uniqueness',
    excerpt: 'Why original content gets cited more by AI systems.',
    content: `
<h2>What it measures</h2>
<p>Uniqueness measures how <strong>original and distinctive</strong> your content is compared to other sources AI has already indexed. It assesses lexical diversity and writing originality.</p>

<h2>Why it matters for AI</h2>
<p>AI systems prefer to cite pages that offer novel perspectives, original research, or first-party data rather than content that rehashes what's already widely available. When multiple pages cover the same topic, AI will preferentially cite the one with unique insights.</p>

<h2>How to improve</h2>
<ol>
<li><strong>Add original research findings</strong> — Proprietary data is impossible to find elsewhere</li>
<li><strong>Include first-party case studies</strong> — Real examples from your work are unique by definition</li>
<li><strong>Share unique perspectives</strong> — Your expert opinion adds value AI can't find anywhere else</li>
<li><strong>Avoid paraphrasing existing content</strong> — Create, don't regurgitate</li>
</ol>

<div class="tip">
<h3>💡 Quick win</h3>
<p>Add one piece of original data, research finding, or case study that nobody else has published.</p>
</div>`,
  },
];

// ── Crawlability Metric Articles ───────────────────────────────────────────

const crawlabilityArticles: SeedArticle[] = [
  {
    title: 'JavaScript Rendering Gap: Can AI Crawlers See Your Content?',
    slug: 'ai-content-visibility',
    helpCategory: 'javascript-rendering',
    helpOrder: 10,
    metricKey: 'crawl-ai-content-visibility',
    excerpt: 'How JavaScript rendering affects what AI bots can see on your page.',
    content: `
<h2>What it measures</h2>
<p>JavaScript Rendering Gap checks whether your content is available in the <strong>raw HTML</strong> that AI crawlers download, or whether it requires JavaScript to render. Most AI bots (GPTBot, ClaudeBot, PerplexityBot) don't execute JavaScript — they only read what the server sends.</p>

<h2>Why it matters for AI</h2>
<p>About 80% of AI crawl traffic comes from bots that <strong>don't execute JavaScript</strong>. If your site is built with React, Vue, Angular, or another JS framework without server-side rendering, your content may be completely invisible to these crawlers. Only deep crawlers like Googlebot run a headless browser.</p>

<table>
<thead><tr><th>Crawler</th><th>Used by</th><th>Reads JS?</th></tr></thead>
<tbody>
<tr><td>GPTBot</td><td>ChatGPT / OpenAI</td><td>❌ No</td></tr>
<tr><td>ClaudeBot</td><td>Claude / Anthropic</td><td>❌ No</td></tr>
<tr><td>PerplexityBot</td><td>Perplexity</td><td>❌ No</td></tr>
<tr><td>Googlebot</td><td>Google AI / Gemini</td><td>✅ Yes</td></tr>
<tr><td>Bingbot</td><td>Copilot / Bing</td><td>✅ Yes</td></tr>
</tbody>
</table>

<h2>How to improve</h2>
<ol>
<li><strong>Enable Server-Side Rendering (SSR)</strong> — Your framework (Next.js, Nuxt, SvelteKit) likely supports this out of the box</li>
<li><strong>Use pre-rendering services</strong> — Services like Prerender.io generate static HTML snapshots for crawlers</li>
<li><strong>Test without JavaScript</strong> — Disable JS in your browser to see what AI bots actually get</li>
<li><strong>Consider static site generation (SSG)</strong> — For content that doesn't change often, SSG is the most crawler-friendly option</li>
</ol>

<div class="tip">
<h3>💡 Quick win</h3>
<p>Disable JavaScript in your browser and reload your page. If the main content disappears, you have a visibility problem that needs SSR.</p>
</div>`,
  },

  {
    title: 'Extractable Content: How Much of Your Page AI Extractors Keep',
    slug: 'extractable-content',
    helpCategory: 'content-structure',
    helpOrder: 50,
    metricKey: 'crawl-extractable-content',
    excerpt:
      "How much of your page's main text survives the extraction step AI systems use to read the web, and how to fix markup that gets dropped.",
    content: `
<h2>What it measures</h2>
<p>Before an AI system learns from a page or quotes it, a text extractor strips the page down to what it judges to be the main content. Navigation, footers and ads go. Sometimes the content goes with them.</p>
<p>This check runs the same kind of extractor on your page. It's trafilatura, the tool large AI training datasets such as FineWeb were built with. It then compares what the extractor keeps with your page's main text: everything on the page except the header, navigation, footer, sidebars, forms and cookie banners. The result is the share of your main text that survives.</p>

<h2>Why it matters for AI</h2>
<p>Extractors are tuned for articles. They look for paragraphs inside a recognizable content container, and they often skip layouts built from repeated blocks: topic and product cards, listicle entries, image captions. On one top-10 list we tested, the extractor kept the 115-word introduction and dropped all ten reviews, about 1,200 words. Text that doesn't make it through extraction can't be learned from or quoted, however good it is.</p>
<p>When extractors keep less than 20% of your main text, GenReady flags the page and scores your content on the full main text instead, so the content score reflects what you wrote. It also takes up to 10 points off the crawlability score, because most of what the page says never reaches these systems.</p>

<h2>How to improve</h2>
<ol>
<li>Put each item (a review, a card, a product) in its own <code>&lt;article&gt;</code> or <code>&lt;section&gt;</code> with a heading and real <code>&lt;p&gt;</code> paragraphs, all inside <code>&lt;main&gt;</code>.</li>
<li>Link a card's title instead of wrapping the whole card in one link. Extractors treat text that sits mostly inside links as navigation.</li>
<li>Give list and category pages a short written introduction that says what the page holds.</li>
<li>Re-run the analysis after a change and compare the "How AI sees your site" section, which shows exactly what the extractor kept.</li>
</ol>

<div class="tip">
<h3>💡 Quick win</h3>
<p>Open the "How AI sees your site" section of your report. Whatever you can see on your page but not there is the markup to restructure first.</p>
</div>`,
  },

  {
    title: "XML Sitemap: Your Site's Roadmap for AI Crawlers",
    slug: 'xml-sitemap-crawlability',
    helpCategory: 'crawlability',
    helpOrder: 40,
    metricKey: 'crawl-xml-sitemap',
    excerpt: 'Why a valid XML sitemap helps AI bots discover all your important content.',
    content: `
<h2>What it measures</h2>
<p>This check verifies whether your site has a <strong>valid, accessible XML sitemap</strong> — either at the default /sitemap.xml location or declared in your robots.txt file.</p>

<h2>Why it matters for AI</h2>
<p>An XML sitemap is a roadmap that tells AI crawlers about every important page on your site. Without it, crawlers have to discover pages by following links — which means they may miss pages that aren't well-linked. GPTBot, ClaudeBot, and PerplexityBot all check for sitemaps to ensure comprehensive coverage.</p>

<h2>How to improve</h2>
<ol>
<li><strong>Create an XML sitemap</strong> — List all important pages with their last-modified dates</li>
<li><strong>Submit to Google Search Console</strong> — This also helps AI crawlers that piggyback on Google's index</li>
<li><strong>Keep it updated</strong> — Add new pages and remove deleted ones automatically</li>
<li><strong>Declare it in robots.txt</strong> — Add <code>Sitemap: https://yoursite.com/sitemap.xml</code> to your robots.txt</li>
</ol>

<div class="tip">
<h3>💡 Quick win</h3>
<p>Most CMS platforms (WordPress, Ghost, etc.) generate sitemaps automatically — check if yours is already at /sitemap.xml.</p>
</div>`,
  },

  {
    title: 'Bot Access Rules: Which AI Crawlers Your robots.txt Lets In',
    slug: 'bot-access-rules',
    helpCategory: 'crawlability',
    helpOrder: 10,
    metricKey: 'crawl-bot-access-rules',
    excerpt:
      'How robots.txt decides which AI bots can reach your content, and why llms.txt has nothing to do with it.',
    content: `
<h2>What it measures</h2>
<p>This check reads your <strong>robots.txt</strong> and works out which AI crawlers can reach your content. It evaluates the file the way a crawler does, following RFC 9309: per-agent groups, Allow overrides, longest-prefix matching, and wildcards. It then reports which AI search bots, such as OAI-SearchBot, PerplexityBot and Claude-SearchBot, cannot read the page. It lists blocked training bots, such as GPTBot, as information.</p>

<h2>Why it matters for AI</h2>
<p>robots.txt is how you tell crawlers what they may fetch. Block an AI agent, whether by naming it or with a blanket "Disallow: /" under "User-agent: *", and it skips your content. Nothing you do to the page itself changes that.</p>

<table>
<thead><tr><th>Status</th><th>Meaning</th><th>Impact</th></tr></thead>
<tbody>
<tr><td>All agents allowed</td><td>No rule in robots.txt blocks a known AI crawler</td><td>AI crawlers can reach your content</td></tr>
<tr><td>Only training bots blocked</td><td>robots.txt keeps bots such as GPTBot or ClaudeBot out</td><td>This is your choice. AI search can still cite you, and the score does not change</td></tr>
<tr><td>Some search bots blocked (for example, 3 of 6)</td><td>Some of the AI search bots we check are disallowed</td><td>Those bots skip your page. Crawlability is capped at 50</td></tr>
<tr><td>Every AI search bot blocked (6 of 6)</td><td>Every AI search bot we check is disallowed, even though search engines are still allowed</td><td>AI search cannot read the page. Crawlability is capped at 10</td></tr>
<tr><td>All crawlers blocked</td><td>A blanket Disallow: / under User-agent: * with no exceptions for AI bots</td><td>No crawler reads the page. Crawlability is capped at 10</td></tr>
</tbody>
</table>

<h2>robots.txt and llms.txt do different jobs</h2>
<p>These two get conflated constantly, so to be plain about it: <strong>llms.txt has no blocking semantics</strong>. It cannot allow or deny a crawler, and no version of the spec has suggested it could. It is a curated index of what is worth reading, used once an agent already has access.</p>
<p>Access is robots.txt. Curation is llms.txt. We grade llms.txt as its own metric.</p>

<h2>How to improve</h2>
<ol>
<li><strong>Read your robots.txt</strong> - visit yoursite.com/robots.txt and look at every Disallow rule</li>
<li><strong>Remove a blanket Disallow: /</strong> - under User-agent: * it blocks everything, AI crawlers included</li>
<li><strong>Let the AI search bots in</strong> - they are OAI-SearchBot, ChatGPT-User, PerplexityBot, Perplexity-User, Claude-SearchBot and Claude-User</li>
<li><strong>Decide about training bots deliberately</strong> - a block of GPTBot or ClaudeBot is your choice, but many sites inherit these rules from a plugin default without ever choosing them</li>
<li><strong>Block paths, not domains</strong> - disallow the directories you want kept out rather than the whole site</li>
</ol>

<div class="tip">
<h3>💡 Quick win</h3>
<p>Open yoursite.com/robots.txt now and search for "Disallow: /" under "User-agent: *". That single line, if it is there, is why AI assistants never quote you.</p>
</div>`,
  },

  {
    title: 'llms.txt: The Curated Index AI Agents Read First',
    slug: 'llms-txt-file',
    helpCategory: 'machine-readable',
    helpOrder: 10,
    metricKey: 'llm_txt',
    excerpt:
      'How we grade your llms.txt against the llmstxt.org spec, and how to write one agents can actually use.',
    content: `
<h2>What it measures</h2>
<p>This check grades your <strong>llms.txt</strong> against the specification at llmstxt.org. It is not a presence check. We fetch the file, parse it, and score how well an AI agent could actually use it: whether it has the required heading, whether it summarises your site, whether the links use the parseable list format the spec defines, and whether those links lead to content that is cheap for a model to read.</p>

<h2>What llms.txt is, and what it is not</h2>
<p>llms.txt is a curated index of your site, written for language models. An agent that needs to answer a question about your product reads it, picks the relevant links, and fetches those.</p>
<p>It is not an access-control file. It has no blocking directives and never has, in either version of the spec. Controlling which crawlers reach your content is the job of robots.txt. The two answer different questions: robots.txt says what a crawler may fetch, llms.txt says what is worth fetching.</p>

<h2>The structure the spec defines</h2>
<p>The spec fixes the order, and that is what makes the file parseable:</p>
<ol>
<li>An <strong>H1</strong> with your site or project name. This is the only required section.</li>
<li>A <strong>blockquote</strong> holding a short summary, carrying the context an agent needs to read the rest.</li>
<li>Optional prose. Any markdown except headings.</li>
<li>Optional <strong>H2 sections</strong> containing file lists.</li>
</ol>
<p>Each file list is a markdown list. Each entry is a link, optionally followed by a colon and a short description:</p>
<pre><code># Acme Widgets

&gt; Acme sells industrial widgets and publishes a full API reference.

## Docs

- [Quick start](https://acme.com/docs/start.md): Install and make your first call
- [API reference](https://acme.com/docs/api.md): Every endpoint, with examples

## Optional

- [Changelog](https://acme.com/changelog.md): Release history back to 2019
</code></pre>
<p>That "Optional" heading is a convention for secondary links. In v1 it told context-expansion tools what to drop. v2 removed that machinery, so it now reads as a hint and nothing more.</p>

<h2>Point your links at markdown</h2>
<p>Version 2 of the spec, published in August 2026, made this the central expectation: links in your llms.txt should lead to content a model can read cheaply, not to HTML pages wrapped in navigation and scripts.</p>
<p>Serve a markdown version of each page at the same URL, either by appending <code>.md</code> (<code>page.html.md</code>) or by replacing the extension (<code>page.md</code>). v1 allowed only the first form; v2 allows both. For URLs with no filename, use <code>index.md</code> or <code>index.html.md</code>.</p>

<h2>Let agents find the file</h2>
<p>v2 added link relations so an agent does not have to guess. <code>rel="alternate" type="text/markdown"</code> points at a page's markdown version, and <code>rel="describedby"</code> points at the llms.txt covering that page. Either can be an HTML <code>&lt;link&gt;</code> element or an HTTP <code>Link:</code> response header:</p>
<pre><code>Link: &lt;/docs/page.html.md&gt;; rel="alternate"; type="text/markdown", &lt;/docs/llms.txt&gt;; rel="describedby"</code></pre>
<p>The header form also covers non-HTML files and can be set at your CDN without touching a single page. It matters because llms.txt does not have to sit at your root: a file at <code>/docs/llms.txt</code> covers everything under <code>/docs/</code>, and where several apply, agents use the most specific one.</p>

<h2>What the grades mean</h2>
<table>
<thead><tr><th>Grade</th><th>What it means</th><th>Score</th></tr></thead>
<tbody>
<tr><td>No file</td><td>Nothing at /llms.txt, and nothing declared through rel="describedby"</td><td>0 of 4</td></tr>
<tr><td>Does not follow the spec</td><td>No H1, or no file lists at all, so agents cannot parse it</td><td>1 of 4</td></tr>
<tr><td>Follows the spec</td><td>The structure is correct and parseable</td><td>3 of 4</td></tr>
<tr><td>Follows the spec, links to markdown</td><td>Every link described, and most point at markdown versions</td><td>4 of 4</td></tr>
</tbody>
</table>
<p>We check coverage separately: whether your homepage, landing pages and product pages appear in the file, and whether any listed page has stopped resolving. Links to other sites never count against you. The spec names them as a reason llms.txt beats sitemap.xml, which cannot reference anything off-domain.</p>

<h2>A note on llms-full.txt</h2>
<p>Some sites publish <code>llms-full.txt</code> next to llms.txt, holding full page text rather than links. It is a community convention and has never appeared in the spec. We report it when we find it and treat it as a bonus, never a requirement.</p>

<div class="tip">
<h3>💡 Quick win</h3>
<p>Take your ten most important pages and write an llms.txt with an H1, a one-line blockquote summary, and one H2 section listing them. Give every link a description after a colon. That is about twenty minutes of work and moves most sites from 0 to 3 out of 4.</p>
</div>`,
  },

  {
    title: 'HTTPS Security: The Trust Foundation for AI Crawlers',
    slug: 'https-security',
    helpCategory: 'crawlability',
    helpOrder: 60,
    metricKey: 'crawl-https-security',
    excerpt: 'Why HTTPS is a baseline trust requirement for AI systems to cite your content.',
    content: `
<h2>What it measures</h2>
<p>This check verifies whether your site uses <strong>HTTPS</strong> (secure HTTP) with a valid SSL/TLS certificate.</p>

<h2>Why it matters for AI</h2>
<p>HTTPS is a baseline trust signal for both users and AI systems. Sites without HTTPS are flagged as insecure, and AI crawlers may deprioritise or refuse to cite content from insecure sources. It's also a requirement for many modern web features that AI crawlers rely on.</p>

<h2>How to improve</h2>
<ol>
<li><strong>Install an SSL certificate</strong> — Free certificates are available from Let's Encrypt</li>
<li><strong>Redirect HTTP to HTTPS</strong> — Ensure all traffic is served securely</li>
<li><strong>Enable HSTS headers</strong> — Strict-Transport-Security tells browsers to always use HTTPS</li>
<li><strong>Check for mixed content</strong> — Ensure all resources (images, scripts) also load via HTTPS</li>
</ol>

<div class="tip">
<h3>💡 Quick win</h3>
<p>If you're not on HTTPS yet, most hosting providers offer one-click SSL setup — it takes minutes and removes a major AI trust barrier.</p>
</div>`,
  },

  {
    title: 'WAF & Bot Blocking: When Your Firewall Stops AI Crawlers',
    slug: 'waf-bot-blocking',
    helpCategory: 'crawlability',
    helpOrder: 20,
    metricKey: 'crawl-waf-bot-blocking',
    excerpt:
      'How Web Application Firewalls can accidentally block AI bots from reading your content.',
    content: `
<h2>What it measures</h2>
<p>This check detects whether a <strong>Web Application Firewall (WAF)</strong> — Cloudflare, Sucuri, AWS WAF, Akamai — is blocking AI crawlers from accessing your content. WAFs protect against attacks but can accidentally block legitimate AI bots.</p>

<h2>Why it matters for AI</h2>
<p>When a WAF blocks an AI crawler, it typically serves a CAPTCHA challenge or 403 Forbidden response. AI bots can't solve CAPTCHAs, so your content becomes completely invisible. This is one of the most common reasons otherwise well-optimised content never appears in AI-generated answers.</p>

<table>
<thead><tr><th>User agent</th><th>Used by</th></tr></thead>
<tbody>
<tr><td>OAI-SearchBot</td><td>ChatGPT search</td></tr>
<tr><td>ChatGPT-User</td><td>ChatGPT, when a person asks about a page</td></tr>
<tr><td>PerplexityBot</td><td>Perplexity search</td></tr>
<tr><td>Perplexity-User</td><td>Perplexity, when a person asks about a page</td></tr>
<tr><td>Claude-SearchBot</td><td>Claude search</td></tr>
<tr><td>Claude-User</td><td>Claude, when a person asks about a page</td></tr>
</tbody>
</table>

<p>These are the bots of AI search. Training bots such as GPTBot and ClaudeBot are a separate choice. You can block them and still be cited.</p>

<h2>How to improve</h2>
<ol>
<li><strong>Let verified bots pass</strong> - use the verified bot list of your firewall or CDN, or the IP addresses that the company of the bot publishes. Never let a bot pass by its name alone: anybody can send that name</li>
<li><strong>Check your CDN settings</strong> — Cloudflare's "Bot Fight Mode" can block legitimate AI bots</li>
<li><strong>Read the log of your firewall</strong> - it shows which verified crawlers were refused. A test with a bot name from your own computer proves little, because a good firewall refuses a false name</li>
</ol>

<div class="tip">
<h3>💡 Quick win</h3>
<p>In Cloudflare, open the rule that refuses the bots and add <code>and not cf.client.bot</code> to its expression. The rule then lets bots pass that <a href="https://developers.cloudflare.com/bots/concepts/bot/verified-bots/">Cloudflare has verified</a>, and it still stops a visitor that only uses the name of a bot. Our guide shows <a href="/help/ai-bot-visits#cloudflare">each step</a>, also for a bot that is not on the list of Cloudflare.</p>
</div>`,
  },

  {
    title: 'Time to First Byte (TTFB): Speed Matters for AI Crawlers',
    slug: 'ttfb-response-time',
    helpCategory: 'crawlability',
    helpOrder: 70,
    metricKey: 'crawl-ttfb',
    excerpt: 'Why server response time determines whether AI crawlers can fetch your content.',
    content: `
<h2>What it measures</h2>
<p>Time to First Byte (TTFB) measures how long it takes your server to respond with the <strong>first byte of data</strong> after receiving a request. This is the time AI crawlers wait before they start receiving your content.</p>

<h2>Why it matters for AI</h2>
<p>AI crawlers operate at massive scale and have strict timeout limits. If your server takes too long to respond, the crawler moves on to the next site. GPTBot and PerplexityBot typically have timeouts between 5-10 seconds, but slow TTFB compounds with content transfer time.</p>

<table>
<thead><tr><th>TTFB</th><th>Rating</th><th>AI crawler impact</th></tr></thead>
<tbody>
<tr><td>&lt; 500ms</td><td>Fast</td><td>AI crawlers index quickly and reliably</td></tr>
<tr><td>500–1,000ms</td><td>Acceptable</td><td>Usually fine but leaves less time for content transfer</td></tr>
<tr><td>1,000–1,500ms</td><td>Slow</td><td>Risk of timeouts, especially for large pages</td></tr>
<tr><td>&gt; 1,500ms</td><td>Very slow</td><td>Most AI crawlers will likely timeout</td></tr>
</tbody>
</table>

<h2>How to improve</h2>
<ol>
<li><strong>Use a CDN</strong> — Serve content from servers close to crawlers (most are in US datacentres)</li>
<li><strong>Optimise server-side rendering</strong> — Reduce database queries and computation per request</li>
<li><strong>Enable HTTP/2 or HTTP/3</strong> — Faster protocol negotiation reduces overhead</li>
<li><strong>Implement caching</strong> — Cache pages at the CDN or reverse proxy level</li>
</ol>

<div class="tip">
<h3>💡 Quick win</h3>
<p>If your TTFB is over 1 second, enabling a CDN (Cloudflare's free tier works) can often cut it by 50% or more.</p>
</div>`,
  },

  {
    title: 'AI Meta Directives: Controlling How AI Uses Your Content',
    slug: 'ai-meta-directives',
    helpCategory: 'crawlability',
    helpOrder: 30,
    metricKey: 'crawl-ai-meta-directives',
    excerpt: 'How noai, noimageai, and noindex meta tags affect AI access to your content.',
    content: `
<h2>What it measures</h2>
<p>This check looks for <strong>meta robot directives</strong> that restrict AI usage — including <code>noai</code>, <code>noimageai</code>, and <code>noindex</code> in both meta tags and X-Robots-Tag HTTP headers.</p>

<h2>Why it matters for AI</h2>
<p>These directives tell AI systems not to use your content. While this is useful for protecting proprietary content, many sites have these set accidentally (often inherited from SEO templates) and don't realise they're blocking AI citation.</p>

<table>
<thead><tr><th>Directive</th><th>Effect</th><th>Impact</th></tr></thead>
<tbody>
<tr><td><code>noai</code></td><td>AI systems should not use this content</td><td>Content won't appear in AI answers</td></tr>
<tr><td><code>noimageai</code></td><td>AI should not use images for training</td><td>Images excluded from AI training</td></tr>
<tr><td><code>noindex</code></td><td>Don't index this page at all</td><td>Page invisible to all search including AI</td></tr>
</tbody>
</table>

<h2>How to improve</h2>
<ol>
<li><strong>Remove noai/noimageai</strong> — If you want AI systems to cite your content, these should be removed</li>
<li><strong>Check for inherited directives</strong> — SEO plugins and templates sometimes add these by default</li>
<li><strong>Be strategic with noindex</strong> — Use it only for pages that truly shouldn't be indexed (admin pages, thank-you pages)</li>
<li><strong>Check X-Robots-Tag headers</strong> — Directives can be set at the server level without any HTML changes</li>
</ol>

<div class="tip">
<h3>💡 Quick win</h3>
<p>View your page source and search for "noai" or "noindex" — if found and unintentional, removing them instantly opens your content to AI.</p>
</div>`,
  },

  {
    title: 'HTML Payload Size: Keeping Pages Light for AI Crawlers',
    slug: 'html-payload-size',
    helpCategory: 'crawlability',
    helpOrder: 80,
    metricKey: 'crawl-html-payload-size',
    excerpt: 'How large HTML payloads can cause AI crawlers to truncate or skip your content.',
    content: `
<h2>What it measures</h2>
<p>This check measures the total size of your page's <strong>HTML response</strong> (in KB) and DOM element count. Large pages with bloated HTML take longer to download and are more likely to be truncated by AI crawlers.</p>

<h2>Why it matters for AI</h2>
<p>AI crawlers have limits on how much HTML they'll process per page. Very large payloads (>200 KB) may be truncated, meaning content at the bottom of the page never gets indexed. DOM bloat from deeply nested layouts also slows parsing.</p>

<table>
<thead><tr><th>HTML Size</th><th>Rating</th><th>Impact</th></tr></thead>
<tbody>
<tr><td>&lt; 100 KB</td><td>Good</td><td>Lightweight — fully processed by all crawlers</td></tr>
<tr><td>100–200 KB</td><td>Moderate</td><td>Some crawlers may truncate</td></tr>
<tr><td>&gt; 200 KB</td><td>Large</td><td>High risk of truncation — important content at the end may be lost</td></tr>
</tbody>
</table>

<h2>How to improve</h2>
<ol>
<li><strong>Remove inline CSS and JS</strong> — Move styles and scripts to external files</li>
<li><strong>Reduce DOM complexity</strong> — Simplify nested div structures</li>
<li><strong>Remove HTML comments and whitespace</strong> — Enable HTML minification</li>
<li><strong>Lazy-load non-critical content</strong> — Below-the-fold content can be deferred</li>
</ol>

<div class="tip">
<h3>💡 Quick win</h3>
<p>Check if your page has inline <code>&lt;style&gt;</code> or <code>&lt;script&gt;</code> blocks that could be moved to external files.</p>
</div>`,
  },

  {
    title: 'Paywall Detection: Can AI Access Your Full Content?',
    slug: 'paywall-detection',
    helpCategory: 'crawlability',
    helpOrder: 90,
    metricKey: 'crawl-paywall-detection',
    excerpt: 'How paywalls prevent AI crawlers from reading and citing your content.',
    content: `
<h2>What it measures</h2>
<p>This check scans for <strong>paywall indicators</strong> — CSS classes, JavaScript patterns, Schema.org <code>isAccessibleForFree: false</code> markup, and content truncation text like "Subscribe to continue reading".</p>

<h2>Why it matters for AI</h2>
<p>AI crawlers can't subscribe or log in. If your content is behind a paywall, the crawler only sees the truncated preview. This means your full article never enters the AI's knowledge base, and you'll never be cited in AI-generated answers for that content.</p>

<h2>How to improve</h2>
<ol>
<li><strong>Provide a meaningful free excerpt</strong> — At least 300-500 words of real content before any paywall</li>
<li><strong>Use isAccessibleForFree schema</strong> — Tell AI systems explicitly what's free and what's not</li>
<li><strong>Consider metered access</strong> — Allow a few free articles per month to get indexed</li>
<li><strong>Create free companion content</strong> — Publish summaries or previews that AI can cite, linking to the full paywalled version</li>
</ol>

<div class="tip">
<h3>💡 Quick win</h3>
<p>Move your most important insight or finding above the paywall. AI only needs one good quote to cite you.</p>
</div>`,
  },

  {
    title: 'Internal Links: Helping AI Discover Your Content',
    slug: 'internal-links-crawlability',
    helpCategory: 'crawlability',
    helpOrder: 50,
    metricKey: 'crawl-internal-links',
    excerpt:
      'How internal linking helps AI crawlers understand your site structure and discover more content.',
    content: `
<h2>What it measures</h2>
<p>This check evaluates whether your page has <strong>internal links</strong> — links pointing to other pages on your own site within the content body.</p>

<h2>Why it matters for AI</h2>
<p>Internal links help AI crawlers discover and understand related content. They also signal topical authority — a page that links to 5 other relevant pages on your site demonstrates depth of coverage. AI systems use link structure to understand which topics you cover comprehensively.</p>

<h2>How to improve</h2>
<ol>
<li><strong>Link to related pages naturally</strong> — When you mention a topic you've covered elsewhere, link to it</li>
<li><strong>Use descriptive anchor text</strong> — "Read our guide to SSR" is better than "click here"</li>
<li><strong>Ensure key pages are reachable within 2-3 clicks</strong> — Deep pages are harder for crawlers to find</li>
<li><strong>Add contextual links within paragraphs</strong> — Not just navigation, but in-content references</li>
</ol>

<div class="tip">
<h3>💡 Quick win</h3>
<p>Add 2-3 internal links to related pages within your article body, using descriptive anchor text that tells AI what the linked page is about.</p>
</div>`,
  },
];

export const allArticles: SeedArticle[] = [
  ...contentArticles,
  ...categoryArticles,
  ...crawlabilityArticles,
  ...cmsAuthoredArticles,
  ...agentReadinessArticles,
  ...usingGenreadyArticles,
];
