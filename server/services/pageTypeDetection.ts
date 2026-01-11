import * as cheerio from 'cheerio';
import { aiService } from './ai';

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
  'Unknown'
] as const;

export type PageType = typeof PAGE_TYPES[number];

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
};

const OG_TYPE_MAPPING: Record<string, PageType> = {
  'product': 'Product',
  'article': 'Article',
  'blog': 'BlogPosting',
  'news': 'NewsArticle',
  'website': 'HomePage',
  'profile': 'ProfilePage',
  'video.movie': 'Movie',
  'video.episode': 'VideoObject',
  'video.other': 'VideoObject',
  'music.album': 'MusicAlbum',
  'music.song': 'MusicAlbum',
  'book': 'Book',
  'business.business': 'LocalBusiness',
  'place': 'LocalBusiness',
};

export function extractPageSignals(html: string, url: string): PageTypeDetectionResult['signals'] {
  const $ = cheerio.load(html);
  
  const title = $('title').first().text().trim();
  const h1 = $('h1').first().text().trim();
  const ogType = $('meta[property="og:type"]').attr('content') || null;
  
  const urlPatterns: string[] = [];
  const urlPath = new URL(url).pathname.toLowerCase();
  
  for (const pattern of Object.keys(URL_PATTERN_MAPPING)) {
    if (urlPath.includes(pattern)) {
      urlPatterns.push(pattern);
    }
  }
  
  const contentIndicators: string[] = [];
  
  if ($('[itemprop="price"]').length > 0 || $('[class*="price"]').length > 0) {
    contentIndicators.push('price-element');
  }
  if ($('[itemprop="aggregateRating"]').length > 0 || $('[class*="rating"]').length > 0) {
    contentIndicators.push('rating-element');
  }
  if ($('form[action*="cart"]').length > 0 || $('[class*="add-to-cart"]').length > 0) {
    contentIndicators.push('add-to-cart');
  }
  if ($('[itemprop="datePublished"]').length > 0 || $('time[datetime]').length > 0) {
    contentIndicators.push('date-published');
  }
  if ($('[itemprop="author"]').length > 0 || $('[class*="author"]').length > 0) {
    contentIndicators.push('author-element');
  }
  if ($('[itemprop="ingredients"]').length > 0 || $('[class*="ingredient"]').length > 0) {
    contentIndicators.push('recipe-ingredients');
  }
  if ($('[itemprop="recipeInstructions"]').length > 0 || $('[class*="instruction"]').length > 0) {
    contentIndicators.push('recipe-instructions');
  }
  if ($('video').length > 0 || $('[class*="video-player"]').length > 0) {
    contentIndicators.push('video-element');
  }
  if ($('[itemprop="jobTitle"]').length > 0 || $('[class*="salary"]').length > 0) {
    contentIndicators.push('job-posting');
  }
  if ($('[itemprop="startDate"]').length > 0 || $('[class*="event-date"]').length > 0) {
    contentIndicators.push('event-date');
  }
  if ($('[itemprop="address"]').length > 0 || $('[class*="location"]').length > 0) {
    contentIndicators.push('address-element');
  }
  if ($('[itemprop="telephone"]').length > 0 || $('a[href^="tel:"]').length > 0) {
    contentIndicators.push('phone-element');
  }
  
  return {
    title,
    h1,
    ogType,
    urlPatterns,
    contentIndicators
  };
}

function getHeuristicPageType(signals: PageTypeDetectionResult['signals']): { type: PageType; confidence: number } {
  if (signals.ogType && OG_TYPE_MAPPING[signals.ogType.toLowerCase()]) {
    return { type: OG_TYPE_MAPPING[signals.ogType.toLowerCase()], confidence: 0.7 };
  }
  
  if (signals.contentIndicators.includes('recipe-ingredients') || signals.contentIndicators.includes('recipe-instructions')) {
    return { type: 'Recipe', confidence: 0.8 };
  }
  
  if (signals.contentIndicators.includes('add-to-cart') && signals.contentIndicators.includes('price-element')) {
    return { type: 'Product', confidence: 0.85 };
  }
  
  if (signals.contentIndicators.includes('job-posting')) {
    return { type: 'JobPosting', confidence: 0.75 };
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

export async function detectPageType(html: string, url: string, textContent?: string): Promise<PageTypeDetectionResult> {
  const signals = extractPageSignals(html, url);
  const heuristicResult = getHeuristicPageType(signals);
  
  try {
    const contentSample = textContent?.slice(0, 3000) || '';
    
    const prompt = `Analyze this webpage and determine its type. You must respond ONLY with valid JSON, no other text.

Page Information:
- URL: ${url}
- Title: ${signals.title}
- H1: ${signals.h1}
- OG Type: ${signals.ogType || 'not specified'}
- URL Patterns detected: ${signals.urlPatterns.join(', ') || 'none'}
- Content indicators: ${signals.contentIndicators.join(', ') || 'none'}

Content Sample:
${contentSample}

Classify this page into ONE of these types:
Product, Article, BlogPosting, NewsArticle, Recipe, JobPosting, Event, Course, HowTo, FAQPage, VideoObject, Review, LocalBusiness, Organization, Person, SoftwareApplication, MobileApplication, WebApplication, Service, RealEstateListing, Vehicle, Book, Movie, MusicAlbum, Podcast, CategoryPage, CollectionPage, SearchResultsPage, ContactPage, AboutPage, ProfilePage, CheckoutPage, HomePage, LandingPage, Unknown

Respond with this exact JSON structure:
{
  "pageType": "THE_TYPE",
  "confidence": 0.0 to 1.0,
  "reasoning": "Brief explanation",
  "alternativeTypes": [{"type": "ALTERNATIVE_TYPE", "confidence": 0.0 to 1.0}]
}`;

    const response = await aiService.performSemanticAnalysis(prompt, 'page_type_detection');
    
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
        signals
      };
    }
    
    return {
      likelyPageType: parsed.pageType as PageType || heuristicResult.type,
      confidence: parsed.confidence || heuristicResult.confidence,
      reasoning: parsed.reasoning || 'AI semantic analysis',
      alternativeTypes: parsed.alternativeTypes || [],
      signals
    };
    
  } catch (error) {
    console.error('AI page type detection failed, using heuristics:', error);
    return {
      likelyPageType: heuristicResult.type,
      confidence: heuristicResult.confidence,
      reasoning: 'Determined via heuristic analysis (AI unavailable)',
      alternativeTypes: [],
      signals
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
    signals
  };
}
