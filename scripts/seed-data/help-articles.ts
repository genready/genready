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
    excerpt: 'How many names, numbers and dates your text has, and why that helps.',
    content: `
<h2>What it measures</h2>
<p>Facts &amp; Details (technically, the entity-to-token ratio) counts how many <strong>named entities</strong> - people, places, brands, organizations, numbers, and dates - appear relative to your total word count. A higher ratio means more specific information and fewer vague statements.</p>

<h2>Why it matters for AI</h2>
<p>An AI answer needs something concrete to quote. In <a href="https://arxiv.org/abs/2311.09735">one research paper (GEO, 2023)</a>, adding statistics raised the visibility in AI answers. The exact share that we ask for is our own choice.</p>

<table>
<thead><tr><th>Entity Ratio</th><th>Score</th><th>What it signals</th></tr></thead>
<tbody>
<tr><td>&lt; 5%</td><td>Low</td><td>Too vague — mostly filler with few specific facts</td></tr>
<tr><td>5–10%</td><td>Warn</td><td>Some specific information but could be richer</td></tr>
<tr><td>≥ 10%</td><td>Good</td><td>Many specific names, numbers and dates</td></tr>
</tbody>
</table>

<h2>How to improve</h2>
<ol>
<li><strong>Name your sources</strong> - instead of "experts say", write "[name], [job], [company], says" and link to the place where the person said it</li>
<li><strong>Add real numbers</strong> - write "[number]% of [group]" with a link to the source, not "most people"</li>
<li><strong>Name the people, companies and places</strong> that you write about</li>
<li><strong>Include dates</strong> - "In [month, year], revenue grew [number]%" says more than "revenue grew recently"</li>
</ol>

<div class="tip">
<h3>💡 Quick win</h3>
<p>Find your three vaguest paragraphs and add one real detail to each: a person, a company, a number or a date.</p>
</div>`,
  },

  {
    title: 'Filler Words: Cutting the Fluff from Your Content',
    slug: 'fluff-bloat-penalty',
    helpCategory: 'content-substance',
    helpOrder: 40,
    metricKey: 'Fluff/Bloat Penalty',
    excerpt: 'How many words in your text add nothing, and how to cut them.',
    content: `
<h2>What it measures</h2>
<p>This metric measures the percentage of your content made up of <strong>filler words</strong> — excessive stopwords, vague adjectives like "very" and "really", and unnecessary adverbs that dilute your key messages.</p>

<h2>Why it matters for AI</h2>
<p>Shorter sentences are easier to read and to quote. This is a writing rule, not a known ranking factor. Google says that <a href="https://developers.google.com/search/docs/fundamentals/ai-optimization-guide">you do not need to write in a specific way</a> for its AI features.</p>

<table>
<thead><tr><th>Filler words</th><th>Score</th><th>What it signals</th></tr></thead>
<tbody>
<tr><td>Up to 10% of words</td><td>7–10</td><td>Clean, focused writing</td></tr>
<tr><td>10–20%</td><td>3–7</td><td>Moderate bloat - could be tighter</td></tr>
<tr><td>Over 20%</td><td>1–3</td><td>Many words that add nothing</td></tr>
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
    excerpt: 'How many links to sources your text has, and why a reader needs them.',
    content: `
<h2>What it measures</h2>
<p>This metric measures how many <strong>external links your main content body</strong> carries for every 1,000 words: links that cite sources, research, or authoritative references. Links in the navigation and footer do not count.</p>

<h2>Why it matters for AI</h2>
<p>A link to the source lets a reader check your claim. In <a href="https://arxiv.org/abs/2311.09735">one research paper (GEO, 2023)</a>, pages with added sources were used more in AI answers. The paper tested added sources, not our number of links. That number is our own choice.</p>

<table>
<thead><tr><th>Links per 1,000 words (articles)</th><th>Score</th><th>Meaning</th></tr></thead>
<tbody>
<tr><td>Under 0.5</td><td>1–3</td><td>A reader cannot check most claims</td></tr>
<tr><td>0.5–2</td><td>3–7</td><td>Some evidence, but could be stronger</td></tr>
<tr><td>2 or more</td><td>7–10</td><td>A reader can check the claims</td></tr>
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
<p>If the title says "10 Tips for Better SEO" and the text is about something else, a reader does not get what the title says. This is our own measure. We know of no AI search engine that publishes one.</p>

<table>
<thead><tr><th>Score</th><th>Rating</th><th>Meaning</th></tr></thead>
<tbody>
<tr><td>&lt; 4/10</td><td>Low</td><td>Content drifts significantly from the title's promise</td></tr>
<tr><td>4–7/10</td><td>Warn</td><td>Mostly on-topic with some tangential sections</td></tr>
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
    title: 'Heading Structure: Headings in a Clear Order',
    slug: 'dom-heading-cleanliness',
    helpCategory: 'content-structure',
    helpOrder: 20,
    metricKey: 'DOM Heading Cleanliness',
    excerpt: 'Why headings in the order H1, H2, H3 help people and software.',
    content: `
<h2>What it measures</h2>
<p>This metric checks whether your HTML heading structure follows a <strong>clean hierarchy</strong> — a single H1 tag, followed by H2 sections, with H3 subsections nested properly, without skips or duplicates.</p>

<h2>Why it matters for AI</h2>
<p>Clear headings help people, screen readers and tools that cut a page into parts. Google says that <a href="https://developers.google.com/search/docs/fundamentals/seo-starter-guide">the order of headings does not matter</a> for its ranking. One main heading (H1) is the usual form.</p>

<table>
<thead><tr><th>Issue</th><th>Impact</th><th>Example</th></tr></thead>
<tbody>
<tr><td>No H1 tag</td><td>Severe</td><td>The page has no main heading</td></tr>
<tr><td>Multiple H1 tags</td><td>Moderate</td><td>It is not clear which heading is the main one</td></tr>
<tr><td>Hierarchy skip</td><td>Moderate</td><td>H1→H3 (missing H2) breaks the outline</td></tr>
<tr><td>Duplicate headings</td><td>Minor</td><td>Two parts of the page have the same name</td></tr>
</tbody>
</table>

<h2>How to improve</h2>
<ol>
<li><strong>Use one main heading (H1)</strong> - the title of the page</li>
<li><strong>Follow H1→H2→H3 order</strong> — Never skip from H1 directly to H3</li>
<li><strong>Make each heading unique</strong> - A reader can then tell the parts from each other</li>
<li><strong>Use headings for structure, not styling</strong> — Don't use H3 for visual size; use CSS instead</li>
</ol>

<div class="tip">
<h3>💡 Quick win</h3>
<p>Install a browser extension like "HeadingsMap" to visualise your heading hierarchy — issues become immediately obvious.</p>
</div>`,
  },

  {
    title: 'Tables and Lists: Steps and Comparisons That Are Easy to Find',
    slug: 'table-list-density',
    helpCategory: 'content-structure',
    helpOrder: 30,
    metricKey: 'Table/List Density',
    excerpt: 'How much of your text is in tables and lists, and when they help.',
    content: `
<h2>What it measures</h2>
<p>This metric measures what percentage of your content is organized inside <strong>HTML tables, ordered lists, unordered lists, and definition lists</strong>.</p>

<h2>Why it matters for AI</h2>
<p>Lists and tables make steps and comparisons easy to find, for people and for software. We found no proof that a table alone brings more citations. Google says that its AI features <a href="https://developers.google.com/search/docs/fundamentals/ai-optimization-guide">need no special format</a>.</p>

<table>
<thead><tr><th>Density</th><th>Score</th><th>Meaning</th></tr></thead>
<tbody>
<tr><td>&lt; 5%</td><td>Low</td><td>Almost all of the text is in paragraphs</td></tr>
<tr><td>5–10%</td><td>Warn</td><td>Some of the text is in lists or tables</td></tr>
<tr><td>≥ 10%</td><td>Good</td><td>Steps, points or comparisons are easy to find</td></tr>
</tbody>
</table>

<h2>How to improve</h2>
<ol>
<li><strong>Convert comparisons into HTML tables</strong> — Any "X vs Y" content benefits from a table</li>
<li><strong>Use ordered lists for processes</strong> — Step-by-step instructions should be &lt;ol&gt; lists</li>
<li><strong>Add summary tables</strong> - Where a part has many numbers, add a table</li>
<li><strong>Use unordered lists for features/benefits</strong> — Key points and feature lists should be &lt;ul&gt; lists</li>
</ol>

<div class="tip">
<h3>💡 Quick win</h3>
<p>Find your longest paragraph that lists multiple items and convert it into a proper HTML list.</p>
</div>`,
  },

  {
    title: 'Schema Markup (JSON-LD): Facts in a Form for Machines',
    slug: 'json-ld-schema',
    helpCategory: 'machine-readable',
    helpOrder: 20,
    metricKey: 'JSON-LD Schema',
    excerpt: 'What structured data is good for, and what the studies say about AI citations.',
    content: `
<h2>What it measures</h2>
<p>This metric checks whether your page includes <strong>JSON-LD structured data</strong> - a block for machines that says what the page is (Article, Product, etc.), who wrote it and when it was published.</p>

<h2>Why it matters for AI</h2>
<p>Schema markup states facts such as author and date in a form for machines. Google uses it for rich results. <a href="https://ahrefs.com/blog/schema-ai-citations/">A study by Ahrefs</a> (May 2026) looked at 1,885 pages that added JSON-LD and did not find more AI citations after it. So add it for search results, not as a way to be cited.</p>

<table>
<thead><tr><th>Without structured data</th><th>With structured data (JSON-LD)</th></tr></thead>
<tbody>
<tr><td>"Jane Smith": a person, a brand or a product?</td><td>Person, name: "Jane Smith", jobTitle: "CEO"</td></tr>
<tr><td>Date ambiguous: US or EU format?</td><td>ISO 8601: "2024-03-01T10:00:00Z"</td></tr>
<tr><td>Page type unknown</td><td>@type: "Article" - the type of the page is written down</td></tr>
</tbody>
</table>

<h2>How to improve</h2>
<ol>
<li><strong>Add Article or WebPage JSON-LD</strong> — Include author, datePublished, dateModified, and headline</li>
<li><strong>Use Google's Rich Results Test</strong> — Validate your markup at <code>search.google.com/test/rich-results</code></li>
<li><strong>Include key properties</strong> — author (Person), publisher (Organization), image, and description</li>
<li><strong>FAQPage schema is optional</strong> - Google does not show FAQ results any more (since May 2026)</li>
</ol>

<div class="tip">
<h3>💡 Quick win</h3>
<p>Add a basic Article schema with headline, author, datePublished, and dateModified - these are the facts that readers and search engines use most.</p>
</div>`,
  },

  {
    title: 'Metadata Quality: The Short Description of Your Page',
    slug: 'metadata-quality',
    helpCategory: 'machine-readable',
    helpOrder: 30,
    metricKey: 'Metadata Quality',
    excerpt: 'What meta descriptions, OG tags and a canonical URL are for.',
    content: `
<h2>What it measures</h2>
<p>This metric evaluates the completeness of your page's <strong>metadata</strong> — meta description, Open Graph tags (og:title, og:description, og:image), Twitter cards, canonical URL, and semantic HTML5 elements.</p>

<h2>Why it matters for AI</h2>
<p>Search engines and social networks can show these tags as the title, the summary and the picture of your page. We know of no AI company that says how it uses them.</p>

<table>
<thead><tr><th>Tag</th><th>Purpose</th><th>Impact if missing</th></tr></thead>
<tbody>
<tr><td>Meta description</td><td>Summary that search results can show</td><td>The search engine takes a piece of the page text</td></tr>
<tr><td>og:title</td><td>Page title for sharing</td><td>Fallback to &lt;title&gt; tag (usually fine)</td></tr>
<tr><td>og:description</td><td>Rich preview description</td><td>No social preview context</td></tr>
<tr><td>og:image</td><td>Visual context for the page</td><td>No visual preview</td></tr>
<tr><td>Canonical URL</td><td>Avoid duplicate content</td><td>Two addresses of the same page can compete with each other</td></tr>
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
<p>Add a 150-character meta description that clearly says what this page is about.</p>
</div>`,
  },

  {
    title: 'Metadata Freshness: The Dates on Your Page',
    slug: 'metadata-freshness',
    helpCategory: 'freshness',
    helpOrder: 30,
    metricKey: 'Metadata Freshness',
    excerpt: 'How we read the date of your page, and when a new date helps.',
    content: `<h2>What it measures</h2>
<p>This metric evaluates the <strong>publication or last-modified date</strong> found in your page's metadata — including meta tags, JSON-LD structured data, and Open Graph article timestamps.</p>

<h2>Why it matters for AI</h2>
<p>A <a href="https://ahrefs.com/blog/do-ai-assistants-prefer-to-cite-fresh-content/">study by Ahrefs</a> (July 2025) found that AI assistants cite somewhat newer pages than Google does. The average cited page was still almost 3 years old. The date matters most for topics that change. If we find no date, the check gets 5 of 10, because we cannot tell the age.</p>

<table>
<thead><tr><th>Last updated</th><th>Score</th><th>Meaning</th></tr></thead>
<tbody>
<tr><td>Within 90 days</td><td>7.5–10/10</td><td>Recent</td></tr>
<tr><td>90–365 days</td><td>0–7.5/10</td><td>Score declines linearly over the year</td></tr>
<tr><td>&gt; 365 days</td><td>0/10</td><td>Score bottoms out for content over a year old</td></tr>
<tr><td>No date found</td><td>5/10 (neutral)</td><td>We cannot tell the age, so the score is in the middle</td></tr>
</tbody>
</table>

<h2>How to improve</h2>
<ol>
<li><strong>Add article:published_time OG meta tag</strong> — &lt;meta property="article:published_time" content="2024-03-01T10:00:00Z" /&gt;</li>
<li><strong>Add article:modified_time OG meta tag</strong> - change it when you change the content</li>
<li><strong>Include datePublished and dateModified in JSON-LD</strong> - A form of the date that machines can read</li>
<li><strong>Check the facts on the page</strong> - correct what is old, and change dateModified only after a real change. <a href="https://developers.google.com/search/docs/fundamentals/creating-helpful-content">Google names a new date without a real change</a> as a warning sign</li>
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
    excerpt: 'How dates and years in the text tell a reader how old a statement is.',
    content: `
<h2>What it measures</h2>
<p>This metric counts <strong>temporal references</strong> in your content — mentions of specific years, months, dates, and time-related words like "recently", "this year", or "2024".</p>

<h2>Why it matters for AI</h2>
<p>A date next to a statement tells a reader how old the statement is. We found no source that says how AI search uses such words. They add up to 1 of 10 points to the Freshness score.</p>

<table>
<thead><tr><th>References</th><th>Score</th><th>Impact</th></tr></thead>
<tbody>
<tr><td>0</td><td>Poor</td><td>A reader cannot tell when this information applies</td></tr>
<tr><td>1–2</td><td>Warn</td><td>Some time context but could be stronger</td></tr>
<tr><td>≥ 3</td><td>Good</td><td>Good temporal anchoring</td></tr>
</tbody>
</table>

<h2>How to improve</h2>
<ol>
<li><strong>Give the date of a number</strong> - "In [year], [number]% of..." says more than "studies show..."</li>
<li><strong>Write "as of [month, year]"</strong> next to a statement that can change</li>
<li><strong>Check these statements later</strong> - and correct the ones that are not true any more</li>
</ol>

<div class="tip">
<h3>💡 Quick win</h3>
<p>Find your most important numbers and write the date of each one next to it.</p>
</div>`,
  },

  {
    title: 'Content Repetition: Say Each Point Once',
    slug: 'lexical-diversity-ttr',
    helpCategory: 'content-substance',
    helpOrder: 50,
    metricKey: 'Lexical Diversity (TTR)',
    excerpt: 'How often your page repeats the same words and sentences, and what to do.',
    content: `
<h2>What it measures</h2>
<p>This metric measures how much <strong>new wording</strong> your page brings as it goes. It reads the share of distinct words inside every rolling 100-word window and averages the result — a moving-average type-token ratio.</p>
<p>The rolling window matters. A plain "unique words ÷ total words" ratio falls off steeply as a page gets longer: a 60-word stub scores about 85% and a 3,000-word article about 25%, on writing of identical quality. Scored directly, that ratio would pass every thin page and fail every real article. The rolling window removes the length effect, so a long guide and a short one are judged on the same scale.</p>
<p>On top of that, sentences repeated near-verbatim elsewhere on the page subtract from the score, up to 4 points. Pages under 100 words are too short for a rolling window, so they are compared against the unique-word share pages of that length normally reach; under 40 words the metric stays neutral.</p>

<h2>Why it matters for AI</h2>
<p>A repeated paragraph gives a reader and an AI nothing new to quote. Different words alone do not help: in <a href="https://arxiv.org/abs/2311.09735">one research paper (GEO, 2023)</a>, adding unusual words made almost no difference to the visibility in AI answers.</p>

<table>
<thead><tr><th>Varied wording</th><th>Score</th><th>What it signals</th></tr></thead>
<tbody>
<tr><td>&lt; 55%</td><td>Low</td><td>The page uses the same words many times</td></tr>
<tr><td>55–70%</td><td>Warn</td><td>Typical for directory, category and listing pages</td></tr>
<tr><td>≥ 70%</td><td>Good</td><td>Varied wording</td></tr>
</tbody>
</table>

<h2>How to improve</h2>
<ol>
<li><strong>Delete a paragraph that repeats an earlier one</strong> - or add a new fact to it</li>
<li><strong>Merge sentences that say the same thing</strong> - the report lists the pairs that we found</li>
<li><strong>Do not swap words only for the score</strong> - a synonym can move the number, but the reader learns nothing new</li>
</ol>

<div class="tip">
<h3>💡 Quick win</h3>
<p>Compare your introduction with your conclusion. If they say the same, delete one of them.</p>
</div>`,
  },

  {
    title: 'Tone Analysis: Matching Your Voice to Your Audience',
    slug: 'tone-analysis',
    helpCategory: 'content-substance',
    helpOrder: 80,
    metricKey: 'Tone Analysis',
    excerpt: 'An AI model gives its opinion: does the tone fit the type of page?',
    content: `
<h2>What it measures</h2>
<p>Tone Analysis evaluates whether your <strong>writing tone and style</strong> match the expectations of your target audience and content type. It assesses formality, clarity, warmth, and professionalism.</p>

<h2>Why it matters for AI</h2>
<p>An AI model reads the text and says if the tone fits the type of page. It is an opinion and moves the content score by 1% at most. We found nothing that says that AI search ranks a page by its tone. Do it for your readers.</p>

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
    title: 'Information Density: How Specific Your Text Is',
    slug: 'information-density-category',
    helpCategory: 'content-substance',
    helpOrder: 10,
    metricKey: 'Density',
    excerpt: 'How we measure facts and filler words together.',
    content: `
<h2>What it measures</h2>
<p>Information Density measures the ratio of <strong>meaningful content</strong> (named entities, facts, numbers, specific claims) to total word count. It's the category score combining Entity-to-Token Ratio and Fluff/Bloat Penalty.</p>

<h2>Why it matters for AI</h2>
<p>An AI answer needs something concrete to quote. In <a href="https://arxiv.org/abs/2311.09735">one research paper (GEO, 2023)</a>, adding statistics raised the visibility in AI answers. The share of facts that we ask for is our own choice.</p>

<h2>How to improve</h2>
<ol>
<li><strong>Replace filler phrases with concrete facts</strong> — Every sentence should earn its place</li>
<li><strong>Add statistics with sources</strong> - A reader can check a number that has a source</li>
<li><strong>Name specific people, companies, and products</strong> - A name says more than "a company"</li>
<li><strong>Include dates and numbers wherever relevant</strong> - They tell a reader when a statement was true</li>
</ol>

<div class="tip">
<h3>💡 Quick win</h3>
<p>Read your main claims one by one and ask: "Does this sentence say something concrete?" If not, add the detail.</p>
</div>`,
  },

  {
    title: 'Factuality: Sources and Focus',
    slug: 'factuality-category',
    helpCategory: 'trust-authority',
    helpOrder: 10,
    metricKey: 'Factuality',
    excerpt: 'How we measure links to sources and the match between title and text.',
    content: `
<h2>What it measures</h2>
<p>Factuality combines two checks: <strong>links to other sites</strong> (Links to Sources) and the match between the title and the text (Topic Focus). We do not check if a statement is true.</p>

<h2>Why it matters for AI</h2>
<p>A link to the source lets a reader check your claim. In <a href="https://arxiv.org/abs/2311.09735">one research paper (GEO, 2023)</a>, pages with added sources were used more in AI answers.</p>

<h2>How to improve</h2>
<ol>
<li><strong>Add links to your sources</strong> — Every statistic should link to its origin</li>
<li><strong>Include specific statistics with attribution</strong> - "According to [source] ([year])..." with a link</li>
<li><strong>Use blockquotes for expert quotes</strong> - Say who said it, and link to the place</li>
<li><strong>Reference published studies or reports</strong> — Primary sources beat secondary coverage</li>
</ol>

<div class="tip">
<h3>💡 Quick win</h3>
<p>Add at least 3 outbound links to authoritative sources in your article body.</p>
</div>`,
  },

  {
    title: 'Content Structure: Headings, Lists, Tables and Schema',
    slug: 'content-structure-category',
    helpCategory: 'content-structure',
    helpOrder: 10,
    metricKey: 'Structure',
    excerpt: 'How we measure headings, lists, tables and structured data together.',
    content: `<h2>What it measures</h2>
<p>Structure measures how well your page is organized using <strong>HTML semantic elements</strong> — headings, lists, tables, and structured data markup. It combines DOM Heading Cleanliness (40%), Table/List Density (35%), and JSON-LD Schema (25%).</p>

<h2>Why it matters for AI</h2>
<p>Clear headings, lists and tables make a fact easy to find, for people, for screen readers and for tools that cut a page into parts. Google says that its AI features <a href="https://developers.google.com/search/docs/fundamentals/ai-optimization-guide">need no special format</a>.</p>

<h2>How to improve</h2>
<ol>
<li><strong>Ensure a clean heading hierarchy</strong> — H1→H2→H3 without skips</li>
<li><strong>Add structured data (JSON-LD)</strong> — Article schema with author, dates, and headline</li>
<li><strong>Use tables for comparative data</strong> - A reader sees the difference at once</li>
<li><strong>Include lists for step-by-step content</strong> — Ordered lists for processes, unordered for features</li>
</ol>

<div class="tip">
<h3>💡 Quick win</h3>
<p>Add a JSON-LD Article schema with headline, author, datePublished, and dateModified.</p>
</div>`,
  },

  {
    title: 'Freshness Score: How Recent Your Page Is',
    slug: 'freshness-category-help',
    helpCategory: 'freshness',
    helpOrder: 10,
    metricKey: 'Freshness',
    excerpt: 'How we score the date of your page, and when a new date helps.',
    content: `<h2>What it measures</h2>
<p>Freshness measures how recently your content was <strong>published or last updated</strong>, plus how many temporal references appear in the text. The score is based on the most recent date found in your metadata, with a small bonus (up to +1 point) for temporal references in the text such as specific years and dates.</p>

<h2>Why it matters for AI</h2>
<p>A <a href="https://ahrefs.com/blog/do-ai-assistants-prefer-to-cite-fresh-content/">study by Ahrefs</a> (July 2025) found that AI assistants cite somewhat newer pages than Google does. The average cited page was still almost 3 years old. The date matters most for topics that change.</p>

<p><strong>Note:</strong> The Freshness category is excluded from scoring for page types where recency is not meaningful — including homepages, landing pages, product pages, category pages, FAQ pages, contact pages, checkout pages, and several others. When excluded, its weight is redistributed to the remaining categories.</p>

<table>
<thead><tr><th>Last updated</th><th>Score</th><th>Meaning</th></tr></thead>
<tbody>
<tr><td>Within 30 days</td><td>~9/10</td><td>Recent</td></tr>
<tr><td>1–3 months</td><td>7.5–9/10</td><td>Still recent</td></tr>
<tr><td>3–6 months</td><td>5–7.5/10</td><td>Fine for topics that do not change</td></tr>
<tr><td>6–12 months</td><td>0–5/10</td><td>Check if the facts are still right</td></tr>
<tr><td>&gt; 1 year</td><td>0/10</td><td>Score bottoms out — only temporal word bonus applies</td></tr>
<tr><td>No date found</td><td>5/10</td><td>We cannot tell the age, so the score is in the middle</td></tr>
</tbody>
</table>

<h2>How to improve</h2>
<ol>
<li><strong>Add date meta tags</strong> — article:published_time and article:modified_time</li>
<li><strong>Include dates in JSON-LD</strong> — datePublished and dateModified in Article schema</li>
<li><strong>Date the statements that can change</strong> - for example "as of [month, year]"</li>
<li><strong>Check the facts on the page</strong> - correct what is old, and change the date only after a real change</li>
</ol>

<div class="tip">
<h3>💡 Quick win</h3>
<p>Add a visible "Last updated: [date]" line with a proper HTML &lt;time&gt; tag.</p>
</div>`,
  },

  {
    title: 'Content Uniqueness: Does Your Page Repeat Itself?',
    slug: 'content-uniqueness-category',
    helpCategory: 'content-substance',
    helpOrder: 70,
    metricKey: 'Uniqueness',
    excerpt: 'How we check for repeated wording and stock phrases on your page.',
    content: `
<h2>What it measures</h2>
<p>This check compares the page <strong>only with itself</strong>. It counts repeated words and sentences, and patterns that are common in AI-generated writing. It does not compare your page with other websites.</p>

<h2>Why it matters for AI</h2>
<p>A page that says something of its own gives a reader a reason to choose it. Google recommends <a href="https://developers.google.com/search/docs/fundamentals/creating-helpful-content">original information, reporting, research or analysis</a>. We know of no AI company that says how much this counts.</p>

<h2>How to improve</h2>
<ol>
<li><strong>Add original research findings</strong> - Your own numbers exist only on your site</li>
<li><strong>Include first-party case studies</strong> — Real examples from your work are unique by definition</li>
<li><strong>Share unique perspectives</strong> - Say what you think and why</li>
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
<p>JavaScript Rendering Gap checks whether your content is available in the <strong>raw HTML</strong> that AI crawlers download, or whether it requires JavaScript to render. A bot that does not run JavaScript reads only what the server sends.</p>

<h2>Why it matters for AI</h2>
<p>In <a href="https://vercel.com/blog/the-rise-of-the-ai-crawler">a study by Vercel and MERJ</a> (December 2024), the bots of OpenAI, Anthropic, Meta, ByteDance and Perplexity <strong>did not run JavaScript</strong>. Googlebot and Bingbot can run it. The crawler pages of OpenAI, Anthropic and Perplexity do not say this, and it can change. Text in the raw HTML is safe in every case. A site with React, Vue or Angular and no server-side rendering often has little text in the raw HTML.</p>

<table>
<thead><tr><th>Crawler</th><th>Used by</th><th>Reads JS?</th></tr></thead>
<tbody>
<tr><td>GPTBot</td><td>OpenAI</td><td>No, in tests</td></tr>
<tr><td>ClaudeBot</td><td>Anthropic</td><td>No, in tests</td></tr>
<tr><td>PerplexityBot</td><td>Perplexity</td><td>No, in tests</td></tr>
<tr><td>Googlebot</td><td>Google</td><td>Yes</td></tr>
<tr><td>Bingbot</td><td>Microsoft</td><td>Yes, with limits</td></tr>
</tbody>
</table>

<h2>How to improve</h2>
<ol>
<li><strong>Enable Server-Side Rendering (SSR)</strong> — Your framework (Next.js, Nuxt, SvelteKit) likely supports this out of the box</li>
<li><strong>Use pre-rendering services</strong> — Services like Prerender.io generate static HTML snapshots for crawlers</li>
<li><strong>Test without JavaScript</strong> - Turn off JavaScript in your browser to see what is in the raw HTML</li>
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
      'How much of the main text of your page a text extractor keeps, and how to fix markup that it drops.',
    content: `
<h2>What it measures</h2>
<p>Many tools that read web pages first use a text extractor. It keeps what it thinks is the main content. Navigation, footers and ads go. Sometimes the content goes with them.</p>
<p>This check runs such an extractor on your page: Trafilatura, the tool behind the <a href="https://huggingface.co/datasets/HuggingFaceFW/fineweb">FineWeb</a> training data. We know of no AI search engine that publishes the details. The check then compares what the extractor keeps with your page's main text: everything on the page except the header, navigation, footer, sidebars, forms and cookie banners. The result is the share of your main text that survives.</p>

<h2>Why it matters for AI</h2>
<p>Extractors are tuned for articles. They look for paragraphs inside a recognizable content container, and they often skip layouts built from repeated blocks: topic and product cards, listicle entries, image captions. On one top-10 list we tested, the extractor kept the 115-word introduction and dropped all ten reviews, about 1,200 words. A system that reads the web in this way never gets the text that the extractor drops.</p>
<p>When extractors keep less than 20% of your main text, GenReady flags the page and scores your content on the full main text instead, so the content score reflects what you wrote. It also takes up to 10 points off the crawlability score, because a system that uses such an extractor would miss most of the page.</p>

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
    title: 'XML Sitemap: A List of Your Pages',
    slug: 'xml-sitemap-crawlability',
    helpCategory: 'crawlability',
    helpOrder: 40,
    metricKey: 'crawl-xml-sitemap',
    excerpt: 'What a sitemap is good for, and who reads it.',
    content: `
<h2>What it measures</h2>
<p>This check verifies whether your site has a <strong>valid, accessible XML sitemap</strong> — either at the default /sitemap.xml location or declared in your robots.txt file.</p>

<h2>Why it matters for AI</h2>
<p>A sitemap lists your pages. It helps Google and Bing find them. OpenAI, Anthropic and Perplexity do not say if their bots read it. <a href="https://developers.google.com/search/docs/crawling-indexing/sitemaps/overview">Google says</a> that a small site with good links may not need one.</p>

<h2>How to improve</h2>
<ol>
<li><strong>Create an XML sitemap</strong> - list your important pages. Add last-modified dates only if they are correct: Google uses them only then</li>
<li><strong>Submit it</strong> - to Google Search Console and Bing Webmaster Tools</li>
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
<p>robots.txt is how you tell crawlers what they may fetch. OpenAI says that a site that blocks OAI-SearchBot <a href="https://developers.openai.com/api/docs/bots">is not shown in ChatGPT search answers</a>, but it can still appear as a link. Bots that open a page because a user asks (ChatGPT-User, Perplexity-User) may not follow robots.txt.</p>

<table>
<thead><tr><th>Status</th><th>Meaning</th><th>Impact</th></tr></thead>
<tbody>
<tr><td>All agents allowed</td><td>No rule in robots.txt blocks a known AI crawler</td><td>robots.txt stops none of them</td></tr>
<tr><td>Only training bots blocked</td><td>robots.txt keeps bots such as GPTBot or ClaudeBot out</td><td>This is your choice. AI search can still cite you, and the score does not change</td></tr>
<tr><td>Some search bots blocked (for example, 3 of 6)</td><td>Some of the AI search bots we check are disallowed</td><td>These bots are asked to stay away. Crawlability is capped at 50</td></tr>
<tr><td>Every AI search bot blocked (6 of 6)</td><td>Every AI search bot we check is disallowed, even though search engines are still allowed</td><td>Every AI search bot is asked to stay away. Crawlability is capped at 10</td></tr>
<tr><td>All crawlers blocked</td><td>A blanket Disallow: / under User-agent: * with no exceptions for AI bots</td><td>Every crawler is asked to stay away, also Google. Crawlability is capped at 10</td></tr>
</tbody>
</table>

<h2>robots.txt and llms.txt do different jobs</h2>
<p>These two get conflated constantly, so to be plain about it: <strong>llms.txt has no blocking semantics</strong>. It cannot allow or deny a crawler, and no version of the spec has suggested it could. It is a curated index of what is worth reading, for a tool that already has access.</p>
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
<p>Open yoursite.com/robots.txt now and search for "Disallow: /" under "User-agent: *". That single line asks every crawler to stay away from your site.</p>
</div>`,
  },

  {
    title: 'llms.txt: A Short Index of Your Site for AI Agents',
    slug: 'llms-txt-file',
    helpCategory: 'machine-readable',
    helpOrder: 10,
    metricKey: 'llm_txt',
    excerpt:
      'How we grade your llms.txt against the llmstxt.org spec, who reads it, and how to write one.',
    content: `
<h2>What it measures</h2>
<p>This check grades your <strong>llms.txt</strong> against the specification at llmstxt.org. It is not a presence check. We fetch the file, parse it, and score how well an AI agent could actually use it: whether it has the required heading, whether it summarises your site, whether the links use the parseable list format the spec defines, and whether those links lead to content that is cheap for a model to read.</p>

<h2>What llms.txt is, and what it is not</h2>
<p>llms.txt is a curated index of your site, written for language models. Some coding agents and tools read this file. <a href="https://developers.google.com/search/docs/fundamentals/ai-optimization-guide">Google Search ignores it</a>, and we know of no large AI search engine that says it uses it. In <a href="https://ahrefs.com/blog/llmstxt-study/">a study by Ahrefs</a> of 137,210 domains (June 2026), 97% of the llms.txt files got no request in one month. The file counts 4 of 100 crawlability points. Do it last.</p>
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
<p>Version 2 of the spec, published in August 2026, says that links in your llms.txt should lead to content a model can read cheaply, not to HTML pages wrapped in navigation and scripts.</p>
<p>Serve a markdown version of each page at the same URL, either by appending <code>.md</code> (<code>page.html.md</code>) or by replacing the extension (<code>page.md</code>). v1 allowed only the first form; v2 allows both. For URLs with no filename, use <code>index.md</code> or <code>index.html.md</code>.</p>

<h2>Let agents find the file</h2>
<p>v2 added link relations that tell a tool where the file is. <code>rel="alternate" type="text/markdown"</code> points at a page's markdown version, and <code>rel="describedby"</code> points at the llms.txt covering that page. Either can be an HTML <code>&lt;link&gt;</code> element or an HTTP <code>Link:</code> response header:</p>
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
    title: 'HTTPS Security: A Safe Connection for Your Visitors',
    slug: 'https-security',
    helpCategory: 'crawlability',
    helpOrder: 60,
    metricKey: 'crawl-https-security',
    excerpt: 'Why we check for HTTPS, and what is known about AI bots and HTTP.',
    content: `
<h2>What it measures</h2>
<p>This check verifies whether your site uses <strong>HTTPS</strong> (secure HTTP) with a valid SSL/TLS certificate.</p>

<h2>Why it matters for AI</h2>
<p>HTTPS protects your visitors, and browsers warn about a site without it. Google uses it as <a href="https://developers.google.com/search/blog/2014/08/https-as-ranking-signal">a small ranking signal</a>. We know of no AI company that says its bots skip HTTP pages. A page without HTTPS has a limit of 30 crawlability points. This limit is our own choice.</p>

<h2>How to improve</h2>
<ol>
<li><strong>Install an SSL certificate</strong> — Free certificates are available from Let's Encrypt</li>
<li><strong>Redirect HTTP to HTTPS</strong> — Ensure all traffic is served securely</li>
<li><strong>Enable HSTS headers</strong> — Strict-Transport-Security tells browsers to always use HTTPS</li>
<li><strong>Check for mixed content</strong> — Ensure all resources (images, scripts) also load via HTTPS</li>
</ol>

<div class="tip">
<h3>💡 Quick win</h3>
<p>If you're not on HTTPS yet, most hosting providers offer one-click SSL setup - it takes minutes.</p>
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
<p>This check looks for signs that a <strong>Web Application Firewall (WAF)</strong> - Cloudflare, Sucuri, AWS WAF, Akamai - is blocking AI crawlers from accessing your content. WAFs protect against attacks but can accidentally block legitimate AI bots.</p>

<h2>Why it matters for AI</h2>
<p>When a WAF blocks an AI crawler, it typically serves a CAPTCHA challenge or 403 Forbidden response. A bot does not get the page then, also when robots.txt allows it. We test from our own server. If your site refuses our own bot, we ask once more with the name of a desktop browser, but only if you added the site to your sites. If that name gets the page, we count a block. For any other site, a refusal ends the scan without a report. If a site refuses the name of an AI bot, we only warn, because the real bot can still get in.</p>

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
    title: 'Time to First Byte (TTFB): How Fast Your Server Answers',
    slug: 'ttfb-response-time',
    helpCategory: 'crawlability',
    helpOrder: 70,
    metricKey: 'crawl-ttfb',
    excerpt: 'How long your server needs to answer, and why a fast answer is safer.',
    content: `
<h2>What it measures</h2>
<p>Time to First Byte (TTFB) measures how long it takes your server to respond with the <strong>first byte of data</strong> after receiving a request. This is the time AI crawlers wait before they start receiving your content.</p>

<h2>Why it matters for AI</h2>
<p>OpenAI, Anthropic and Perplexity do not publish their time limits. A fast answer is safer, because some bots fetch the page while a person waits. Our limits (0.5, 1 and 1.5 seconds) are our own choice.</p>

<table>
<thead><tr><th>TTFB</th><th>Rating</th><th>Points</th></tr></thead>
<tbody>
<tr><td>&lt; 500ms</td><td>Fast</td><td>10 of 10</td></tr>
<tr><td>500–1,000ms</td><td>Acceptable</td><td>7 of 10</td></tr>
<tr><td>1,000–1,500ms</td><td>Slow</td><td>4 of 10</td></tr>
<tr><td>&gt; 1,500ms</td><td>Very slow</td><td>0 of 10</td></tr>
</tbody>
</table>

<h2>How to improve</h2>
<ol>
<li><strong>Use a CDN</strong> - It answers from a server near the visitor or the bot</li>
<li><strong>Optimise server-side rendering</strong> — Reduce database queries and computation per request</li>
<li><strong>Enable HTTP/2 or HTTP/3</strong> — Faster protocol negotiation reduces overhead</li>
<li><strong>Implement caching</strong> — Cache pages at the CDN or reverse proxy level</li>
</ol>

<div class="tip">
<h3>💡 Quick win</h3>
<p>If your TTFB is over 1 second, enabling a CDN (Cloudflare's free tier works) can make it faster. Measure again after the change.</p>
</div>`,
  },

  {
    title: 'AI Meta Directives: Controlling How AI Uses Your Content',
    slug: 'ai-meta-directives',
    helpCategory: 'crawlability',
    helpOrder: 30,
    metricKey: 'crawl-ai-meta-directives',
    excerpt: 'What the noai, noimageai and noindex tags do, and who follows them.',
    content: `
<h2>What it measures</h2>
<p>This check looks for <strong>meta robot directives</strong> that restrict AI usage — including <code>noai</code>, <code>noimageai</code>, and <code>noindex</code> in both meta tags and X-Robots-Tag HTTP headers.</p>

<h2>Why it matters for AI</h2>
<p><code>noindex</code> keeps a page out of Google, and <code>nosnippet</code> keeps its text out of <a href="https://developers.google.com/search/docs/crawling-indexing/robots-meta-tag">Google's AI answers</a>. <code>noai</code> is a wish that DeviantArt started in 2022. We know of no large AI company that says it follows it. A template or a plugin can add such a tag, so check if you want it.</p>

<table>
<thead><tr><th>Directive</th><th>What it asks</th><th>What is known</th></tr></thead>
<tbody>
<tr><td><code>noai</code></td><td>AI systems should not use this content</td><td>We know of no large AI company that says it follows it</td></tr>
<tr><td><code>noimageai</code></td><td>AI should not use images for training</td><td>We know of no large AI company that says it follows it</td></tr>
<tr><td><code>noindex</code></td><td>Don't index this page at all</td><td>Google follows it</td></tr>
</tbody>
</table>

<h2>How to improve</h2>
<ol>
<li><strong>Remove noai and noimageai</strong> - if you do not want to ask AI systems to stay away. One of them, or both, cost 4 of our 100 crawlability points. Of the tags in this table, only noindex limits the score, to 30</li>
<li><strong>Check for inherited directives</strong> — SEO plugins and templates sometimes add these by default</li>
<li><strong>Be strategic with noindex</strong> — Use it only for pages that truly shouldn't be indexed (admin pages, thank-you pages)</li>
<li><strong>Check X-Robots-Tag headers</strong> — Directives can be set at the server level without any HTML changes</li>
</ol>

<div class="tip">
<h3>💡 Quick win</h3>
<p>View your page source and search for "noai" or "noindex" - if you find one that you did not want, remove it.</p>
</div>`,
  },

  {
    title: 'HTML Payload Size: How Big Your Page Is',
    slug: 'html-payload-size',
    helpCategory: 'crawlability',
    helpOrder: 80,
    metricKey: 'crawl-html-payload-size',
    excerpt: 'How we score the size of your HTML, and which limits are known.',
    content: `
<h2>What it measures</h2>
<p>This check measures the total size of your page's <strong>HTML response</strong> (in KB) and DOM element count. A large page takes longer to download.</p>

<h2>Why it matters for AI</h2>
<p><a href="https://developers.google.com/search/docs/crawling-indexing/googlebot">Googlebot reads the first 2 MB</a> for Search. OpenAI, Anthropic and Perplexity do not publish a limit. A smaller page is faster, and an AI agent pays for every word it reads. Under 150 KB gets full points. This limit is our own choice.</p>

<table>
<thead><tr><th>HTML Size</th><th>Rating</th><th>Points</th></tr></thead>
<tbody>
<tr><td>&lt; 150 KB</td><td>Good</td><td>7 of 7</td></tr>
<tr><td>150–300 KB</td><td>Moderate</td><td>6 to 7 of 7</td></tr>
<tr><td>&gt; 300 KB</td><td>Large</td><td>Fewer points for each KB, about 4 of 7 at 600 KB</td></tr>
</tbody>
</table>

<h2>How to improve</h2>
<ol>
<li><strong>Remove inline CSS and JS</strong> — Move styles and scripts to external files</li>
<li><strong>Reduce DOM complexity</strong> — Simplify nested div structures</li>
<li><strong>Remove HTML comments and whitespace</strong> — Enable HTML minification</li>
<li><strong>Move inline images to files</strong> - An image inside the HTML makes it much larger</li>
<li><strong>Keep your text in the HTML</strong> - Many AI bots miss text that JavaScript loads later</li>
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
    excerpt: 'What a bot gets from a page with a paywall, and what Google recommends.',
    content: `
<h2>What it measures</h2>
<p>This check scans for <strong>paywall indicators</strong> — CSS classes, JavaScript patterns, Schema.org <code>isAccessibleForFree: false</code> markup, and content truncation text like "Subscribe to continue reading".</p>

<h2>Why it matters for AI</h2>
<p>A bot without a login gets only the free part of the page. It can still quote that part. Google recommends <a href="https://developers.google.com/search/docs/appearance/flexible-sampling">a free lead-in or some free articles per month</a>.</p>

<h2>How to improve</h2>
<ol>
<li><strong>Put a clear summary in the free part</strong> - it says what the full text answers</li>
<li><strong>Use isAccessibleForFree schema</strong> - It tells Google which part is paid</li>
<li><strong>Consider metered access</strong> - Allow some free articles per month</li>
<li><strong>Create free companion content</strong> — Publish summaries or previews that AI can cite, linking to the full paywalled version</li>
</ol>

<div class="tip">
<h3>💡 Quick win</h3>
<p>Move your most important finding above the paywall.</p>
</div>`,
  },

  {
    title: 'Internal Links: Helping People and Bots Find Your Pages',
    slug: 'internal-links-crawlability',
    helpCategory: 'crawlability',
    helpOrder: 50,
    metricKey: 'crawl-internal-links',
    excerpt: 'How links between your own pages help people and bots find more of them.',
    content: `
<h2>What it measures</h2>
<p>This check evaluates whether your page has <strong>internal links</strong> — links pointing to other pages on your own site within the content body.</p>

<h2>Why it matters for AI</h2>
<p>People and bots follow links to find more pages. A page without a link to it is hard to find.</p>

<h2>How to improve</h2>
<ol>
<li><strong>Link to related pages naturally</strong> — When you mention a topic you've covered elsewhere, link to it</li>
<li><strong>Use descriptive anchor text</strong> — "Read our guide to SSR" is better than "click here"</li>
<li><strong>Ensure key pages are reachable within 2-3 clicks</strong> — Deep pages are harder for crawlers to find</li>
<li><strong>Add contextual links within paragraphs</strong> — Not just navigation, but in-content references</li>
</ol>

<div class="tip">
<h3>💡 Quick win</h3>
<p>Add 2-3 internal links to related pages within your article body, with words that say what the linked page is about.</p>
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
