export interface MetricHelp {
  title: string;
  description: string;
  details: string;
  helpSlug?: string;
}

export const metricHelpContent: Record<string, MetricHelp> = {
  // === Category-level help ===
  'Density': {
    title: 'Information Density',
    description: 'How much useful information your content packs per word',
    details: 'Information Density measures the ratio of meaningful content (named entities, facts, numbers, specific claims) to total word count. AI systems prefer content that is packed with concrete, citable information rather than vague generalities. Pages with higher density are more likely to be quoted in AI-generated answers because they provide specific data points AI can reference. To improve density, replace filler phrases with concrete facts, add statistics, name specific people/companies/products, and include dates and numbers wherever relevant.',
  },
  'Factuality': {
    title: 'Factuality',
    description: 'Evidence and citations that prove your claims are trustworthy',
    details: 'Factuality measures how well your content backs up its claims with verifiable evidence. AI search engines strongly prefer content that cites sources, includes statistics, and links to authoritative references. Pages with outbound citations to credible sources signal to AI that your content is well-researched and trustworthy. To improve factuality, add links to your sources, include specific statistics with attribution, use blockquotes for expert quotes, and reference published studies or reports.',
  },
  'Structure': {
    title: 'Content Structure',
    description: 'How well-organized your content is for AI to parse and navigate',
    details: 'Structure measures how well your page is organized using HTML semantic elements — headings, lists, tables, and structured data markup. AI crawlers rely on proper heading hierarchy (H1→H2→H3) to understand your content\'s outline, and they extract tables and lists as structured data. Good structure makes your content easier for AI to parse, index, and cite specific sections. To improve, ensure a clean heading hierarchy without skips, add structured data (JSON-LD), use tables for comparative data, and include lists for step-by-step content.',
  },
  'Freshness': {
    title: 'Content Freshness',
    description: 'How recently your content was published or updated',
    details: 'Freshness measures how recently your content was published or last updated, plus how many temporal references (dates, years, "recently") appear in the text. AI systems increasingly prefer fresh content, especially for topics that change over time. Pages with clear publication dates and recent updates get prioritized in AI-generated answers. To improve freshness, add visible publication and modification dates using proper HTML time tags, reference current years and recent events, and regularly review and update older articles.',
    helpSlug: 'content-freshness-and-ai-readiness',
  },
  'Uniqueness': {
    title: 'Content Uniqueness',
    description: 'How original your content is compared to what AI has already seen',
    details: 'Uniqueness measures how original and distinctive your content is compared to other sources AI has already indexed. AI systems prefer to cite pages that offer novel perspectives, original research, or first-party data rather than content that rehashes what\'s already widely available. High uniqueness means AI is more likely to choose your page as a source. To improve uniqueness, add original research findings, include proprietary data, share unique case studies, and avoid paraphrasing content that already exists elsewhere.',
  },

  // === Sub-metric help ===
  'Facts & Details': {
    title: 'Facts & Details',
    description: 'Ratio of named entities (people, places, brands, numbers) to total words',
    details: 'This metric counts how many named entities (people, places, brands, organizations, numbers, dates) appear relative to your total word count. A higher ratio means your content is rich in specific, citable information rather than vague statements. AI systems extract entities to build knowledge graphs and prefer content dense with identifiable facts. To improve, mention specific people, companies, locations, statistics, and dates throughout your content instead of using generic terms like "experts say" or "studies show."',
  },
  'Filler Words': {
    title: 'Filler Words',
    description: 'Percentage of filler words (stopwords, adjectives, adverbs) — lower is better',
    details: 'This metric measures the percentage of your content made up of filler words — excessive stopwords, vague adjectives, and unnecessary adverbs that dilute your key messages. A lower percentage means leaner, more focused content that AI can extract meaningful information from more efficiently. High bloat makes it harder for AI to identify your key claims. To improve, cut unnecessary qualifiers ("very," "really," "extremely"), replace vague descriptions with specific data, and trim sentences to their essential meaning.',
  },
  'Links to Sources': {
    title: 'Links to Sources',
    description: 'External links in your content body that cite sources',
    details: 'This metric counts the number of external links within your main content body that cite sources, research, or authoritative references. Outbound citations signal to AI that your content is well-researched and connected to the broader knowledge ecosystem. Pages that cite their sources are seen as more trustworthy and authoritative. To improve, link to the original sources of any statistics you mention, reference studies and reports, and link to authoritative sources when making claims about industry trends or best practices.',
  },
  'Topic Focus': {
    title: 'Topic Focus',
    description: 'How well your body content matches what the title promises',
    details: 'Semantic Cohesion measures the alignment between your page title/headings and the actual body content. If your title promises "10 Tips for Better SEO" but the content wanders into unrelated topics, cohesion drops. AI uses this to assess whether your page truly delivers on what it claims to cover. High cohesion means AI can confidently cite your page for the topic it addresses. To improve, ensure every section relates back to your main topic, remove tangential content, and make sure your title accurately reflects what the article covers.',
  },

  'Heading Structure': {
    title: 'Heading Structure',
    description: 'Proper H1→H2→H3 hierarchy without skips or duplicates',
    details: 'This metric checks whether your HTML heading structure follows a clean hierarchy — a single H1, followed by H2 sections, with H3 subsections nested properly. AI crawlers use heading hierarchy to understand your content\'s outline and determine what each section covers. Skipping levels (H1→H3) or having duplicate headings confuses AI parsers. To improve, ensure exactly one H1 tag (your page title), use H2 for main sections, H3 for subsections, and never skip heading levels.',
    helpSlug: 'how-ai-crawlers-read-your-website',
  },
  'Tables and Lists': {
    title: 'Tables and Lists',
    description: 'Percentage of content inside tables, lists, and structured elements',
    details: 'This metric measures what percentage of your content is organized inside HTML tables, ordered/unordered lists, and definition lists. AI systems love structured content because it\'s easy to parse and extract into direct answers. Content in tables and lists is more likely to be featured in AI-generated responses. To improve, convert comparative information into tables, use ordered lists for step-by-step processes, use unordered lists for feature lists or key points, and add summary tables for data-heavy sections.',
    helpSlug: 'how-ai-crawlers-read-your-website',
  },
  'Schema Markup': {
    title: 'Schema Markup',
    description: 'Whether valid structured data markup exists on the page',
    details: 'This metric checks whether your page includes JSON-LD structured data — machine-readable markup that explicitly tells AI what your content is about, who wrote it, when it was published, and what type of content it is (Article, Product, FAQ, etc.). Structured data gives AI systems high-confidence metadata they can use without guessing. To improve, add an Article or WebPage schema with author, datePublished, dateModified, and headline properties. Use Google\'s Structured Data Testing Tool to validate your markup.',
    helpSlug: 'how-ai-crawlers-read-your-website',
  },
  'Meta Tags': {
    title: 'Meta Tags',
    description: 'Completeness of meta description, Open Graph tags, and semantic HTML',
    details: 'This metric evaluates the completeness of your page\'s metadata — meta description, Open Graph tags (og:title, og:description, og:image), Twitter cards, canonical URL, and semantic HTML5 elements. Complete metadata helps AI systems understand your content\'s purpose and context before even reading the body. Missing or incomplete metadata means AI has to guess. To improve, add a descriptive meta description (150-160 characters), include all required Open Graph tags, add a canonical URL, and use semantic HTML5 elements like <article>, <main>, and <time>.',
  },
  'Recent References': {
    title: 'Recent References',
    description: 'References to recent dates, years, and time-related words',
    details: 'This metric counts temporal references in your content — mentions of specific years, months, dates, and time-related words like "recently," "this year," or "2024." These references help AI assess whether your content discusses current information or outdated topics. Pages with frequent temporal markers signal active, up-to-date coverage. To improve, reference specific dates when citing statistics, mention the current year when discussing trends, and use phrases like "as of March 2024" to anchor information in time.',
    helpSlug: 'content-freshness-and-ai-readiness',
  },
  'Word Variety': {
    title: 'Word Variety',
    description: 'Vocabulary richness — ratio of unique words to total words',
    details: 'Type-Token Ratio (TTR) measures your vocabulary richness — the ratio of unique words to total words. Higher diversity signals original, naturally-written content rather than keyword-stuffed or template-generated text. AI systems use lexical diversity as a quality signal to distinguish human-quality content from thin, repetitive pages. To improve, vary your word choices, use synonyms instead of repeating the same terms, and write naturally rather than optimizing for specific keyword density.',
  },
  'Detail Per Sentence': {
    title: 'Detail Per Sentence',
    description: 'Percentage of sentences that are packed with specific facts and entities',
    details: 'This metric measures the per-sentence entity ratio — what percentage of your sentences are information-rich versus thin filler. AI systems extract knowledge sentence by sentence, so pages where most sentences contain named entities, numbers, or specific claims are far more useful as sources. A high score means most of your sentences carry real information. To improve, merge thin filler sentences into adjacent information-rich ones, and replace vague statements with sentences containing specific names, numbers, or data points.',
  },
  'Key Facts First': {
    title: 'Key Facts First',
    description: 'Whether the most important facts appear early in each section',
    details: 'This metric measures whether your content follows the inverted pyramid structure — putting the most important facts in the first sentences of each section rather than burying them later. AI search engines often prioritize the first 2-3 sentences during retrieval, so if key information is at the bottom of a section, AI may miss it entirely. To improve, lead each section with its core claim or data point, then provide supporting context and background afterward.',
    helpSlug: 'how-ai-crawlers-read-your-website',
  },
  'Clear Subjects': {
    title: 'Clear Subjects',
    description: 'Whether paragraphs name their subject instead of relying on pronouns',
    details: 'This metric measures whether your paragraphs re-state the subject entity instead of relying on ambiguous pronouns like "he," "she," "it," or "they." When AI chunks your text into passages for retrieval, a paragraph that starts with "It also provides…" is meaningless without the preceding context. Each paragraph should be self-contained by naming the subject at least once. To improve, re-state the subject name at the start of each paragraph and avoid opening sentences with pronouns that reference a different paragraph.',
  },
  'Content Repetition': {
    title: 'Content Repetition',
    description: 'Adjacent sentences that say the same thing — lower is better',
    details: 'This metric measures adjacent sentence similarity using semantic embeddings to flag sentences that essentially say the same thing. Redundant sentences waste the reader\'s time and signal low-quality content to AI systems. Each sentence should introduce new information rather than rephrasing what was just said. To improve, review flagged sentence pairs and either merge them into one stronger sentence or cut the weaker one entirely.',
  },

};


