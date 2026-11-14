import * as cheerio from 'cheerio';
import {
  analyzeSchemaMarkup,
  performEnhancedSchemaAnalysis,
  EnhancedSchemaAnalysis,
} from './schemaService';
import {
  analyzeCrawlability,
  CrawlabilityReport,
  CrawlabilityExtraData,
} from './crawlabilityAnalysis';
import { analyzeAgentReadiness, AgentReadinessReport } from './agentReadinessAnalysis';
import { AuthorityScores } from './authorityService';
import { extractReadableContent, cleanTextContent } from '../workers/analysisWorker';
import { fetchWithTimeout } from '../utils/fetchWithTimeout';
import { readBoundedBody } from '../utils/boundedBody';
import { PAGE_TEXT_MAX_BYTES } from './siteAnalysis/fetchPageText';
import { hostCache } from '../utils/hostCache';
import { fetchRobotsTxt, fetchSitemap } from '../utils/crawlFetchers';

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
    meta_description_length: number;
    title_tag_present: boolean;
    og_completeness: {
      has_og_title: boolean;
      has_og_description: boolean;
      has_og_image: boolean;
      has_og_url: boolean;
      has_og_type: boolean;
      has_twitter_card: boolean;
    };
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
    semantic_elements: {
      article_count: number;
      section_count: number;
      aside_count: number;
      figure_count: number;
      figcaption_count: number;
      details_count: number;
      summary_count: number;
    };
  };
  schema_analysis: {
    schema_types_found: string[];
    structured_data_present: boolean;
    schema_errors: string[];
    detailed_schemas: any[];
    total_schemas_count: number;
  };
  enhanced_schema_analysis?: EnhancedSchemaAnalysis;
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
  agent_readiness_analysis: AgentReadinessReport;
  authority_scores: AuthorityScores;
}

export async function performDeterministicAnalysis(
  url: string,
  preloadedHtml?: string,
  preExtractedText?: string,
  crawlabilityExtra?: CrawlabilityExtraData,
): Promise<DeterministicAnalysisResult> {
  try {
    // Use pre-fetched HTML if provided, otherwise fetch it
    let html: string;
    if (preloadedHtml) {
      html = preloadedHtml;
      console.log('Using pre-fetched HTML for deterministic analysis');
    } else {
      // Fallback to fetching if not provided (for backward compatibility)
      const response = await fetchWithTimeout(
        url,
        {
          headers: {
            'User-Agent':
              'Mozilla/5.0 (compatible; GenerativeReadiness/1.0; +https://generativereadiness.com/bot)',
          },
        },
        10000,
      );

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      }

      // Bounded: the fetch timer stops at the headers (security audit run-2).
      ({ body: html } = await readBoundedBody(response, PAGE_TEXT_MAX_BYTES, Date.now() + 20_000));
    }

    const $ = cheerio.load(html);

    // Technical trust signals
    const metaDescContent = $('meta[name="description"]').attr('content') || '';
    const technicalSignals = {
      https_enabled: url.startsWith('https://'),
      canonical_tag_present: $('link[rel="canonical"]').length > 0,
      meta_description_present: metaDescContent.length > 0,
      meta_description_length: metaDescContent.length,
      title_tag_present: $('title').length > 0,
      og_completeness: {
        has_og_title: $('meta[property="og:title"]').length > 0,
        has_og_description: $('meta[property="og:description"]').length > 0,
        has_og_image: $('meta[property="og:image"]').length > 0,
        has_og_url: $('meta[property="og:url"]').length > 0,
        has_og_type: $('meta[property="og:type"]').length > 0,
        has_twitter_card: $('meta[name="twitter:card"]').length > 0,
      },
    };

    // Use pre-extracted text if provided, otherwise extract it using Readability
    let textContent: string;
    if (preExtractedText) {
      textContent = preExtractedText;
      console.log('Using pre-extracted text for readability metrics');
    } else {
      // Use the centralized Readability extraction from analysisWorker
      console.log('Extracting text content using Mozilla Readability');
      const extracted = await extractReadableContent(html, url);
      textContent = extracted.text;
    }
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
      semantic_elements: {
        article_count: $('article').length,
        section_count: $('section').length,
        aside_count: $('aside').length,
        figure_count: $('figure').length,
        figcaption_count: $('figcaption').length,
        details_count: $('details').length,
        summary_count: $('summary').length,
      },
    };

    // Schema analysis (basic + enhanced)
    const schemaAnalysis = await analyzeSchemaMarkup(url, html);

    // Enhanced schema analysis with AI-powered page type detection and scoring
    let enhancedSchemaAnalysis: EnhancedSchemaAnalysis | undefined;
    try {
      enhancedSchemaAnalysis = await performEnhancedSchemaAnalysis(url, html, textContent, true);
      console.log(
        `Enhanced schema analysis completed: page type "${enhancedSchemaAnalysis.likelyPageType}" with score ${enhancedSchemaAnalysis.overallScore}/100`,
      );
    } catch (error) {
      console.warn('Enhanced schema analysis failed, continuing with basic analysis:', error);
    }

    // Authoritativeness signals
    const authoritySignals = {
      author_bio_present: $('.author, .bio, [class*="author"], [id*="author"]').length > 0,
      contact_info_present: $('a[href^="mailto:"], a[href^="tel:"], .contact').length > 0,
      social_media_links: $(
        'a[href*="facebook.com"], a[href*="twitter.com"], a[href*="linkedin.com"], a[href*="instagram.com"]',
      ).length,
      external_authority_links: countAuthorityLinks($),
    };

    // Helpful content signals
    const contentSignals = {
      word_count: textContent.split(/\s+/).filter((w: string) => w.length > 0).length,
      paragraphs_count: $('p').length,
      lists_count: $('ul, ol').length,
      table_count: $('table').length,
      faq_sections: $('.faq, [class*="faq"], [id*="faq"]').length,
    };

    // Enrich crawlability extra data with structural analysis values
    const enrichedCrawlabilityExtra: CrawlabilityExtraData = {
      ...crawlabilityExtra,
      altTextCoverage: structuralAnalysis.multimedia_analysis.alt_text_coverage,
      internalLinkCount: structuralAnalysis.link_analysis.internal_links,
    };

    // Run all independent async operations in parallel for better performance
    const [robotsAnalysis, sitemapAnalysis, crawlabilityAnalysis, agentReadinessAnalysis] =
      await Promise.all([
        analyzeRobotsTxt(url),
        analyzeSitemap(url),
        analyzeCrawlability(url, html, enrichedCrawlabilityExtra),
        analyzeAgentReadiness(url, html),
      ]);

    // Authority scores are disabled - return null values without API call
    // To re-enable: Set ENABLE_AUTHORITY_SCORES=true and add back to Promise.all above
    const authorityScores = {
      domain_authority: null,
      page_authority: null,
      spam_score: null,
    };

    return {
      robots_txt_analysis: robotsAnalysis,
      sitemap_analysis: sitemapAnalysis,
      technical_trust_signals: technicalSignals,
      readability_metrics: readabilityMetrics,
      structural_analysis: structuralAnalysis,
      schema_analysis: schemaAnalysis,
      enhanced_schema_analysis: enhancedSchemaAnalysis,
      authoritativeness_signals: authoritySignals,
      helpful_content_signals: contentSignals,
      crawlability_analysis: crawlabilityAnalysis,
      agent_readiness_analysis: agentReadinessAnalysis,
      authority_scores: authorityScores,
    };
  } catch (error) {
    console.error('Error in deterministic analysis:', error);
    throw error;
  }
}

async function analyzeRobotsTxt(url: string) {
  const { hostname } = new URL(url);
  const { content, status } = await fetchRobotsTxt(hostname, url);

  if (status !== 'success' || !content) {
    return { accessible: false, allows_crawling: false, sitemap_references: [] };
  }

  const sitemapReferences = content.match(/Sitemap:\s*(.+)/gi) || [];
  return {
    accessible: true,
    allows_crawling: !hasRootDisallow(content),
    sitemap_references: sitemapReferences.map((ref) => ref.replace(/Sitemap:\s*/i, '').trim()),
  };
}

async function analyzeSitemap(url: string) {
  const { hostname, protocol, host } = new URL(url);
  const sitemapUrl = `${protocol}//${host}/sitemap.xml`;
  const { content, status } = await fetchSitemap(hostname, sitemapUrl);

  if (status === 'not_found') {
    return {
      xml_sitemap_found: false,
      sitemap_urls: [],
      sitemap_errors: ['XML sitemap not found at standard location'],
    };
  }
  if (status === 'error') {
    return {
      xml_sitemap_found: false,
      sitemap_urls: [],
      sitemap_errors: ['Error accessing sitemap (cached)'],
    };
  }

  const $ = cheerio.load(content || '', { xmlMode: true });
  const urls = $('url loc')
    .map((_, el) => $(el).text())
    .get();
  return { xml_sitemap_found: true, sitemap_urls: urls, sitemap_errors: [] };
}

// Content extraction functions have been moved to analysisWorker.ts
// to centralize all content processing logic using Mozilla Readability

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

  // ── Fix 2 & 3: Clean noise before any metric computation ──────────────────
  // URLs, code, domain patterns, and numeric fragments distort sentence
  // splitting and word counts. Replace with spaces (not empty string) so
  // surrounding words don't accidentally merge.
  const cleanedText = text
    .replace(/```[\s\S]*?```/g, ' ') // fenced code blocks
    .replace(/`[^`\n]+`/g, ' ') // inline code
    .replace(/https?:\/\/[^\s<>"')\]]+/gi, ' ') // full URLs
    .replace(/www\.[a-z0-9-]+\.[a-z]{2,}[^\s]*/gi, ' ') // www URLs
    .replace(
      /\b[a-z0-9_-]+\.(com|org|net|io|ai|dev|app|ts|js|tsx|jsx|py|html|css|json|md)\b/gi,
      ' ',
    ) // file/domain refs
    .replace(/\b\d+(?:\.\d+)+\b/g, ' ') // version numbers / IPs (1.2.3)
    .replace(/\s{2,}/g, ' ')
    .trim();

  // ── Sentence splitting (operates on cleaned text) ─────────────────────────
  const sentences = cleanedText
    .replace(/\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|Inc|Corp|Ltd|etc|vs|i\.e|e\.g)\./gi, (m) =>
      m.replace('.', '<!DOT!>'),
    )
    .split(/[.!?\n]+/)
    .map((s) => s.replace(/<!DOT!>/g, '.').trim())
    .filter((s) => s.length > 0 && /\w/.test(s));

  // ── Word extraction (from cleaned text, preserve case for proper-noun fix) ─
  const wordsWithCase = cleanedText
    .replace(/[^\w\s'-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 0 && /[a-zA-Z]/.test(w));

  const words = wordsWithCase.map((w) => w.toLowerCase());

  if (sentences.length === 0 || words.length === 0) {
    return {
      flesch_reading_ease: 0,
      flesch_kincaid_grade: 0,
      avg_sentence_length: 0,
      complex_words_percentage: 0,
      passive_voice_percentage: 0,
    };
  }

  // ── Fix 4: Minimum sample guard ───────────────────────────────────────────
  // Fewer than 50 words → metrics are statistically unreliable. Return neutral
  // values (mid-range) so very short pages aren't unfairly scored.
  if (words.length < 50) {
    return {
      flesch_reading_ease: 55, // "standard" range — neither penalised nor rewarded
      flesch_kincaid_grade: 8,
      avg_sentence_length: 18, // ideal threshold — no penalty
      complex_words_percentage: 10,
      passive_voice_percentage: 10,
      _insufficient_sample: true,
    };
  }

  const syllables = words.reduce((count, word) => count + countSyllables(word), 0);

  const avgSentenceLength = words.length / sentences.length;
  const avgSyllablesPerWord = syllables / words.length;

  const fleschScore = 206.835 - 1.015 * avgSentenceLength - 84.6 * avgSyllablesPerWord;
  const gradeLevel = 0.39 * avgSentenceLength + 11.8 * avgSyllablesPerWord - 15.59;

  // ── Fix 5: Sentence-start-aware proper noun detection ─────────────────────
  // Old approach: exclude ANY capitalised word → "Understand", "Configure" at
  // sentence start were wrongly excluded from the complex-word count.
  // New approach: build a Set of words that appear capitalised MID-sentence
  // (i.e. not as the first token). Those are genuine proper nouns to exclude.
  const properNouns = new Set<string>();
  for (const sentence of sentences) {
    const tokens = sentence.trim().split(/\s+/);
    for (let i = 1; i < tokens.length; i++) {
      // skip index 0 = sentence start
      const t = tokens[i].replace(/[^a-zA-Z]/g, '');
      if (t.length > 1 && /^[A-Z]/.test(t)) {
        properNouns.add(t.toLowerCase());
      }
    }
  }

  const simpleComplexWords = new Set([
    'beautiful',
    'wonderful',
    'different',
    'important',
    'interesting',
    'together',
    'another',
    'computer',
    'telephone',
    'remember',
    'understand',
    'yesterday',
    'tomorrow',
    'everyone',
    'everything',
    'anything',
    'anyone',
    'somebody',
    'everybody',
    'nobody',
    'however',
    'whenever',
    'wherever',
    'whatever',
    'whichever',
    'afterwards',
    'already',
    'although',
    'altogether',
    'anywhere',
    'because',
    'before',
    'behind',
    'between',
    'consider',
    'continue',
    'december',
    'deliver',
    'develop',
    'eleven',
    'imagine',
    'improve',
    'include',
    'november',
    'october',
    'september',
    'several',
    'something',
    'underneath',
    'vacation',
  ]);

  const complexWordCount = words.filter((word) => {
    if (countSyllables(word) < 3) return false;
    if (word.includes("'")) return false; // contractions
    if (properNouns.has(word)) return false; // genuine proper nouns
    if (simpleComplexWords.has(word)) return false; // common long-but-easy words
    return true;
  }).length;

  const complexWordsPercentage = (complexWordCount / words.length) * 100;

  return {
    flesch_reading_ease: Math.max(0, Math.min(100, fleschScore)),
    flesch_kincaid_grade: Math.max(0, gradeLevel),
    avg_sentence_length: parseFloat(avgSentenceLength.toFixed(1)),
    complex_words_percentage: parseFloat(complexWordsPercentage.toFixed(1)),
    passive_voice_percentage: estimatePassiveVoice(cleanedText), // also pass cleaned text to passive check
  };
}

// ── Issue #13: Hoisted to module scope to avoid re-allocation per word ────
const SYLLABLE_SPECIAL_CASES: Record<string, number> = {
  // Common one-syllable words that might be miscounted
  the: 1,
  be: 1,
  to: 1,
  of: 1,
  and: 1,
  in: 1,
  that: 1,
  have: 1,
  for: 1,
  with: 1,
  as: 1,
  you: 1,
  do: 1,
  at: 1,
  this: 1,
  but: 1,
  from: 1,
  they: 1,
  we: 1,
  say: 1,
  her: 1,
  she: 1,
  or: 1,
  an: 1,
  will: 1,
  my: 1,
  one: 1,
  all: 1,
  would: 1,
  there: 1,
  their: 1,
  are: 1,
  been: 1,
  has: 1,
  had: 1,
  were: 1,
  said: 1,
  each: 1,
  which: 1,
  them: 1,
  than: 1,
  some: 1,
  time: 1,
  these: 1,
  // Two-syllable words
  being: 2,
  only: 2,
  very: 2,
  over: 2,
  about: 2,
  after: 2,
  many: 2,
  before: 2,
  any: 2,
  under: 2,
  never: 2,
  every: 2,
  even: 2,
  also: 2,
  people: 2,
  into: 2,
  year: 2,
  between: 2,
  because: 2,
  without: 2,
  against: 2,
  during: 2,
  always: 2,
  several: 2,
  // Three-syllable words
  different: 3,
  another: 3,
  together: 3,
  important: 3,
  wonderful: 3,
  however: 3,
  created: 3,
  following: 3,
  company: 3,
  possible: 3,
  everything: 3,
  anything: 3,
  everyone: 3,
  becoming: 3,
  // Three-syllable words often miscounted
  beautiful: 3,
  area: 3,
  idea: 3,
  realize: 3,
  create: 2,
  interesting: 4,
  family: 3,
  finally: 3,
  // Four or more syllable words
  information: 4,
  technology: 4,
  algorithm: 4,
  America: 4,
  community: 4,
  especially: 4,
  immediate: 4,
  education: 4,
  necessary: 4,
  situation: 4,
  operation: 4,
  experience: 4,
  development: 4,
  environment: 4,
  understanding: 4,
  administration: 5,
  organization: 5,
  communication: 5,
  implementation: 5,
  documentation: 5,
  optimization: 5,
  recommendation: 5,
  responsibility: 6,
};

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

  if (SYLLABLE_SPECIAL_CASES[word]) {
    return SYLLABLE_SPECIAL_CASES[word];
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

// ── Issue #14: Hoisted to module scope to avoid re-allocation per call ────
const PREDICATE_ADJECTIVES = new Set([
  'interested',
  'excited',
  'bored',
  'confused',
  'surprised',
  'amazed',
  'pleased',
  'disappointed',
  'concerned',
  'worried',
  'tired',
  'exhausted',
  'annoyed',
  'frustrated',
  'satisfied',
  'convinced',
  'determined',
  'frightened',
  'terrified',
  'embarrassed',
  'overwhelmed',
  'delighted',
  'amused',
  'relaxed',
  'stressed',
  'depressed',
  'motivated',
  'inspired',
  'educated',
  'experienced',
  'complicated',
  'dedicated',
  'related',
  'married',
  'divorced',
  'retired',
  'dressed',
  'undressed',
  'located',
  'situated',
  'supposed',
  'prepared',
  'organized',
  'finished',
  'done',
  'gone',
  'lost',
  'broken',
  'closed',
  'open',
  'opened',
  'crowded',
  'known',
  'born',
  'grown',
  'based',
  'limited',
  'required',
  'involved',
  'associated',
  'committed',
  'connected',
  'engaged',
  'focused',
  'qualified',
  'skilled',
  'talented',
  'blessed',
  'cursed',
]);

function estimatePassiveVoice(text: string): number {
  const passivePatterns = [
    /\b(is|are|was|were|being|been|be)\s+(\w+ed)\b/gi, // simple past participle
    /\b(is|are|was|were|being|been|be)\s+(\w+en)\b/gi, // irregular past participles
    /\b(is|are|was|were|being|been|be)\s+(taken|given|written|spoken|chosen|frozen|stolen|shown|drawn|thrown|worn|torn|sworn|borne)\b/gi,
    /\b(has|have|had)\s+been\s+(\w+ed)\b/gi, // perfect passive
    /\b(has|have|had)\s+been\s+(\w+en)\b/gi, // perfect passive irregular
    /\b(will|would|can|could|may|might|must|should)\s+be\s+(\w+ed)\b/gi, // modal passive
    /\b(will|would|can|could|may|might|must|should)\s+be\s+(\w+en)\b/gi, // modal passive irregular
  ];

  // Split on clause boundaries: sentence terminators AND internal clause markers
  // (semicolons, colons, and conjunctions that introduce new clauses).
  // This produces a clause-level denominator instead of a sentence-level one,
  // so a 50-word sentence with one passive phrase is no longer treated the same
  // as a fully passive sentence.
  const clauses = text
    .split(/[.!?\n]+/)
    .flatMap((sentence) =>
      sentence.split(
        /[;:]|,\s*(?:and|but|or|nor|so|yet|because|although|while|whereas|since|unless|until|if|when|though)\s+/i,
      ),
    )
    .map((c) => c.trim())
    .filter((c) => c.length > 3);

  if (clauses.length === 0) return 0;

  // Count individual passive construction instances across all clauses.
  // A single clause can contribute multiple passive matches (counted separately).
  let passiveMatchCount = 0;
  for (const clause of clauses) {
    for (const pattern of passivePatterns) {
      pattern.lastIndex = 0;
      let match;
      while ((match = pattern.exec(clause)) !== null) {
        const participle = match[match.length - 1]?.toLowerCase();
        if (participle && !PREDICATE_ADJECTIVES.has(participle)) {
          passiveMatchCount++;
        }
      }
    }
  }

  return Math.min(100, (passiveMatchCount / clauses.length) * 100);
}

function hasRootDisallow(robotsContent: string): boolean {
  const lines = robotsContent.split('\n');
  for (const line of lines) {
    const stripped = line.replace(/#.*$/, '').trim().toLowerCase();
    if (/^disallow\s*:\s*\/(\*)?$/.test(stripped)) {
      return true;
    }
  }
  return false;
}

function checkHeadingHierarchy($: cheerio.CheerioAPI): boolean {
  const headings = $('h1, h2, h3, h4, h5, h6').toArray();

  if (headings.length === 0) return true;

  const firstLevel = parseInt(headings[0].tagName.charAt(1));
  if (firstLevel !== 1) return false;

  let previousLevel = 0;

  for (const heading of headings) {
    const currentLevel = parseInt(heading.tagName.charAt(1));
    if (currentLevel > previousLevel + 1) {
      return false;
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
    'wikipedia.org',
    'gov',
    'edu',
    'reuters.com',
    'bbc.com',
    'cnn.com',
    'nytimes.com',
    'wsj.com',
    'forbes.com',
    'harvard.edu',
    'mit.edu',
  ];

  return $('a[href]').filter((_, el) => {
    const href = $(el).attr('href');
    if (!href) return false;
    try {
      const hostname = new URL(href).hostname.toLowerCase();
      return authorityDomains.some((domain) => hostname.includes(domain));
    } catch {
      return false;
    }
  }).length;
}
