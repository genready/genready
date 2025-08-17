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

// Keep original function for backward compatibility
export async function performDeterministicAnalysis(url: string): Promise<DeterministicAnalysisResult> {
  return performDeterministicAnalysisOptimized(url);
}

/**
 * Optimized version with pre-fetched HTML support
 */
export async function performDeterministicAnalysisOptimized(url: string, preloadedHtml?: string): Promise<DeterministicAnalysisResult> {
  const perfStart = Date.now();
  
  try {
    // Use preloaded HTML if available, otherwise fetch
    let html: string;
    if (preloadedHtml) {
      html = preloadedHtml;
      console.log(`[PERF] Using preloaded HTML for ${url}`);
    } else {
      const fetchStart = Date.now();
      const response = await fetch(url, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; GenerativeReadiness/1.0; +https://generativereadiness.com/bot)'
        },
        signal: AbortSignal.timeout(10000) // 10 second timeout
      });
      
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      }
      
      html = await response.text();
      console.log(`[PERF] HTML fetched in ${Date.now() - fetchStart}ms`);
    }
    
    const $ = cheerio.load(html);
    
    // Run parallel analyses for better performance
    const parallelAnalysisStart = Date.now();
    const [
      robotsResult,
      sitemapResult,
      textContent,
      schemaResult,
      crawlabilityResult
    ] = await Promise.allSettled([
      analyzeRobotsTxt(url),
      analyzeSitemap(url),
      extractMainContentWithReadability(html, url),
      analyzeSchemaMarkup(url, html),
      analyzeCrawlability(url)
    ]);
    
    console.log(`[PERF] Parallel analyses completed in ${Date.now() - parallelAnalysisStart}ms`);
    
    // Process text content and calculate readability (if extraction succeeded)
    const extractedText = textContent.status === 'fulfilled' ? textContent.value : '';
    const readabilityMetrics = extractedText ? calculateReadabilityMetrics(extractedText) : {
      flesch_reading_ease: 0,
      flesch_kincaid_grade: 0,
      avg_sentence_length: 0,
      complex_words_percentage: 0,
      passive_voice_percentage: 0,
    };
    
    // Technical trust signals (fast, synchronous)
    const technicalSignals = {
      https_enabled: url.startsWith('https://'),
      canonical_tag_present: $('link[rel="canonical"]').length > 0,
      meta_description_present: $('meta[name="description"]').length > 0,
      title_tag_present: $('title').length > 0,
    };
    
    // Structural analysis (fast, synchronous)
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
        broken_links: 0,
      },
      multimedia_analysis: {
        image_count: $('img').length,
        alt_text_coverage: calculateAltTextCoverage($),
        video_count: $('video, iframe[src*="youtube"], iframe[src*="vimeo"]').length,
      },
    };
    
    // Authoritativeness signals (fast, synchronous)
    const authoritySignals = {
      author_bio_present: $('.author, .bio, [class*="author"], [id*="author"]').length > 0,
      contact_info_present: $('a[href^="mailto:"], a[href^="tel:"], .contact').length > 0,
      social_media_links: $('a[href*="facebook.com"], a[href*="twitter.com"], a[href*="linkedin.com"], a[href*="instagram.com"]').length,
      external_authority_links: countAuthorityLinks($),
    };
    
    // Helpful content signals
    const contentSignals = {
      word_count: extractedText.split(/\s+/).length,
      paragraphs_count: $('p').length,
      lists_count: $('ul, ol').length,
      table_count: $('table').length,
      faq_sections: $('.faq, [class*="faq"], [id*="faq"]').length,
    };
    
    // Process results from parallel operations with fallbacks
    const robotsAnalysis = robotsResult.status === 'fulfilled' 
      ? robotsResult.value 
      : { accessible: false, allows_crawling: false, sitemap_references: [] };
      
    const sitemapAnalysis = sitemapResult.status === 'fulfilled'
      ? sitemapResult.value
      : { xml_sitemap_found: false, sitemap_urls: [], sitemap_errors: [] };
      
    const schemaAnalysis = schemaResult.status === 'fulfilled'
      ? schemaResult.value
      : { 
          schema_types_found: [], 
          structured_data_present: false, 
          schema_errors: [],
          detailed_schemas: [],
          total_schemas_count: 0
        };
      
    const crawlabilityAnalysis = crawlabilityResult.status === 'fulfilled'
      ? crawlabilityResult.value
      : {
          httpsAnalysis: { status: 'Fail', message: 'Analysis failed', recommendation: 'Please retry' },
          robotsAnalysis: { 
            status: 'Fail', 
            message: 'Analysis failed', 
            recommendation: 'Please retry',
            isAccessible: false,
            blockedGenerativeAgents: [],
            robotsUrl: `${url}/robots.txt`
          },
          sitemapAnalysis: { 
            status: 'Fail', 
            message: 'Analysis failed', 
            recommendation: 'Please retry',
            sitemapUrl: null,
            isAccessibleAndValid: false
          },
          schemaAnalysis: { 
            status: 'Fail', 
            message: 'Analysis failed', 
            recommendation: 'Please retry',
            detectedSchemas: []
          },
          overallScore: 0,
          summary: 'Analysis could not be completed'
        } as CrawlabilityReport;
    
    console.log(`[PERF] Total deterministic analysis time: ${Date.now() - perfStart}ms`);
    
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



  // Improved sentence splitting that handles abbreviations, decimals, and line breaks
  const sentences = text
    .replace(/\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|Inc|Corp|Ltd|etc|vs|ie|eg)\./gi, (match) => match.replace('.', '<!DOT!>'))
    .replace(/\d+\.\d+/g, (match) => match.replace('.', '<!DOT!>'))
    // Split on periods, exclamation marks, question marks, AND line breaks
    .split(/[.!?\n]+/)
    .map(s => s.replace(/<!DOT!>/g, '.').trim())
    .filter(s => s.length > 0 && /\w/.test(s)); // Accept any sentence with at least one word character
  
  // Better word extraction - keep track of original case for proper noun detection
  const wordsWithCase = text
    .replace(/[^\w\s'-]/g, ' ')
    .split(/\s+/)
    .filter(word => word.length > 0 && /[a-z]/i.test(word));
  
  const words = wordsWithCase.map(w => w.toLowerCase());
  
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
  const complexWords = words.filter((word, index) => {
    const syllableCount = countSyllables(word);
    // Don't count words with fewer than 3 syllables
    if (syllableCount < 3) return false;
    
    // Check if it's a proper noun (using original case)
    const originalWord = wordsWithCase[index];
    if (/^[A-Z]/.test(originalWord)) return false;
    
    // Don't count contractions
    if (word.includes("'")) return false;
    
    // Expanded list of common long but simple words
    const simpleComplexWords = [
      'beautiful', 'wonderful', 'different', 'important', 'interesting', 
      'together', 'another', 'computer', 'telephone', 'remember', 
      'understand', 'yesterday', 'tomorrow', 'everyone', 'everything',
      'anything', 'anyone', 'somebody', 'everybody', 'nobody',
      'however', 'whenever', 'wherever', 'whatever', 'whichever',
      'afterwards', 'already', 'although', 'altogether', 'anywhere',
      'because', 'before', 'behind', 'between', 'consider',
      'continue', 'december', 'deliver', 'develop', 'eleven',
      'imagine', 'improve', 'include', 'november', 'october',
      'september', 'several', 'somebody', 'something', 'together',
      'understand', 'underneath', 'vacation', 'whatever', 'whenever'
    ];
    if (simpleComplexWords.includes(word)) return false;
    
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
  
  // Remove apostrophes but keep the word intact (e.g., "don't" -> "dont")
  word = word.replace(/'/g, '');
  
  // Handle single letter words
  if (word.length === 1) {
    // Single vowels are syllables, consonants are not (but we'll return 1 as minimum)
    return 1;
  }
  
  // Special known words with irregular syllable counts
  const specialCases: Record<string, number> = {
    // Common one-syllable words that might be miscounted
    'the': 1, 'be': 1, 'to': 1, 'of': 1, 'and': 1, 'in': 1, 'that': 1, 'have': 1,
    'for': 1, 'with': 1, 'as': 1, 'you': 1, 'do': 1, 'at': 1, 'this': 1, 'but': 1,
    'from': 1, 'they': 1, 'we': 1, 'say': 1, 'her': 1, 'she': 1, 'or': 1, 'an': 1,
    'will': 1, 'my': 1, 'one': 1, 'all': 1, 'would': 1, 'there': 1, 'their': 1,
    'are': 1, 'been': 1, 'has': 1, 'had': 1, 'were': 1, 'said': 1, 'each': 1,
    'which': 1, 'them': 1, 'than': 1, 'some': 1, 'time': 1, 'these': 1,
    // Two-syllable words
    'being': 2, 'only': 2, 'very': 2, 'over': 2, 'about': 2, 'after': 2, 'many': 2,
    'before': 2, 'any': 2, 'under': 2, 'never': 2, 'every': 2, 'even': 2,
    'also': 2, 'people': 2, 'into': 2, 'year': 2, 'between': 2, 'because': 2,
    'without': 2, 'against': 2, 'during': 2, 'always': 2, 'several': 2,
    // Three-syllable words
    'different': 3, 'another': 3, 'together': 3, 'important': 3, 'wonderful': 3,
    'however': 3, 'created': 3, 'following': 3, 'company': 3, 'possible': 3,
    'everything': 3, 'anything': 3, 'everyone': 3, 'becoming': 3,
    // Four or more syllable words
    'beautiful': 4, 'information': 4, 'technology': 4, 'algorithm': 4,
    'America': 4, 'community': 4, 'especially': 4, 'immediate': 4,
    'education': 4, 'necessary': 4, 'situation': 4, 'operation': 4,
    'experience': 4, 'development': 4, 'environment': 4,
    'understanding': 4, 'administration': 5, 'organization': 5,
    'communication': 5, 'implementation': 5, 'documentation': 5,
    'optimization': 5, 'recommendation': 5, 'responsibility': 6,
  };
  
  if (specialCases[word]) {
    return specialCases[word];
  }
  
  // Count vowel runs (consecutive vowels count as one syllable)
  let syllableCount = 0;
  let previousWasVowel = false;
  
  // First pass: count vowel groups
  for (let i = 0; i < word.length; i++) {
    const char = word[i];
    const isVowel = /[aeiouy]/i.test(char);
    
    if (isVowel) {
      // Start of a new vowel group
      if (!previousWasVowel) {
        syllableCount++;
      }
      previousWasVowel = true;
    } else {
      previousWasVowel = false;
    }
  }
  
  // Adjustments for silent endings and special patterns
  
  // Silent 'e' at the end (but not in words like "cafe" or "recipe")
  if (word.match(/[^aeiou]e$/i) && syllableCount > 1) {
    // Check if the 'e' is preceded by 'l' (like "table", "simple")
    if (word.match(/[^aeiou]le$/i)) {
      // Don't subtract for -le endings (they typically form a syllable)
    } else {
      syllableCount--;
    }
  }
  
  // 'ed' endings after consonants typically don't add a syllable
  // unless preceded by 't' or 'd' (like "created", "waited")
  if (word.match(/[^td]ed$/i) && syllableCount > 1) {
    syllableCount--;
  }
  
  // 'es' endings after consonants (like "fixes", "matches") 
  // only subtract if preceded by certain consonants
  if (word.match(/[^aeiouysxz]es$/i) && syllableCount > 1) {
    syllableCount--;
  }
  
  // Words ending in '-tion', '-sion', '-ious', '-eous' are usually pronounced
  // with specific syllable counts
  if (word.match(/tion$/i) || word.match(/sion$/i)) {
    // These endings are typically pronounced as one syllable, but we've already counted them
    // Ensure we have at least 2 syllables for these words
    syllableCount = Math.max(syllableCount, 2);
  }
  
  // 'ia', 'io' at the end typically counts as two syllables
  if (word.match(/[^aeiou][io]a$/i)) {
    syllableCount++;
  }
  
  // 'ium', 'ius' endings typically add syllables
  if (word.match(/i[ou][ms]$/i)) {
    syllableCount++;
  }
  
  // Minimum of 1 syllable per word
  return Math.max(1, syllableCount);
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
