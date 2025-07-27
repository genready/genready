import * as cheerio from 'cheerio';
import { analyzeSchemaMarkup } from './schemaService';
import { analyzeCrawlability, CrawlabilityReport } from './crawlabilityAnalysis';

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
    
    // Readability metrics - extract main content text
    const textContent = extractMainContent($);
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

function extractMainContent($: cheerio.CheerioAPI): string {
  // ULTRA-AGGRESSIVE removal of ALL non-content elements that users don't read
  $('script, style, noscript, iframe, embed, object, applet, canvas, svg, audio, video').remove();
  $('link, meta, title, head, base').remove(); // Remove HTML metadata completely
  $('nav, header, footer, aside, form, input, button, select, textarea, label').remove();
  
  // Remove by class patterns - anything that sounds like UI, navigation, or metadata
  $('[class*="nav"], [class*="menu"], [class*="sidebar"], [class*="header"], [class*="footer"]').remove();
  $('[class*="ad"], [class*="advertisement"], [class*="sponsor"], [class*="promo"]').remove();
  $('[class*="social"], [class*="share"], [class*="comment"], [class*="related"], [class*="recommendation"]').remove();
  $('[class*="breadcrumb"], [class*="pagination"], [class*="tag"], [class*="category"], [class*="meta"]').remove();
  $('[class*="author"], [class*="byline"], [class*="date"], [class*="time"], [class*="published"]').remove();
  $('[class*="caption"], [class*="credit"], [class*="source"], [class*="copyright"]').remove();
  $('[class*="widget"], [class*="toolbar"], [class*="controls"], [class*="overlay"]').remove();
  
  // Remove by role and attributes that indicate non-content
  $('[role="navigation"], [role="banner"], [role="complementary"], [role="contentinfo"]').remove();
  $('[role="toolbar"], [role="menubar"], [role="tablist"], [role="tab"]').remove();
  $('[aria-hidden="true"], [hidden], [style*="display:none"], [style*="visibility:hidden"]').remove();
  
  // Wikipedia-specific ultra-aggressive cleaning
  if ($('#mw-content-text').length > 0) {
    return extractWikipediaContent($);
  }
  
  // For other sites: Remove more UI elements
  $('.skip-link, .screen-reader-only, .visually-hidden, .sr-only').remove();
  $('table, .table, .data-table, .price-table, form').remove(); // Remove structured data displays
  
  // Target main content but clean it aggressively
  const contentSelectors = [
    'main article',
    '[role="main"] article', 
    '.main-content article',
    'main .content',
    'article .content',
    '.post-content',
    '.entry-content', 
    '.article-content',
    '.story-body'
  ];
  
  for (const selector of contentSelectors) {
    const content = $(selector).first();
    if (content.length > 0) {
      // Remove inline UI elements from the content area
      content.find('time, .byline, .author, .date, .meta, .tags, .share, .social').remove();
      content.find('small, .caption, .credit, .source, .disclaimer').remove();
      content.find('figure, .figure, img, .image, .photo, .gallery').remove(); // Remove visual elements
      
      const text = content.text().trim();
      if (text.length > 150) {
        return cleanText(text);
      }
    }
  }
  
  // Ultra-conservative paragraph extraction - only the purest content
  const pureParagraphs = $('p')
    .map((_, el) => {
      const $el = $(el);
      
      // Skip paragraphs that are likely UI elements based on parent context
      const parent = $el.parent();
      const parentClass = parent.attr('class') || '';
      const parentId = parent.attr('id') || '';
      
      if (parentClass.match(/(nav|menu|header|footer|sidebar|ad|social|meta|byline|caption)/i) ||
          parentId.match(/(nav|menu|header|footer|sidebar|ad|social|meta)/i)) {
        return null;
      }
      
      // Remove any inline non-content elements
      $el.find('time, .time, .date, .author, .byline, .meta, .share, .social').remove();
      $el.find('a[href*="javascript"], button, input, select, img, svg').remove();
      $el.find('small, .small, .caption, .credit, sup, .reference').remove();
      
      const text = $el.text().trim();
      
      // Balanced filtering - preserve readable content while excluding UI elements
      if (text.length < 40) return null; // More reasonable minimum length
      
      // Target only clear non-content patterns
      const excludePatterns = [
        /^(Copyright|©|Privacy Policy|Terms of Service|Cookie Policy)/i,
        /^(Advertisement|Sponsored|Promoted Content)/i,
        /^(Sign up|Subscribe|Follow us on|Connect with us)/i,
        /^\d+\s+(comments?|replies|likes|shares)$/i // Only standalone social counters
      ];
      
      if (excludePatterns.some(pattern => pattern.test(text))) {
        return null;
      }
      
      return text;
    })
    .get()
    .filter(text => text !== null)
    .slice(0, 12); // Allow more paragraphs for better content representation
  
  return cleanText(pureParagraphs.join(' '));
}

function extractWikipediaContent($: cheerio.CheerioAPI): string {
  // Simple approach: remove obvious non-content elements but preserve article text
  $('.mw-editsection, .reflist, .references, .infobox, .navbox').remove();
  $('.hatnote, .dablink, .thumb, .toc, #toc').remove();
  $('sup.reference, .citation').remove();
  
  // Try to get content from the main article area
  const mainContent = $('#mw-content-text .mw-parser-output');
  if (mainContent.length === 0) {
    // Fallback to body content if Wikipedia structure is different
    return cleanText($('body').text());
  }
  
  // Get all paragraphs and filter minimally
  const paragraphs = mainContent.find('p')
    .map((_, el) => $(el).text().trim())
    .get()
    .filter(text => {
      return text.length > 20 && 
             !text.startsWith('Coordinates:') &&
             !text.includes('[edit]') &&
             !text.startsWith('See also') &&
             !text.startsWith('References');
    })
    .slice(0, 25); // Take more paragraphs to ensure we have content
  
  if (paragraphs.length === 0) {
    // Ultimate fallback - get any readable text from the main content
    return cleanText(mainContent.text());
  }
  
  return cleanText(paragraphs.join(' '));
}

function cleanText(text: string): string {
  return text
    // Remove HTML entities and character codes
    .replace(/&[a-zA-Z0-9#]+;/g, ' ')
    .replace(/&#\d+;/g, ' ')
    
    // Remove URLs and email addresses
    .replace(/https?:\/\/[^\s]+/g, ' ')
    .replace(/www\.[^\s]+/g, ' ')
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, ' ')
    
    // Remove common non-content patterns
    .replace(/\b(JavaScript|CSS|HTML|PHP|SQL)\b/gi, ' ')
    .replace(/\b(function|var|const|let|return|if|else|for|while)\b/g, ' ')
    .replace(/[{}[\]<>]/g, ' ')
    
    // Remove only explicit UI call-to-action patterns, preserve content words
    .replace(/\b(click here|read more|learn more|continue reading|get started)\b/gi, ' ')
    .replace(/\b(subscribe now|follow us|sign up now)\b/gi, ' ')
    
    // Remove numbers that look like IDs, coordinates, or technical data
    .replace(/\b\d{4,}\b/g, ' ') // Remove long numbers (likely IDs)
    .replace(/\d+\.\d+\s*[°′″]/g, ' ') // Remove coordinates
    .replace(/\b\d+px\b|\b\d+%\b/g, ' ') // Remove CSS-like measurements
    
    // Remove special characters but keep essential punctuation
    .replace(/[^\w\s.,!?;:'"()-]/g, ' ')
    
    // Clean up whitespace
    .replace(/\s+/g, ' ')
    .replace(/\s*[.,!?;:]\s*/g, (match) => match.trim() + ' ')
    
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
  
  // Special cases for very short words
  if (word.length <= 3) {
    const shortWordExceptions: Record<string, number> = {
      'a': 1, 'i': 1, 'the': 1, 'to': 1, 'be': 1, 'do': 1, 'go': 1, 'me': 1, 'we': 1, 'he': 1, 'she': 1,
      'you': 1, 'are': 1, 'was': 1, 'for': 1, 'and': 1, 'but': 1, 'can': 1, 'had': 1, 'his': 1,
      'her': 1, 'how': 1, 'now': 1, 'our': 1, 'out': 1, 'day': 1, 'get': 1, 'has': 1, 'him': 1, 'old': 1,
      'see': 1, 'two': 1, 'way': 1, 'who': 1, 'boy': 1, 'did': 1, 'its': 1, 'let': 1, 'put': 1, 'say': 1,
      'too': 1, 'use': 1
    };
    return shortWordExceptions[word] || 1;
  }
  
  // Remove common endings that don't add syllables
  word = word.replace(/(?:[^laeiouy]|^)ed$/i, '');
  word = word.replace(/(?:[^laeiouy]|^)es$/i, '');
  word = word.replace(/(?:[^laeiouy]|^)e$/i, '');
  
  // Handle 'le' ending (like 'table', 'simple')
  word = word.replace(/le$/i, '');
  
  // Count vowel groups
  let syllableCount = 0;
  let previousWasVowel = false;
  
  for (let i = 0; i < word.length; i++) {
    const char = word[i];
    const isVowel = /[aeiouy]/i.test(char);
    
    // Count syllables for vowel groups
    if (isVowel && !previousWasVowel) {
      syllableCount++;
    }
    
    previousWasVowel = isVowel;
  }
  
  // Handle special cases
  if (word.match(/[^aeiouy]y$/i)) {
    syllableCount++; // words ending in consonant + y (like 'happy')
  }
  
  // Words with 'ion', 'ious', 'eous' endings
  if (word.match(/(?:tion|sion|ious|eous)$/i)) {
    syllableCount = Math.max(syllableCount, 2);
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
