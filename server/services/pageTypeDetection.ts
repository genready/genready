import { TextBudget } from '../utils/boundedText';
import { loadHtml } from '../utils/htmlDepth';
import { giveTurn } from '../utils/eventLoopTurns';
import { aiService } from './ai';
import { LOCAL_BUSINESS_SUBTYPES } from './googleRichResultRequirements';

export const PAGE_TYPES = [
  'Product',
  'Article',
  'BlogPosting',
  'NewsArticle',
  'Recipe',
  'JobPosting',
  'Event',
  'Course',
  'HowTo',
  'FAQPage',
  'VideoObject',
  'Review',
  'LocalBusiness',
  'Organization',
  'Person',
  'SoftwareApplication',
  'MobileApplication',
  'WebApplication',
  'Service',
  'RealEstateListing',
  'Vehicle',
  'Book',
  'Movie',
  'MusicAlbum',
  'Podcast',
  'CategoryPage',
  'CollectionPage',
  'SearchResultsPage',
  'ContactPage',
  'AboutPage',
  'ProfilePage',
  'CheckoutPage',
  'HomePage',
  'LandingPage',
  'Unknown',
] as const;

export type PageType = (typeof PAGE_TYPES)[number];

export interface PageTypeDetectionResult {
  likelyPageType: PageType;
  confidence: number;
  reasoning: string;
  alternativeTypes: Array<{ type: PageType; confidence: number }>;
  signals: {
    title: string;
    h1: string;
    ogType: string | null;
    urlPatterns: string[];
    contentIndicators: string[];
  };
}

const URL_PATTERN_MAPPING: Record<string, PageType[]> = {
  '/product': ['Product'],
  '/products': ['CategoryPage', 'CollectionPage'],
  '/shop': ['CategoryPage', 'Product'],
  '/store': ['CategoryPage', 'Product'],
  '/item': ['Product'],
  '/buy': ['Product'],
  '/blog': ['BlogPosting', 'Article'],
  '/post': ['BlogPosting', 'Article'],
  '/article': ['Article', 'NewsArticle'],
  '/news': ['NewsArticle', 'Article'],
  '/story': ['NewsArticle', 'Article'],
  '/recipe': ['Recipe'],
  '/recipes': ['CategoryPage', 'Recipe'],
  '/cooking': ['Recipe', 'HowTo'],
  '/job': ['JobPosting'],
  '/jobs': ['CategoryPage', 'JobPosting'],
  '/career': ['JobPosting'],
  '/careers': ['CategoryPage', 'JobPosting'],
  '/position': ['JobPosting'],
  '/event': ['Event'],
  '/events': ['CategoryPage', 'Event'],
  '/course': ['Course'],
  '/courses': ['CategoryPage', 'Course'],
  '/learn': ['Course', 'HowTo'],
  '/tutorial': ['HowTo', 'Article'],
  '/how-to': ['HowTo'],
  '/guide': ['HowTo', 'Article'],
  '/faq': ['FAQPage'],
  '/help': ['FAQPage', 'HowTo'],
  '/support': ['FAQPage', 'Service'],
  '/video': ['VideoObject'],
  '/watch': ['VideoObject'],
  '/review': ['Review'],
  '/reviews': ['CategoryPage', 'Review'],
  '/location': ['LocalBusiness'],
  '/store-locator': ['LocalBusiness'],
  '/about': ['AboutPage', 'Organization'],
  '/about-us': ['AboutPage', 'Organization'],
  '/company': ['Organization', 'AboutPage'],
  '/team': ['Organization', 'Person'],
  '/contact': ['ContactPage'],
  '/contact-us': ['ContactPage'],
  '/profile': ['ProfilePage', 'Person'],
  '/author': ['Person', 'ProfilePage'],
  '/app': ['SoftwareApplication', 'MobileApplication'],
  '/download': ['SoftwareApplication'],
  '/service': ['Service'],
  '/services': ['CategoryPage', 'Service'],
  '/category': ['CategoryPage'],
  '/collection': ['CollectionPage'],
  '/search': ['SearchResultsPage'],
  '/checkout': ['CheckoutPage'],
  '/cart': ['CheckoutPage'],
  '/book': ['Book', 'Product'],
  '/movie': ['Movie'],
  '/film': ['Movie'],
  '/music': ['MusicAlbum'],
  '/album': ['MusicAlbum'],
  '/podcast': ['Podcast'],
  '/episode': ['Podcast', 'VideoObject'],
  '/listing': ['RealEstateListing', 'Product'],
  '/property': ['RealEstateListing'],
  '/vehicle': ['Vehicle'],
  '/car': ['Vehicle'],
  '/topics': ['CollectionPage', 'CategoryPage'],
  '/trending': ['CollectionPage', 'CategoryPage'],
  '/trends': ['CollectionPage', 'CategoryPage'],
  '/tags': ['CollectionPage', 'CategoryPage'],
  '/directory': ['CollectionPage', 'CategoryPage'],
  '/list': ['CollectionPage', 'CategoryPage'],
  '/explore': ['CollectionPage', 'CategoryPage'],
  '/browse': ['CollectionPage', 'CategoryPage'],
  '/all': ['CollectionPage', 'CategoryPage'],
  '/archive': ['CollectionPage', 'CategoryPage'],
};

const OG_TYPE_MAPPING: Record<string, PageType> = {
  product: 'Product',
  article: 'Article',
  blog: 'BlogPosting',
  news: 'NewsArticle',
  website: 'HomePage',
  profile: 'ProfilePage',
  'video.movie': 'Movie',
  'video.episode': 'VideoObject',
  'video.other': 'VideoObject',
  'music.album': 'MusicAlbum',
  'music.song': 'MusicAlbum',
  book: 'Book',
  'business.business': 'LocalBusiness',
  place: 'LocalBusiness',
};

export function extractPageSignals(html: string, url: string): PageTypeDetectionResult['signals'] {
  const $ = loadHtml(html);

  const title = $('title').first().text().trim();
  const h1 = $('h1').first().text().trim();
  const ogType = $('meta[property="og:type"]').attr('content') || null;

  const urlPatterns: string[] = [];
  const urlPath = new URL(url).pathname.toLowerCase();

  for (const pattern of Object.keys(URL_PATTERN_MAPPING)) {
    // Direct substring match (e.g. /topics in /topics or /topics/foo)
    if (urlPath.includes(pattern)) {
      urlPatterns.push(pattern);
    } else {
      // Extract keyword from pattern (e.g. "topics" from "/topics")
      const keyword = pattern.replace(/^\//, '');
      // Match compound paths like /ai-topics, /all-topics, /trending_topics
      // but NOT /topicsfoo (must end at word boundary)
      const compoundRegex = new RegExp(
        `[-_]${keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:$|/)`,
        'i',
      );
      if (compoundRegex.test(urlPath)) {
        urlPatterns.push(pattern);
      }
    }
  }

  // Every element that a check below can match, collected in one scan of the page.
  const candidates = $(
    '[class], [itemprop], form[action*="cart"], time[datetime], video, a[href^="tel:"], nav a[href*="page="]',
  );
  const has = (selector: string) => candidates.is(selector);
  const contentIndicators: string[] = [];

  if (has('[itemprop="price"], [class*="price"]')) {
    contentIndicators.push('price-element');
  }
  if (has('[itemprop="aggregateRating"], [class*="rating"]')) {
    contentIndicators.push('rating-element');
  }
  if (has('form[action*="cart"], [class*="add-to-cart"]')) {
    contentIndicators.push('add-to-cart');
  }
  if (has('[itemprop="datePublished"], time[datetime]')) {
    contentIndicators.push('date-published');
  }
  if (has('[itemprop="author"], [class*="author"]')) {
    contentIndicators.push('author-element');
  }
  if (has('[itemprop="ingredients"], [class*="ingredient"]')) {
    contentIndicators.push('recipe-ingredients');
  }
  if (has('[itemprop="recipeInstructions"], [class*="instruction"]')) {
    contentIndicators.push('recipe-instructions');
  }
  if (has('video, [class*="video-player"]')) {
    contentIndicators.push('video-element');
  }
  if (has('[itemprop="jobTitle"], [class*="salary"]')) {
    contentIndicators.push('job-posting');
  }
  if (has('[itemprop="startDate"], [class*="event-date"]')) {
    contentIndicators.push('event-date');
  }
  if (has('[itemprop="address"], [class*="location"]')) {
    contentIndicators.push('address-element');
  }
  if (has('[itemprop="telephone"], a[href^="tel:"]')) {
    contentIndicators.push('phone-element');
  }

  // Collection/listing page indicators
  const repeatingCards = candidates.filter(
    '[class*="card"], [class*="item"], [class*="tile"], [class*="listing"]',
  ).length;
  if (repeatingCards >= 5) {
    contentIndicators.push('repeating-cards');
  }
  const paginationLinks = candidates.filter(
    '[class*="pagination"], [class*="pager"], nav a[href*="page="]',
  ).length;
  if (paginationLinks > 0) {
    contentIndicators.push('pagination');
  }

  return {
    title,
    h1,
    ogType,
    urlPatterns,
    contentIndicators,
  };
}

function getHeuristicPageType(signals: PageTypeDetectionResult['signals']): {
  type: PageType;
  confidence: number;
} {
  if (signals.ogType && OG_TYPE_MAPPING[signals.ogType.toLowerCase()]) {
    return { type: OG_TYPE_MAPPING[signals.ogType.toLowerCase()], confidence: 0.7 };
  }

  if (
    signals.contentIndicators.includes('recipe-ingredients') ||
    signals.contentIndicators.includes('recipe-instructions')
  ) {
    return { type: 'Recipe', confidence: 0.8 };
  }

  if (
    signals.contentIndicators.includes('add-to-cart') &&
    signals.contentIndicators.includes('price-element')
  ) {
    return { type: 'Product', confidence: 0.85 };
  }

  if (signals.contentIndicators.includes('job-posting')) {
    return { type: 'JobPosting', confidence: 0.75 };
  }

  // Collection/listing pages: repeating cards + URL pattern or pagination
  if (
    signals.contentIndicators.includes('repeating-cards') &&
    (signals.contentIndicators.includes('pagination') ||
      signals.urlPatterns.some((p) =>
        [
          '/topics',
          '/trending',
          '/trends',
          '/tags',
          '/directory',
          '/list',
          '/explore',
          '/browse',
          '/all',
          '/archive',
        ].includes(p),
      ))
  ) {
    return { type: 'CollectionPage', confidence: 0.8 };
  }

  // Collection pages detected by URL pattern alone (e.g., /ai-topics, /trending)
  if (
    signals.urlPatterns.some((p) =>
      [
        '/topics',
        '/trending',
        '/trends',
        '/tags',
        '/directory',
        '/list',
        '/explore',
        '/browse',
        '/all',
        '/archive',
      ].includes(p),
    )
  ) {
    return { type: 'CollectionPage', confidence: 0.7 };
  }

  // Repeating cards with pagination but no specific URL pattern
  if (
    signals.contentIndicators.includes('repeating-cards') &&
    signals.contentIndicators.includes('pagination')
  ) {
    return { type: 'CollectionPage', confidence: 0.7 };
  }

  if (signals.urlPatterns.length > 0) {
    const firstPattern = signals.urlPatterns[0];
    const possibleTypes = URL_PATTERN_MAPPING[firstPattern];
    if (possibleTypes && possibleTypes.length > 0) {
      return { type: possibleTypes[0], confidence: 0.6 };
    }
  }

  const titleLower = signals.title.toLowerCase();
  const h1Lower = signals.h1.toLowerCase();

  if (titleLower.includes('recipe') || h1Lower.includes('recipe')) {
    return { type: 'Recipe', confidence: 0.7 };
  }
  if (titleLower.includes('buy') || titleLower.includes('shop') || titleLower.includes('$')) {
    return { type: 'Product', confidence: 0.6 };
  }
  if (titleLower.includes('blog') || titleLower.includes('article')) {
    return { type: 'Article', confidence: 0.6 };
  }
  if (titleLower.includes('how to') || h1Lower.includes('how to')) {
    return { type: 'HowTo', confidence: 0.7 };
  }
  if (titleLower.includes('faq') || h1Lower.includes('frequently asked')) {
    return { type: 'FAQPage', confidence: 0.8 };
  }
  if (titleLower.includes('contact') || h1Lower.includes('contact')) {
    return { type: 'ContactPage', confidence: 0.8 };
  }
  if (titleLower.includes('about') || h1Lower.includes('about us')) {
    return { type: 'AboutPage', confidence: 0.8 };
  }

  return { type: 'Unknown', confidence: 0.3 };
}

// ── Schema.org type → PageType mapping ──────────────────────────────────

const SCHEMA_TYPE_MAPPING: Record<string, PageType> = {
  Product: 'Product',
  Article: 'Article',
  BlogPosting: 'BlogPosting',
  NewsArticle: 'NewsArticle',
  Recipe: 'Recipe',
  JobPosting: 'JobPosting',
  Event: 'Event',
  Course: 'Course',
  HowTo: 'HowTo',
  FAQPage: 'FAQPage',
  VideoObject: 'VideoObject',
  Review: 'Review',
  LocalBusiness: 'LocalBusiness',
  Organization: 'Organization',
  Person: 'Person',
  SoftwareApplication: 'SoftwareApplication',
  MobileApplication: 'MobileApplication',
  WebApplication: 'WebApplication',
  Service: 'Service',
  RealEstateListing: 'RealEstateListing',
  Vehicle: 'Vehicle',
  Book: 'Book',
  Movie: 'Movie',
  MusicAlbum: 'MusicAlbum',
  Podcast: 'Podcast',
  CollectionPage: 'CollectionPage',
  ItemList: 'CollectionPage',
  SearchResultsPage: 'SearchResultsPage',
  ContactPage: 'ContactPage',
  AboutPage: 'AboutPage',
  ProfilePage: 'ProfilePage',
  CheckoutPage: 'CheckoutPage',
  // Additional schema.org subtypes
  TechArticle: 'Article',
  ScholarlyArticle: 'Article',
  MedicalWebPage: 'Article',
  QAPage: 'FAQPage',
  OfferCatalog: 'CollectionPage',
  DataCatalog: 'CollectionPage',
  ...Object.fromEntries([...LOCAL_BUSINESS_SUBTYPES].map((t) => [t, 'LocalBusiness' as const])),
};

// Generic schema types — used only as weak fallback
const GENERIC_SCHEMA_TYPES = new Set([
  'WebPage',
  'WebSite',
  'CreativeWork',
  'Thing',
  'BreadcrumbList',
]);

// Who runs the site. Many sites put this block first on every page, so on an
// inner page it must not hide the item the page is about (saatva.com:
// Organization, Product). On a home page the site is the subject: SEO plugins
// put Article, and agencies Product, on home pages too. Only LocalBusiness,
// a more specific kind of Organization, wins there.
const SITE_IDENTITY_TYPES = new Set(['Organization', 'Person']);
const HOME_ITEM_TYPES = new Set<PageType>(['LocalBusiness']);
// Not FAQPage: an FAQ section does not make a page an FAQ page.
const PAGE_ITEM_TYPES = new Set<PageType>([
  'Product',
  'Recipe',
  'Article',
  'BlogPosting',
  'NewsArticle',
  'Event',
  'JobPosting',
  'Course',
  'LocalBusiness',
]);

/** "/" or a language root such as "/en/" or "/pt-br". */
function isHomePath(url: string): boolean {
  try {
    return /^\/([a-z]{2}([-_][a-z]{2})?\/?)?$/i.test(new URL(url).pathname);
  } catch {
    return false;
  }
}

/**
 * Extract page type from Schema.org JSON-LD, microdata, and RDFa.
 */
function getSchemaPageType(
  html: string,
  url: string,
): { type: PageType; confidence: number } | null {
  const $ = loadHtml(html);
  const types: string[] = [];

  // 1. JSON-LD (highest quality signal)
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      const data = JSON.parse($(el).html() || '');
      const extractTypes = (obj: any) => {
        if (!obj) return;
        if (Array.isArray(obj)) {
          obj.forEach(extractTypes);
          return;
        }
        if (obj['@type']) {
          const t = Array.isArray(obj['@type']) ? obj['@type'] : [obj['@type']];
          types.push(...t.map((s: string) => s.replace(/^schema:/i, '')));
        }
        if (obj['@graph']) extractTypes(obj['@graph']);
      };
      extractTypes(data);
    } catch {
      /* malformed JSON-LD, skip */
    }
  });

  // 2. Microdata (itemtype attribute)
  $('[itemtype]').each((_, el) => {
    const itemtype = $(el).attr('itemtype') || '';
    const match = itemtype.match(/schema\.org\/(\w+)/);
    if (match) types.push(match[1]);
  });

  // 3. RDFa (typeof attribute)
  $('[typeof]').each((_, el) => {
    const rdfa = $(el).attr('typeof') || '';
    const match = rdfa.match(/schema:(\w+)|(\w+)/);
    if (match) types.push(match[1] || match[2]);
  });

  if (types.length === 0) return null;

  // Prefer the most specific type
  const specificTypes = types.filter((t) => !GENERIC_SCHEMA_TYPES.has(t) && SCHEMA_TYPE_MAPPING[t]);
  if (specificTypes.length > 0) {
    const itemTypes = isHomePath(url) ? HOME_ITEM_TYPES : PAGE_ITEM_TYPES;
    const item = specificTypes.find((t) => itemTypes.has(SCHEMA_TYPE_MAPPING[t]));
    const first = SITE_IDENTITY_TYPES.has(specificTypes[0]) && item ? item : specificTypes[0];
    return { type: SCHEMA_TYPE_MAPPING[first], confidence: 0.95 };
  }

  // Fall back to generic types with lower confidence
  const genericMatched = types.find((t) => GENERIC_SCHEMA_TYPES.has(t) && SCHEMA_TYPE_MAPPING[t]);
  if (genericMatched) {
    return { type: SCHEMA_TYPE_MAPPING[genericMatched], confidence: 0.5 };
  }

  return null;
}

const MAX_PARAGRAPHS_TEXT = 5_000_000;

/**
 * Compute structural ratios for more accurate classification.
 */
function getStructuralMetrics(html: string, url: string) {
  const $ = loadHtml(html);
  const origin = new URL(url).origin;

  const allText = $('body').text().replace(/\s+/g, ' ').trim();
  const totalWords = allText.split(/\s+/).length;

  const internalLinks = $(`a[href^="/"], a[href^="${origin}"]`).length;
  const h2Count = $('h2').length;
  const h3Count = $('h3').length;
  const listItemCount = $('li').length;
  const paragraphCount = $('p').length;

  const hasAuthorMeta =
    $('[itemprop="author"], [rel="author"], .author, .byline, meta[name="author"]').length > 0;
  const hasDateMeta =
    $('[itemprop="datePublished"], time[datetime], meta[property="article:published_time"]')
      .length > 0;

  // Count groups of 3+ sibling elements with the same tag+class pattern
  let repeatingGroupCount = 0;
  $('ul, ol, div, section, main').each((_, container) => {
    const children = $(container).children();
    if (children.length < 3) return;
    const classCounts: Record<string, number> = {};
    children.each((_, child) => {
      const tag = (child as any).tagName || '';
      const cls = $(child).attr('class')?.split(/\s+/).sort().join('.') || '';
      classCounts[`${tag}.${cls}`] = (classCounts[`${tag}.${cls}`] || 0) + 1;
    });
    for (const count of Object.values(classCounts)) {
      if (count >= 3) repeatingGroupCount += count;
    }
  });

  // Link-to-text ratio
  const linkToTextRatio = totalWords > 0 ? internalLinks / totalWords : 0;

  // Average paragraph length in words
  let avgParagraphWords = 0;
  if (paragraphCount > 0) {
    // One paragraph can hold others: past the budget they count as one word.
    const budget = new TextBudget(MAX_PARAGRAPHS_TEXT);
    const pTexts = $('p')
      .map((_, el) => budget.read(el).trim().split(/\s+/).length)
      .get();
    avgParagraphWords = pTexts.reduce((a: number, b: number) => a + b, 0) / pTexts.length;
  }

  return {
    internalLinks,
    h2Count,
    h3Count,
    listItemCount,
    paragraphCount,
    hasAuthorMeta,
    hasDateMeta,
    repeatingGroupCount,
    linkToTextRatio,
    avgParagraphWords,
    totalWords,
  };
}

export async function detectPageType(
  html: string,
  url: string,
  textContent?: string,
): Promise<PageTypeDetectionResult> {
  const signals = extractPageSignals(html, url);
  const heuristicResult = getHeuristicPageType(signals);
  await giveTurn();
  const schemaResult = getSchemaPageType(html, url);

  // ── Priority 1: Schema.org markup (author-declared, most reliable) ──
  if (schemaResult && schemaResult.confidence >= 0.9) {
    console.log(
      `[pageType] Schema.org declares "${schemaResult.type}" (confidence: ${schemaResult.confidence}) for ${url}`,
    );
    return {
      likelyPageType: schemaResult.type,
      confidence: schemaResult.confidence,
      reasoning: `Schema.org structured data declares this page as ${schemaResult.type}`,
      alternativeTypes:
        heuristicResult.type !== schemaResult.type
          ? [{ type: heuristicResult.type, confidence: heuristicResult.confidence }]
          : [],
      signals,
    };
  }

  // ── Priority 2: High-confidence heuristic (>=0.7) ──
  if (heuristicResult.confidence >= 0.7) {
    console.log(
      `[pageType] High-confidence heuristic: "${heuristicResult.type}" (${heuristicResult.confidence}) for ${url}`,
    );
    return {
      likelyPageType: heuristicResult.type,
      confidence: heuristicResult.confidence,
      reasoning: 'Determined via high-confidence heuristic signals',
      alternativeTypes: schemaResult
        ? [{ type: schemaResult.type, confidence: schemaResult.confidence }]
        : [],
      signals,
    };
  }

  // ── Priority 3: LLM classification (anchored with heuristic + structural metrics) ──
  try {
    const contentSample = textContent?.slice(0, 3000) || '';
    await giveTurn();
    const metrics = getStructuralMetrics(html, url);

    // Anchor the LLM with our best guess so it confirms or overrides
    const heuristicAnchor =
      heuristicResult.type !== 'Unknown'
        ? `\nOur heuristic analysis suggests this is a "${heuristicResult.type}" (confidence: ${heuristicResult.confidence}). Confirm or override with reasoning.`
        : '';

    const schemaNote = schemaResult
      ? `- Schema.org type found: ${schemaResult.type} (confidence: ${schemaResult.confidence})`
      : '- No Schema.org markup detected';

    const prompt = `Analyze this webpage and determine its type. You must respond ONLY with valid JSON, no other text.

Page Information:
- URL: ${url}
- Title: ${signals.title}
- H1: ${signals.h1}
- OG Type: ${signals.ogType || 'not specified'}
- URL Patterns detected: ${signals.urlPatterns.join(', ') || 'none'}
- Content indicators: ${signals.contentIndicators.join(', ') || 'none'}
${schemaNote}

Structural Signals:
- Internal links: ${metrics.internalLinks}
- H2: ${metrics.h2Count}, H3: ${metrics.h3Count}
- List items: ${metrics.listItemCount}, Paragraphs: ${metrics.paragraphCount}
- Author metadata: ${metrics.hasAuthorMeta}, Date metadata: ${metrics.hasDateMeta}
- Repeating similar elements: ${metrics.repeatingGroupCount}
- Link-to-text ratio: ${metrics.linkToTextRatio.toFixed(3)} (high = listing/nav page)
- Avg paragraph length: ${metrics.avgParagraphWords.toFixed(0)} words (long = article/prose, short = listing/cards)
${heuristicAnchor}

Content Sample:
${contentSample}

Classification guidance:
- CategoryPage/CollectionPage: pages that LIST multiple items (topics, products, articles, etc.) with links to detail pages. High internal link count, repeating card/item structures, short descriptions per item, high link-to-text ratio.
- Article/BlogPosting: single long-form content piece with author, date, continuous prose (avg paragraph >40 words). Usually one main topic discussed in depth.
- HomePage/LandingPage: entry point with mixed content, hero sections, CTAs.

Classify this page into ONE of these types:
Product, Article, BlogPosting, NewsArticle, Recipe, JobPosting, Event, Course, HowTo, FAQPage, VideoObject, Review, LocalBusiness, Organization, Person, SoftwareApplication, MobileApplication, WebApplication, Service, RealEstateListing, Vehicle, Book, Movie, MusicAlbum, Podcast, CategoryPage, CollectionPage, SearchResultsPage, ContactPage, AboutPage, ProfilePage, CheckoutPage, HomePage, LandingPage, Unknown

Respond with this exact JSON structure:
{
  "pageType": "THE_TYPE",
  "confidence": 0.0 to 1.0,
  "reasoning": "Brief explanation",
  "alternativeTypes": [{"type": "ALTERNATIVE_TYPE", "confidence": 0.0 to 1.0}]
}`;

    const response = await aiService.performSemanticAnalysis(prompt, 'page_type_detection', {
      temperature: 0,
    });

    let parsed: any;
    try {
      const jsonMatch = response.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        parsed = JSON.parse(jsonMatch[0]);
      } else {
        throw new Error('No JSON found in response');
      }
    } catch {
      return {
        likelyPageType: heuristicResult.type,
        confidence: heuristicResult.confidence,
        reasoning: 'Determined via heuristic analysis (AI parsing failed)',
        alternativeTypes: [],
        signals,
      };
    }

    // The page's own text is in the prompt, so take only answers in our vocabulary.
    const isPageType = (t: unknown): t is PageType =>
      (PAGE_TYPES as readonly unknown[]).includes(t);
    if (!isPageType(parsed?.pageType)) {
      return {
        likelyPageType: heuristicResult.type,
        confidence: heuristicResult.confidence,
        reasoning: 'Determined via heuristic analysis (AI answer was not a known page type)',
        alternativeTypes: [],
        signals,
      };
    }
    const confidence = Number(parsed.confidence);
    return {
      likelyPageType: parsed.pageType,
      confidence: confidence >= 0 && confidence <= 1 ? confidence : heuristicResult.confidence,
      reasoning: String(parsed.reasoning || 'AI semantic analysis'),
      alternativeTypes: Array.isArray(parsed.alternativeTypes)
        ? parsed.alternativeTypes.filter((a: { type?: unknown }) => isPageType(a?.type))
        : [],
      signals,
    };
  } catch (error) {
    console.error('AI page type detection failed, using heuristics:', error);
    return {
      likelyPageType: heuristicResult.type,
      confidence: heuristicResult.confidence,
      reasoning: 'Determined via heuristic analysis (AI unavailable)',
      alternativeTypes: [],
      signals,
    };
  }
}

export function detectPageTypeHeuristic(html: string, url: string): PageTypeDetectionResult {
  const signals = extractPageSignals(html, url);
  const heuristicResult = getHeuristicPageType(signals);

  return {
    likelyPageType: heuristicResult.type,
    confidence: heuristicResult.confidence,
    reasoning: 'Determined via heuristic analysis',
    alternativeTypes: [],
    signals,
  };
}

/**
 * Types a page declares about its main content, in the order to prefer them.
 * An embedded video makes a recipe page carry VideoObject too, and the
 * classifier picked VideoObject for BBC Good Food's pancake recipe, so the
 * page was judged against video rich-result rules and told it had no Recipe.
 */
const DECLARED_MAIN_TYPES: PageType[] = [
  'Recipe',
  'Product',
  'NewsArticle',
  'BlogPosting',
  'Article',
  'HowTo',
  'FAQPage',
  'Event',
  'JobPosting',
  'Course',
  'Review',
  'SoftwareApplication',
  'LocalBusiness',
];

/** Detections the page's own declaration should override. Home and landing pages are not among them. */
const OVERRIDABLE = new Set<string>(['VideoObject', 'Unknown']);

export function preferDeclaredMainType<T extends { likelyPageType: PageType; reasoning?: string }>(
  detection: T,
  declaredTypes: string[],
): T {
  if (!OVERRIDABLE.has(detection.likelyPageType)) return detection;
  const main = DECLARED_MAIN_TYPES.find((t) => declaredTypes.includes(t));
  if (!main) return detection;
  return {
    ...detection,
    likelyPageType: main,
    reasoning:
      `The page declares ${main} in its structured data, which describes its main content. ${detection.reasoning ?? ''}`.trim(),
  };
}
