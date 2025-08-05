import * as cheerio from 'cheerio';
import { analyzeSchemaMarkup } from './schemaService';
import { analyzeCrawlability, CrawlabilityReport } from './crawlabilityAnalysis';
import { Readability } from '@mozilla/readability';
import { JSDOM } from 'jsdom';

export interface DeterministicAnalysisResult {
  robots_txt_analysis: {
    accessible: boolean;
    allows_crawling: boolean;
    sitemap_references: string[];
  };
  sitemap_analysis: {
    xml_sitemap_found: boolean;
    sitemap_urls: string[];
    sitemap_errors: string[];
  };
  technical_trust_signals: {
    https_enabled: boolean;
    canonical_tag_present: boolean;
    meta_description_present: boolean;
    title_tag_present: boolean;
  };
  readability_metrics: {
    flesch_reading_ease: number;
    flesch_kincaid_grade: number;
    avg_sentence_length: number;
    complex_words_percentage: number;
    passive_voice_percentage: number;
  };
  structural_analysis: {
    heading_structure: {
      h1_count: number;
      h2_count: number;
      h3_count: number;
      h4_count: number;
      h5_count: number;
      h6_count: number;
      proper_hierarchy: boolean;
    };
    link_analysis: {
      internal_links: number;
      external_links: number;
      broken_links: number;
    };
    multimedia_analysis: {
      image_count: number;
      alt_text_coverage: number;
      video_count: number;
    };
  };
  schema_analysis: {
    schema_types_found: string[];
    structured_data_present: boolean;
    schema_errors: string[];
    detailed_schemas: any[];
    total_schemas_count: number;
  };
  authoritativeness_signals: {
    author_bio_present: boolean;
    contact_info_present: boolean;
    social_media_links: number;
    external_authority_links: number;
  };
  helpful_content_signals: {
    word_count: number;
    paragraphs_count: number;
    lists_count: number;
    table_count: number;
    faq_sections: number;
  };
  crawlability_analysis: CrawlabilityReport;
}

export async function performDeterministicAnalysis(url: string): Promise<DeterministicAnalysisResult> {
  try {
    // Fetch the HTML content
    const response = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; GenerativeReadiness/1.0; +https://generativereadiness.com/bot)'
      }
    });
    
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${response.statusText}`);
    }
    
    const html = await response.text();
    const $ = cheerio.load(html);
    
    // Analyze robots.txt
    const robotsAnalysis = await analyzeRobotsTxt(url);
    
    // Analyze sitemap
    const sitemapAnalysis = await analyzeSitemap(url);
    
    // Technical trust signals
    const technicalSignals = {
      https_enabled: url.startsWith('https://'),
      canonical_tag_present: $('link[rel="canonical"]').length > 0,
      meta_description_present: $('meta[name="description"]').length > 0,
      title_tag_present: $('title').length > 0,
    };
    
    // Readability metrics - extract main content text using Mozilla Readability
    const textContent = await extractMainContentWithReadability(html, url);
    const readabilityMetrics = calculateReadabilityMetrics(textContent);
    
    // Structural analysis
    const structuralAnalysis = {
      heading_structure: {
        h1_count: $('h1').length,
        h2_count: $('h2').length,
        h3_count: $('h3').length,
        h4_count: $('h4').length,
        h5_count: $('h5').length,
        h6_count: $('h6').length,
        proper_hierarchy: checkHeadingHierarchy($),
      },
      link_analysis: {
        internal_links: countInternalLinks($, url),
        external_links: countExternalLinks($, url),
        broken_links: 0, // Would need to check each link
      },
      multimedia_analysis: {
        image_count: $('img').length,
        alt_text_coverage: calculateAltTextCoverage($),
        video_count: $('video, iframe[src*="youtube"], iframe[src*="vimeo"]').length,
      },
    };
    
    // Schema analysis (enhanced)
    const schemaAnalysis = await analyzeSchemaMarkup(url, html);
    
    // Authoritativeness signals
    const authoritySignals = {
      author_bio_present: $('.author, .bio, [class*="author"], [id*="author"]').length > 0,
      contact_info_present: $('a[href^="mailto:"], a[href^="tel:"], .contact').length > 0,
      social_media_links: $('a[href*="facebook.com"], a[href*="twitter.com"], a[href*="linkedin.com"], a[href*="instagram.com"]').length,
      external_authority_links: countAuthorityLinks($),
    };
    
    // Helpful content signals
    const contentSignals = {
      word_count: textContent.split(/\s+/).length,
      paragraphs_count: $('p').length,
      lists_count: $('ul, ol').length,
      table_count: $('table').length,
      faq_sections: $('.faq, [class*="faq"], [id*="faq"]').length,
    };
    
    // Crawlability analysis (new module)
    const crawlabilityAnalysis = await analyzeCrawlability(url);
    
    return {
      robots_txt_analysis: robotsAnalysis,
      sitemap_analysis: sitemapAnalysis,
      technical_trust_signals: technicalSignals,
      readability_metrics: readabilityMetrics,
      structural_analysis: structuralAnalysis,
      schema_analysis: schemaAnalysis,
      authoritativeness_signals: authoritySignals,
      helpful_content_signals: contentSignals,
      crawlability_analysis: crawlabilityAnalysis,
    };
    
  } catch (error) {
    console.error('Error in deterministic analysis:', error);
    throw error;
  }
}

async function analyzeRobotsTxt(url: string) {
  try {
    const robotsUrl = new URL('/robots.txt', url).toString();
    const response = await fetch(robotsUrl);
    
    if (!response.ok) {
      return {
        accessible: false,
        allows_crawling: false,
        sitemap_references: [],
      };
    }
    
    const robotsContent = await response.text();
    const sitemapReferences = robotsContent.match(/Sitemap:\s*(.+)/gi) || [];
    
    return {
      accessible: true,
      allows_crawling: !robotsContent.includes('Disallow: /'),
      sitemap_references: sitemapReferences.map(ref => ref.replace(/Sitemap:\s*/i, '').trim()),
    };
  } catch {
    return {
      accessible: false,
      allows_crawling: false,
      sitemap_references: [],
    };
  }
}

async function analyzeSitemap(url: string) {
  try {
    const sitemapUrl = new URL('/sitemap.xml', url).toString();
    const response = await fetch(sitemapUrl);
    
    if (!response.ok) {
      return {
        xml_sitemap_found: false,
        sitemap_urls: [],
        sitemap_errors: ['XML sitemap not found at standard location'],
      };
    }
    
    const sitemapContent = await response.text();
    const $ = cheerio.load(sitemapContent, { xmlMode: true });
    const urls = $('url loc').map((_, el) => $(el).text()).get();
    
    return {
      xml_sitemap_found: true,
      sitemap_urls: urls,
      sitemap_errors: [],
    };
  } catch (error) {
    return {
      xml_sitemap_found: false,
      sitemap_urls: [],
      sitemap_errors: [`Error accessing sitemap: ${error}`],
    };
  }
}

/**
 * Extract main readable content from HTML using Mozilla's Readability library
 * This is the same technology that powers Firefox's Reader Mode and provides
 * much better content extraction than manual DOM parsing
 */
async function extractMainContentWithReadability(html: string, url: string): Promise<string> {
  try {
    // Create a JSDOM document from the HTML
    const dom = new JSDOM(html, { url });
    const document = dom.window.document;
    
    // Use Mozilla's Readability to extract the main article content
    const reader = new Readability(document);
    const article = reader.parse();
    
    if (article && article.textContent) {
      // Clean and return the extracted text content
      return cleanTextContent(article.textContent);
    }
    
    // Fallback to basic extraction if Readability fails
    return extractBasicContent(html);
    
  } catch (error) {
    console.warn('Readability extraction failed:', error);
    // Fallback to basic extraction
    return extractBasicContent(html);
  }
}

/**
 * Fallback content extraction for cases where Readability fails
 */
function extractBasicContent(html: string): string {
  const $ = cheerio.load(html);
  
  // Remove scripts, styles, and other non-content elements
  $('script, style, noscript, nav, header, footer, aside').remove();
  $('.nav, .navbar, .menu, .sidebar, .footer, .header').remove();
  $('.advertisement, .ads, .social-share, .comments').remove();
  
  // Try semantic HTML5 elements first
  let content = $('main').first();
  if (content.length > 0 && content.text().trim().length > 300) {
    return cleanTextContent(content.text());
  }
  
  content = $('article').first();
  if (content.length > 0 && content.text().trim().length > 300) {
    return cleanTextContent(content.text());
  }
  
  // Try common content selectors
  const contentSelectors = ['.content', '.main-content', '.post-content', '.entry-content', '#content'];
  for (const selector of contentSelectors) {
    const elem = $(selector).first();
    if (elem.length > 0 && elem.text().trim().length > 300) {
      return cleanTextContent(elem.text());
    }
  }
  
  // Extract paragraphs as last resort
  const paragraphs = $('p').map((_, el) => $(el).text().trim()).get();
  const validParagraphs = paragraphs.filter(p => p.length > 30);
  
  if (validParagraphs.length > 0) {
    return cleanTextContent(validParagraphs.join(' '));
  }
  
  // Very last resort
  return cleanTextContent($('body').text());
}

// Remove the Wikipedia-specific function since we want universal extraction

/**
 * Enhanced text cleaning specifically designed for readability analysis
 * Removes technical artifacts while preserving all readable content
 */
function cleanTextContent(text: string): string {
  if (!text) return '';
  
  return text
    // Decode HTML entities
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&[a-zA-Z0-9#]+;/g, ' ')
    
    // Remove URLs (they add noise to readability metrics)
    .replace(/https?:\/\/[^\s]+/g, ' ')
    .replace(/www\.[^\s]+/g, ' ')
    
    // Remove technical artifacts but preserve readable punctuation
    .replace(/[{}[\]<>]/g, ' ')
    .replace(/\|/g, ' ')
    .replace(/_{2,}/g, ' ')
    .replace(/-{3,}/g, ' ')
    .replace(/={3,}/g, ' ')
    
    // Remove excessive punctuation but preserve sentence structure
    .replace(/\.{3,}/g, '...')
    .replace(/!{2,}/g, '!')
    .replace(/\?{2,}/g, '?')
    
    // Clean up whitespace while preserving paragraph breaks
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n/g, '\n\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function calculateReadabilityMetrics(text: string) {
  if (!text || text.trim().length === 0) {
    return {
      flesch_reading_ease: 0,
      flesch_kincaid_grade: 0,
      avg_sentence_length: 0,
      complex_words_percentage: 0,
      passive_voice_percentage: 0,
    };
  }



  // Improved sentence splitting that handles abbreviations and decimals better
  const sentences = text
    .replace(/\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|Inc|Corp|Ltd|etc|vs|ie|eg)\./gi, (match) => match.replace('.', '<!DOT!>'))
    .replace(/\d+\.\d+/g, (match) => match.replace('.', '<!DOT!>'))
    .split(/[.!?]+/)
    .map(s => s.replace(/<!DOT!>/g, '.').trim())
    .filter(s => s.length > 3);
  
  // Better word extraction - exclude numbers and single characters
  const words = text
    .toLowerCase()
    .replace(/[^\w\s'-]/g, ' ')
    .split(/\s+/)
    .filter(word => word.length > 0 && /[a-z]/.test(word) && word.length > 1);
  
  if (sentences.length === 0 || words.length === 0) {
    return {
      flesch_reading_ease: 0,
      flesch_kincaid_grade: 0,
      avg_sentence_length: 0,
      complex_words_percentage: 0,
      passive_voice_percentage: 0,
    };
  }

  const syllables = words.reduce((count, word) => count + countSyllables(word), 0);
  
  const avgSentenceLength = words.length / sentences.length;
  const avgSyllablesPerWord = syllables / words.length;
  
  // Flesch Reading Ease - ensure reasonable bounds
  let fleschScore = 206.835 - (1.015 * avgSentenceLength) - (84.6 * avgSyllablesPerWord);
  
  // Flesch-Kincaid Grade Level
  let gradeLevel = (0.39 * avgSentenceLength) + (11.8 * avgSyllablesPerWord) - 15.59;
  
  // Complex words (3+ syllables) - but exclude common exceptions
  const complexWords = words.filter(word => {
    const syllableCount = countSyllables(word);
    // Don't count proper nouns, common long words, or contractions as complex
    if (syllableCount < 3) return false;
    if (word.includes("'")) return false; // contractions
    if (/^[A-Z]/.test(word)) return false; // proper nouns
    // Common long but simple words
    const simpleComplexWords = ['beautiful', 'wonderful', 'different', 'important', 'interesting', 'together', 'another', 'computer', 'telephone'];
    if (simpleComplexWords.includes(word.toLowerCase())) return false;
    return true;
  }).length;
  
  const complexWordsPercentage = (complexWords / words.length) * 100;
  
  return {
    flesch_reading_ease: Math.max(0, Math.min(100, fleschScore)),
    flesch_kincaid_grade: Math.max(0, gradeLevel),
    avg_sentence_length: parseFloat(avgSentenceLength.toFixed(1)),
    complex_words_percentage: parseFloat(complexWordsPercentage.toFixed(1)),
    passive_voice_percentage: estimatePassiveVoice(text),
  };
}

function countSyllables(word: string): number {
  if (!word || word.length === 0) return 0;
  
  word = word.toLowerCase().trim();
  
  // Handle single letter words
  if (word.length === 1) return 1;
  
  // Special cases for very short words with known syllable counts
  const shortWordExceptions: Record<string, number> = {
    // One syllable
    'a': 1, 'i': 1, 'the': 1, 'to': 1, 'be': 1, 'do': 1, 'go': 1, 'me': 1, 'we': 1, 'he': 1, 'she': 1,
    'was': 1, 'for': 1, 'and': 1, 'but': 1, 'can': 1, 'had': 1, 'his': 1,
    'her': 1, 'how': 1, 'now': 1, 'our': 1, 'out': 1, 'day': 1, 'get': 1, 'has': 1, 'him': 1, 'old': 1,
    'see': 1, 'two': 1, 'way': 1, 'who': 1, 'boy': 1, 'did': 1, 'its': 1, 'let': 1, 'put': 1, 'say': 1,
    'too': 1, 'use': 1, 'may': 1, 'new': 1, 'own': 1, 'one': 1, 'all': 1, 'man': 1, 'not': 1,
    // Two syllables
    'you': 1, 'are': 2, 'any': 2, 'many': 2, 'very': 2, 'over': 2, 'only': 2, 'being': 2,
    'after': 2, 'other': 2, 'little': 2, 'under': 2, 'never': 2, 'also': 2, 'into': 2
  };
  
  if (shortWordExceptions.hasOwnProperty(word)) {
    return shortWordExceptions[word];
  }
  
  // Clone the original word for suffix checking
  const originalWord = word;
  
  // Count vowel groups before any modifications
  let syllableCount = 0;
  let previousWasVowel = false;
  
  // First pass: count basic vowel groups
  for (let i = 0; i < word.length; i++) {
    const char = word[i];
    const isVowel = /[aeiouy]/i.test(char);
    
    if (isVowel && !previousWasVowel) {
      syllableCount++;
    }
    
    previousWasVowel = isVowel;
  }
  
  // Adjust for silent e at the end (but not in words like "the", "be")
  if (word.length > 3 && word.endsWith('e') && !word.endsWith('le')) {
    // Check if the e is likely silent
    if (word.match(/[^aeiou]e$/i) && !word.match(/[aeiou]{2,}e$/i)) {
      syllableCount--;
    }
  }
  
  // Add syllables for specific suffixes that create syllables
  // -ed only adds a syllable after d or t
  if (originalWord.match(/[dt]ed$/i)) {
    syllableCount++;
  }
  
  // -es adds a syllable after s, x, z, ch, sh
  if (originalWord.match(/(?:[sxz]|[cs]h)es$/i)) {
    syllableCount++;
  }
  
  // -le at end of word usually forms a syllable (table, simple, little)
  if (originalWord.endsWith('le') && word.length > 2) {
    // If we haven't already counted this as a vowel group
    if (!originalWord.match(/[aeiou]le$/i)) {
      syllableCount++;
    }
  }
  
  // -y at end acts as a vowel if preceded by consonant
  if (originalWord.match(/[^aeiou]y$/i)) {
    // Only add if we haven't already counted it
    const beforeY = originalWord.slice(0, -1);
    const yGroupCounted = beforeY.match(/[aeiou]$/i);
    if (!yGroupCounted) {
      syllableCount++;
    }
  }
  
  // Special patterns that often indicate extra syllables
  // -tion, -sion always form syllables
  if (originalWord.match(/t(ion|ious)$/i) || originalWord.match(/s(ion|ious)$/i)) {
    // These usually result in 2 syllables for the suffix
    const baseCount = countVowelGroups(originalWord.replace(/[ts](ion|ious)$/i, ''));
    syllableCount = Math.max(syllableCount, baseCount + 2);
  }
  
  // -eous, -ious are usually 2 syllables
  if (originalWord.match(/[^ts](eous|ious)$/i)) {
    const baseCount = countVowelGroups(originalWord.replace(/(eous|ious)$/i, ''));
    syllableCount = Math.max(syllableCount, baseCount + 2);
  }
  
  // -ia, -io at end usually count as 2 syllables
  if (originalWord.match(/[^aeiou](ia|io)$/i)) {
    syllableCount++;
  }
  
  // Minimum of 1 syllable per word
  return Math.max(1, syllableCount);
}

// Helper function to count vowel groups
function countVowelGroups(word: string): number {
  let count = 0;
  let previousWasVowel = false;
  
  for (let i = 0; i < word.length; i++) {
    const char = word[i];
    const isVowel = /[aeiouy]/i.test(char);
    
    if (isVowel && !previousWasVowel) {
      count++;
    }
    
    previousWasVowel = isVowel;
  }
  
  return count;
}

function estimatePassiveVoice(text: string): number {
  // More comprehensive passive voice detection
  const passivePatterns = [
    /\b(is|are|was|were|being|been|be)\s+\w*ed\b/gi,          // simple past participle
    /\b(is|are|was|were|being|been|be)\s+\w*en\b/gi,          // irregular past participles
    /\b(is|are|was|were|being|been|be)\s+(taken|given|written|spoken|broken|chosen|frozen|stolen)/gi,
    /\b(has|have|had)\s+been\s+\w*ed\b/gi,                    // perfect passive
    /\b(has|have|had)\s+been\s+\w*en\b/gi,                    // perfect passive irregular
    /\b(will|would|can|could|may|might|must|should)\s+be\s+\w*ed\b/gi, // modal passive
    /\b(will|would|can|could|may|might|must|should)\s+be\s+\w*en\b/gi  // modal passive irregular
  ];
  
  let totalMatches = 0;
  passivePatterns.forEach(pattern => {
    const matches = text.match(pattern) || [];
    totalMatches += matches.length;
  });
  
  const sentences = text.split(/[.!?]+/).filter(s => s.trim().length > 3);
  if (sentences.length === 0) return 0;
  
  return Math.min(100, (totalMatches / sentences.length) * 100);
}

function checkHeadingHierarchy($: cheerio.CheerioAPI): boolean {
  const headings = $('h1, h2, h3, h4, h5, h6').toArray();
  let previousLevel = 0;
  
  for (const heading of headings) {
    const currentLevel = parseInt(heading.tagName.charAt(1));
    if (currentLevel > previousLevel + 1) {
      return false; // Heading level skipped
    }
    previousLevel = currentLevel;
  }
  
  return true;
}

function countInternalLinks($: cheerio.CheerioAPI, baseUrl: string): number {
  const domain = new URL(baseUrl).hostname;
  return $('a[href]').filter((_, el) => {
    const href = $(el).attr('href');
    if (!href) return false;
    if (href.startsWith('/')) return true;
    if (href.startsWith('#')) return false;
    try {
      return new URL(href).hostname === domain;
    } catch {
      return false;
    }
  }).length;
}

function countExternalLinks($: cheerio.CheerioAPI, baseUrl: string): number {
  const domain = new URL(baseUrl).hostname;
  return $('a[href]').filter((_, el) => {
    const href = $(el).attr('href');
    if (!href) return false;
    if (href.startsWith('/') || href.startsWith('#')) return false;
    try {
      return new URL(href).hostname !== domain;
    } catch {
      return false;
    }
  }).length;
}

function calculateAltTextCoverage($: cheerio.CheerioAPI): number {
  const images = $('img');
  const imagesWithAlt = images.filter((_, img) => {
    const alt = $(img).attr('alt');
    return !!(alt && alt.trim().length > 0);
  });
  return images.length > 0 ? (imagesWithAlt.length / images.length) * 100 : 0;
}



function countAuthorityLinks($: cheerio.CheerioAPI): number {
  const authorityDomains = [
    'wikipedia.org', 'gov', 'edu', 'reuters.com', 'bbc.com', 'cnn.com',
    'nytimes.com', 'wsj.com', 'forbes.com', 'harvard.edu', 'mit.edu'
  ];
  
  return $('a[href]').filter((_, el) => {
    const href = $(el).attr('href');
    if (!href) return false;
    try {
      const hostname = new URL(href).hostname.toLowerCase();
      return authorityDomains.some(domain => hostname.includes(domain));
    } catch {
      return false;
    }
  }).length;
}
