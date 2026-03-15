import { storage } from "../storage";
import { pool } from "../db";
import { performDeterministicAnalysis } from "../services/analysisService";
import { Readability } from "@mozilla/readability";
import { JSDOM } from "jsdom";
import * as cheerio from "cheerio";
import TurndownService from "turndown";
import { AIService } from "../services/ai";
import { fetchWithTimeout, UnsafeRedirectError } from "../utils/fetchWithTimeout";
import fs from "fs/promises";
import path from "path";
import crypto from "crypto";
import { calculateTotalAIReadinessScore, calculateDetailedContentScore } from "@shared/scoring";
import { workerLogger } from "../utils/logger";
import { renderWithBrowser } from "../services/browserRenderer";
import { extractContent } from "../services/extractorService";
import { analyzeDensity } from "../services/densityService";
import { analyzeCrawlability } from "../services/crawlabilityAnalysis";
import { hostCache } from "../utils/hostCache";
import nlp from "compromise";

// ── Content hash for cache deduplication ──────────────────────────────────

/** How long a cached result is considered valid */
const CACHE_TTL_HOURS = parseInt(process.env.ANALYSIS_CACHE_TTL_HOURS || '24', 10);

/**
 * Compute a SHA-256 hash of the static HTML after stripping volatile parts
 * (scripts, styles, nonce/csrf/session attributes, timestamps in meta tags).
 * Two fetches of an unchanged page should produce the same hash.
 */
function computeContentHash(html: string): string {
  const stripped = html
    // Remove script and style blocks entirely (they contain build hashes, nonces, etc.)
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    // Remove HTML comments
    .replace(/<!--[\s\S]*?-->/g, '')
    // Remove nonce, csrf, session, token attributes
    .replace(/\s(?:nonce|csrf|data-csrf|data-token|data-session[-\w]*)="[^"]*"/gi, '')
    .replace(/\s(?:nonce|csrf|data-csrf|data-token|data-session[-\w]*)='[^']*'/gi, '')
    // Remove all inline style attributes (dynamic injection frameworks vary these)
    .replace(/\sstyle="[^"]*"/gi, '')
    .replace(/\sstyle='[^']*'/gi, '')
    // Normalize dynamic numeric values (counters, stats, prices, etc.)
    // Replace standalone numbers/metrics that vary per request
    .replace(/>\s*[\d,.]+[KkMmBbTt]?\s*</g, '>0<')
    .replace(/>\s*\$[\d,.]+\s*</g, '>$0<')
    .replace(/>\s*[\d,.]+%\s*</g, '>0%<')
    // Normalize data attributes with numeric or timestamp values
    .replace(/data-[\w-]+="[\d.,:T\-Z+]+"/gi, 'data-x="0"')
    // Collapse whitespace so minor formatting differences don't affect the hash
    .replace(/\s+/g, ' ')
    .trim();

  return crypto.createHash('sha256').update(stripped).digest('hex');
}

/**
 * Look for a recent completed analysis of the same URL with the same content hash.
 * Returns the report ID if found, null otherwise.
 */
async function findCachedAnalysis(url: string, contentHash: string): Promise<string | null> {
  try {
    const cacheAfter = new Date(Date.now() - CACHE_TTL_HOURS * 3600 * 1000);
    const result = await pool.query(
      `SELECT id FROM analysis_reports
       WHERE url = $1 AND content_hash = $2 AND status = 'complete'
       AND created_at > $3
       ORDER BY created_at DESC LIMIT 1`,
      [url, contentHash, cacheAfter]
    );
    return result.rows.length > 0 ? result.rows[0].id : null;
  } catch (err) {
    console.warn('[cache] Error checking for cached analysis:', err);
    return null;
  }
}

/**
 * Clone all result fields from a cached report into the new report.
 */
async function cloneCachedResult(sourceId: string, targetId: string): Promise<boolean> {
  try {
    const result = await pool.query(
      `UPDATE analysis_reports t SET
        status = 'complete',
        deterministic_data = s.deterministic_data,
        llm_data = s.llm_data,
        final_scores = s.final_scores,
        extracted_text = s.extracted_text,
        markdown_content = s.markdown_content,
        screenshot_url = s.screenshot_url,
        ai_prompt_results = s.ai_prompt_results,
        ai_prompt_positions = s.ai_prompt_positions,
        cleaned_html = s.cleaned_html,
        readability_markdown = s.readability_markdown,
        content_author = s.content_author,
        content_published_date = s.content_published_date,
        content_last_updated_date = s.content_last_updated_date,
        readability_static_markdown = s.readability_static_markdown,
        content_hash = s.content_hash,
        updated_at = NOW()
      FROM analysis_reports s
      WHERE t.id = $1 AND s.id = $2
      RETURNING t.id`,
      [targetId, sourceId]
    );
    return (result.rowCount ?? 0) > 0;
  } catch (err) {
    console.error('[cache] Error cloning cached result:', err);
    return false;
  }
}

// In-memory tracking of jobs THIS INSTANCE is actively working on
// The DB status field is the source of truth for job state across instances
const activeJobs = new Map<string, boolean>();

/**
 * Sanitize raw HTML for quote/stat extraction
 * Removes scripts, styles, and navigation but preserves content structure
 * This is a lighter cleanup than Readability - it keeps sidebars, footers, etc.
 */
async function sanitizeRawHtmlForExtraction(html: string): Promise<string> {
  if (!html) return "";
  
  const $ = cheerio.load(html);
  
  // Remove script and style elements (they never contain quotes/stats)
  $("script, style, noscript, iframe, svg, canvas").remove();
  
  // Remove hidden elements
  $('[style*="display:none"], [style*="display: none"], [hidden]').remove();
  
  return $.html();
}
const MAX_CONCURRENT_JOBS = 3; // Limit concurrent jobs to prevent overwhelming the system (shared across all instances via DB)

// ── Exported helpers for graceful shutdown ──────────────────────────────────

export function hasActiveJobs(): boolean {
  return activeJobs.size > 0;
}

export async function waitForJobCompletion(timeoutMs: number = 30000): Promise<void> {
  const start = Date.now();
  while (activeJobs.size > 0 && (Date.now() - start) < timeoutMs) {
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  if (activeJobs.size > 0) {
    console.warn(`[shutdown] Timed out waiting for ${activeJobs.size} active jobs to complete`);
  }
}

// ── Startup: clean up reports stuck in 'processing' state ───────────────────

export async function cleanupStaleReports(): Promise<void> {
  try {
    const result = await pool.query(`
      UPDATE analysis_reports
      SET status = 'failed', error_message = 'Analysis interrupted by server restart'
      WHERE status IN ('processing', 'analyzing', 'analyzing_ai') AND created_at < NOW() - INTERVAL '10 minutes'
      RETURNING id
    `);
    const count = result.rowCount ?? 0;
    workerLogger.info({ count }, `Cleaned up ${count} stale analysis report(s) stuck in active states`);
  } catch (error) {
    workerLogger.error({ err: (error as any)?.message }, 'Error cleaning up stale reports');
  }
}

// ── DB-based concurrency helpers ────────────────────────────────────────────

async function getActiveJobCountFromDB(excludeId?: string): Promise<number> {
  try {
    const result = await pool.query(
      `SELECT COUNT(*) AS count FROM analysis_reports
       WHERE status = 'processing'
         AND created_at > NOW() - INTERVAL '10 minutes'
         ${excludeId ? 'AND id != $1' : ''}`,
      excludeId ? [excludeId] : []
    );
    return parseInt(result.rows[0]?.count ?? '0', 10);
  } catch {
    return 0;
  }
}

async function processQueuedJobs(): Promise<void> {
  try {
    const activeCount = await getActiveJobCountFromDB();
    if (activeCount >= MAX_CONCURRENT_JOBS) return;

    const slots = MAX_CONCURRENT_JOBS - activeCount;
    const result = await pool.query(
      `SELECT id FROM analysis_reports
       WHERE status = 'queued'
       ORDER BY created_at ASC
       LIMIT $1`,
      [slots]
    );

    for (const row of result.rows) {
      if (activeJobs.has(row.id)) continue;
      // Atomically claim the queued job — only one instance will succeed
      const updated = await pool.query(
        `UPDATE analysis_reports SET status = 'processing'
         WHERE id = $1 AND status = 'queued'
         RETURNING id`,
        [row.id]
      );
      if ((updated.rowCount ?? 0) === 0) continue; // Another instance claimed it
      activeJobs.set(row.id, true);
      processAnalysisJob(row.id).finally(() => {
        activeJobs.delete(row.id);
        processQueuedJobs().catch(console.error);
      });
    }
  } catch (error) {
    console.error('[worker] Error processing queued jobs:', error);
  }
}

/**
 * Convert HTML to markdown using Turndown
 * Optimized to work with Mozilla Readability's clean HTML output
 * Since Readability already removes navigation, ads, and non-content elements,
 * we can focus on preserving the content structure and semantics
 */
export async function convertHtmlToMarkdown(html: string): Promise<string> {
  if (!html || html.trim().length === 0) {
    return "";
  }

  try {
    const turndownService = new TurndownService({
      headingStyle: "atx",
      codeBlockStyle: "fenced",
      emDelimiter: "*",
      strongDelimiter: "**",
      linkStyle: "inlined",
      linkReferenceStyle: "full",
      bulletListMarker: "-", // Consistent list markers
    });

    // Custom rule to replace images with just their alt text
    turndownService.addRule("images", {
      filter: "img",
      replacement: function (content, node) {
        const element = node as HTMLElement;
        const alt = element.getAttribute("alt") || "";
        return alt ? `[Image: ${alt}]` : "";
      },
    });

    // Since Readability already removes navigation elements,
    // we only need minimal custom rules for edge cases

    // Since we're working with Readability's clean HTML, we only need minimal cleanup
    // Readability has already removed scripts, styles, navigation, ads, etc.
    const $ = cheerio.load(html);

    // Just ensure any remaining non-content elements are removed
    // These should be rare since Readability is thorough
    $("script, style, noscript").remove();
    $('meta, link[rel="stylesheet"]').remove();

    // Remove any hidden elements that might have survived
    $('[style*="display:none"], [style*="display: none"]').remove();
    $(".hidden, .sr-only, .visually-hidden").remove();

    // Remove boilerplate elements that extraction sometimes misses:
    // cookie banners, consent dialogs, footer legalese, navigation
    $("footer, nav, .cookie-banner, .cookie-consent, .cookie-notice, .consent-banner").remove();
    $("[class*='cookie'], [class*='consent'], [class*='privacy-banner'], [class*='gdpr']").remove();
    $("[id*='cookie'], [id*='consent'], [id*='privacy-banner'], [id*='gdpr']").remove();
    $("[role='contentinfo'], [role='navigation'], [role='banner']").remove();
    $(".footer, .site-footer, .page-footer").remove();

    // When working with Readability's output, we can directly use the HTML
    // Readability has already extracted the main content for us
    let contentToConvert = $.html();

    // If for some reason the HTML is empty, use the original
    if (!contentToConvert || contentToConvert.trim().length === 0) {
      contentToConvert = html;
    }

    // Convert to markdown
    let markdown = turndownService.turndown(contentToConvert);

    // Post-process to remove any remaining CSS/JS artifacts
    markdown = markdown
      .replace(/```css[\s\S]*?```/g, "") // Remove CSS code blocks
      .replace(/```javascript[\s\S]*?```/g, "") // Remove JavaScript code blocks
      .replace(/```js[\s\S]*?```/g, "") // Remove JS code blocks
      .replace(/```scss[\s\S]*?```/g, "") // Remove SCSS code blocks
      .replace(/```less[\s\S]*?```/g, "") // Remove LESS code blocks
      .replace(/```tsx?[\s\S]*?```/g, "") // Remove TypeScript/TSX code blocks
      .replace(/```jsx[\s\S]*?```/g, "") // Remove JSX code blocks
      .replace(/\n\s*\n\s*\n/g, "\n\n") // Clean up excessive whitespace
      .trim();

    // Remove common cookie/privacy boilerplate text patterns
    const boilerplatePatterns = [
      /We (?:use|value) (?:cookies|your privacy)[\s\S]{0,1500}?(?:marketing purposes|identify you|Accept|Reject|cookie policy)\./gi,
      /(?:The technical storage or access)[\s\S]{0,800}?(?:marketing purposes|identify you|anonymous statistical purposes)\./gi,
      /(?:By clicking .?Accept.?)[\s\S]{0,500}?(?:cookies?|privacy policy)\./gi,
      /(?:This (?:website|site) uses cookies)[\s\S]{0,800}?(?:Learn more|Accept|Reject|Got it)\b/gi,
      /(?:Manage (?:consent|cookies?|preferences))[\s\S]{0,200}$/gi,
    ];
    for (const pattern of boilerplatePatterns) {
      markdown = markdown.replace(pattern, '');
    }

    markdown = markdown.replace(/\n\s*\n\s*\n/g, "\n\n").trim();

    return markdown;
  } catch (error) {
    console.warn("HTML to markdown conversion failed:", error);
    // Return a simple text fallback
    return html
      .replace(/<[^>]*>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }
}

/**
 * Extract readable content using Mozilla Readability
 * This is the single source of truth for all content extraction in the application
 * Same technology that powers Firefox Reader Mode - the most reliable extraction method
 * Returns both text and HTML content along with metadata
 */
/**
 * Extract readable content from HTML.
 *
 * PRIMARY:   trafilatura Python sidecar — most accurate simulation of
 *            how Camp A AI crawlers (GPTBot, ClaudeBot, PerplexityBot) work.
 * FALLBACK:  Mozilla Readability — silent emergency only, fires when the
 *            Python sidecar is down. Logs a warning but never crashes analysis.
 */
export async function extractReadableContent(
  html: string,
  url: string,
): Promise<{
  text: string;
  cleanedHtml: string | null;
  author: string | null;
  publishedDate: string | null;
  lastUpdatedDate: string | null;
  _extractionMethod?: string;
}> {
  if (!html || html.trim().length === 0) {
    console.warn("[extraction] Empty HTML provided");
    return { text: "", cleanedHtml: null, author: null, publishedDate: null, lastUpdatedDate: null };
  }

  // ── PRIMARY: trafilatura sidecar ─────────────────────────────────────────
  const trafilaturaResult = await extractContent(html, url);

  if (trafilaturaResult.success) {
    const r = trafilaturaResult.result;

    // Build structured HTML with metadata prepended as semantic elements.
    // trafilatura now returns properly formatted HTML (h1/h2/ul/p/table),
    // which flows through Turndown to produce the same structured markdown
    // output that Readability used to generate.
    let structuredHtml = '';
    if (r.title)         structuredHtml += `<h1>${r.title}</h1>\n`;
    if (r.author)        structuredHtml += `<p class="byline">By: ${r.author}</p>\n`;
    if (r.publishedDate) structuredHtml += `<p class="published-date">Published: ${r.publishedDate}</p>\n`;
    structuredHtml += (r.html || '');

    // Derive plain text from structured HTML for word counting + AI analysis
    const plainText = structuredHtml
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    return {
      text: cleanTextContent(plainText),
      cleanedHtml: structuredHtml || null,
      author: r.author,
      publishedDate: r.publishedDate,
      lastUpdatedDate: r.lastUpdatedDate,
      _extractionMethod: r.extractionMethod,
    };
  }

  // ── EMERGENCY FALLBACK: Mozilla Readability ───────────────────────────────
  // Only reaches here when the trafilatura sidecar is down / circuit open.
  console.warn(`[extraction] Trafilatura unavailable — using Readability fallback. Reason: ${trafilaturaResult.error}`);

  try {
    const dom = new JSDOM(html, { url });
    const document = dom.window.document;

    const reader = new Readability(document, {
      debug: false,
      maxElemsToParse: 0,
      nbTopCandidates: 20,
      charThreshold: 100,
      classesToPreserve: ["caption", "credit", "author", "byline", "date", "time"],
    });

    const article = reader.parse();

    if (article && article.textContent) {
      const author = article.byline || null;
      let publishedDate: string | null = article.publishedTime || null;
      let lastUpdatedDate: string | null = null;

      if (!publishedDate) {
        for (const sel of [
          'meta[property="article:published_time"]', 'meta[name="publish_date"]',
          'meta[name="publication_date"]', 'time[datetime]', 'meta[itemprop="datePublished"]',
        ]) {
          const el = document.querySelector(sel);
          if (el) { publishedDate = el.getAttribute("content") || el.getAttribute("datetime") || null; if (publishedDate) break; }
        }
      }
      for (const sel of [
        'meta[property="article:modified_time"]', 'meta[name="last-modified"]',
        'meta[itemprop="dateModified"]', 'meta[property="og:updated_time"]',
      ]) {
        const el = document.querySelector(sel);
        if (el) { lastUpdatedDate = el.getAttribute("content") || el.getAttribute("datetime") || null; if (lastUpdatedDate) break; }
      }

      let textWithMeta = '';
      if (article.title)   textWithMeta += `# ${article.title}\n\n`;
      if (article.byline)  textWithMeta += `By: ${article.byline}\n\n`;
      if (publishedDate)   textWithMeta += `Published: ${publishedDate}\n\n`;
      textWithMeta += article.textContent;

      let htmlWithMeta = '';
      if (article.content) {
        if (article.title)  htmlWithMeta += `<h1>${article.title}</h1>\n`;
        if (article.byline) htmlWithMeta += `<p class="byline">By: ${article.byline}</p>\n`;
        htmlWithMeta += article.content;
      }

      return {
        text: cleanTextContent(textWithMeta),
        cleanedHtml: htmlWithMeta || null,
        author, publishedDate, lastUpdatedDate,
        _extractionMethod: 'readability-emergency',
      };
    }

    // Last resort: basic tag-strip
    return {
      text: extractBasicContent(html),
      cleanedHtml: null, author: null, publishedDate: null, lastUpdatedDate: null,
      _extractionMethod: 'basic-fallback',
    };
  } catch (err) {
    console.warn("[extraction] Readability fallback also failed:", err);
    return {
      text: extractBasicContent(html),
      cleanedHtml: null, author: null, publishedDate: null, lastUpdatedDate: null,
      _extractionMethod: 'basic-fallback',
    };
  }
}

/**
 * Fallback basic content extraction when Readability fails
 * Uses cheerio for lightweight HTML parsing
 */
export function extractBasicContent(html: string): string {
  const $ = cheerio.load(html);

  // Remove scripts, styles, and other non-content elements
  $("script, style, noscript, nav, header, footer, aside").remove();
  $(".nav, .navbar, .menu, .sidebar, .footer, .header").remove();
  $(".advertisement, .ads, .social-share, .comments").remove();

  // Collect all content from semantic HTML5 elements
  const contentParts: string[] = [];

  // Get ALL main elements
  $("main").each((_: number, elem: any) => {
    const text = $(elem).text().trim();
    if (text.length > 100) {
      contentParts.push(text);
    }
  });

  // Get ALL article elements
  $("article").each((_: number, elem: any) => {
    const text = $(elem).text().trim();
    if (text.length > 100) {
      contentParts.push(text);
    }
  });

  // If we don't have enough content, try common content selectors
  if (contentParts.join(" ").length < 500) {
    const contentSelectors = [
      ".content",
      ".main-content",
      ".post-content",
      ".entry-content",
      ".page-content",
      ".article-content",
      ".story-content",
      ".blog-content",
      "#content",
      "#main",
      '[role="main"]',
      "section.content",
    ];

    for (const selector of contentSelectors) {
      $(selector).each((_: number, elem: any) => {
        const text = $(elem).text().trim();
        if (text.length > 100) {
          contentParts.push(text);
        }
      });
    }
  }

  // If we have collected content, combine and return it
  if (contentParts.length > 0) {
    // Remove duplicates and combine
    const uniqueContent = Array.from(new Set(contentParts));
    return cleanTextContent(uniqueContent.join(" "));
  }

  // Extract paragraphs as last resort
  const paragraphs = $("p")
    .map((_: any, el: any) => $(el).text().trim())
    .get();
  const validParagraphs = paragraphs.filter((p: string) => p.length > 30);

  if (validParagraphs.length > 0) {
    return cleanTextContent(validParagraphs.join(" "));
  }

  // Very last resort
  return cleanTextContent($("body").text());
}

/**
 * Capture screenshot of a webpage using site-shot.com API.
 * Saves to /uploads/screenshots/{reportId}.png on disk and returns the public URL path.
 */
async function captureScreenshot(url: string, reportId: string): Promise<string | null> {
  try {
    const apiKey = process.env.SITESHOT_API_KEY;
    if (!apiKey) {
      console.warn("SITESHOT_API_KEY not found, screenshot capture disabled");
      return null;
    }

    // Make request to site-shot.com API - API key goes in URL
    const urlParams = new URLSearchParams({
      url: url,
      userkey: apiKey,
      width: "1200",
      height: "800",
      format: "png",
      scaled_width: "480",
      response_type: "json",
      delay_time: "3000",
      country: "us",
      no_cookie_popup: "1",
      timeout: "60000",
    });

    const response = await fetchWithTimeout(
      `https://api.site-shot.com/?${urlParams.toString()}`,
      {
        method: "GET",
        headers: {
          Accept: "application/json",
        },
      },
      70000,
    );

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(
        `Site-shot API error: ${response.status} ${response.statusText} - ${errorText}`,
      );
    }

    const result = await response.json();

    // Check if there's an error in the response
    if (result.error) {
      throw new Error(`Site-shot API error: ${result.error}`);
    }

    // Save screenshot as a file using the report ID as filename
    if (result.image) {
      const dataUrl: string = result.image;
      const base64Data = dataUrl.replace(/^data:image\/\w+;base64,/, "");
      const buffer = Buffer.from(base64Data, "base64");
      const screenshotsDir = path.join(process.cwd(), "uploads", "screenshots");
      await fs.mkdir(screenshotsDir, { recursive: true });
      const filePath = path.join(screenshotsDir, `${reportId}.png`);
      await fs.writeFile(filePath, buffer);
      return `/uploads/screenshots/${reportId}.png`;
    } else {
      throw new Error("No screenshot data returned from API");
    }
  } catch (error) {
    console.warn("Screenshot capture failed with site-shot.com:", error);
    return null;
  }
}

/**
 * Remove all CSS classes, IDs, and style attributes from HTML
 * This provides a clean HTML structure without any styling information
 */
export async function removeCSSFromHTML(html: string): Promise<string> {
  if (!html || html.trim().length === 0) return "";

  try {
    const $ = cheerio.load(html, {
      xmlMode: false,
    });

    // Remove style and link elements first (most efficient)
    $('style, link[rel="stylesheet"]').remove();

    // Process all elements in a single traversal for maximum efficiency
    $("*").each((_: number, elem: any) => {
      const attributes = elem.attribs;
      if (!attributes) return;

      // Get all attribute names once
      const attrNames = Object.keys(attributes);
      if (attrNames.length === 0) return;

      // Build array of attributes to remove in a single pass.
      //
      // Rules:
      //  - Always KEEP: id (anchor links, page type detection), aria-*, role,
      //    href, src, alt, title, type, name, content, rel, itemprop, itemtype,
      //    and semantic data-* attributes (component names, framework markers, etc.)
      //  - Always REMOVE: class, style (CSS noise)
      //  - Selectively REMOVE: tracking/analytics/UI-behaviour/volatile data-*
      //    attributes that carry no structural meaning for analysis.
      const trackingOrVolatileData = /^data-(analytics|gtm|ga-|ga_|track|tracking|event-|click|impression|view-|layer|push|toggle|dismiss|bs-|popper|tippy|tooltip|lazy|v-[a-f0-9]{4,}|react-[a-f0-9]{4,}|w-id|framer|mce-|intercom|segment|hubspot|drift|hotjar|heap|mixpanel|amplitude|fb-|facebook|pinterest|twitter-clid|session-|token-|csrf)/i;

      const attrsToRemove: string[] = [];

      for (const attr of attrNames) {
        if (attr === "class" || attr === "style") {
          // Always strip CSS-only attributes
          attrsToRemove.push(attr);
        } else if (attr.startsWith("data-")) {
          // Strip known tracking / UI-behaviour / volatile data attributes.
          // Keep everything else: data-reactroot, data-component, data-page-type,
          // data-testid, data-controller, data-author, data-category, etc.
          if (trackingOrVolatileData.test(attr)) {
            attrsToRemove.push(attr);
          }
        }
        // id, aria-*, role, href, src, alt, and all other semantic attrs are kept
      }

      // Remove all identified attributes at once
      if (attrsToRemove.length > 0) {
        const $elem = $(elem);
        attrsToRemove.forEach((attr) => $elem.removeAttr(attr));
      }
    });

    // Get the cleaned HTML
    return $.html();
  } catch (error) {
    console.warn("Error removing CSS from HTML:", error);
    // Return original HTML if processing fails
    return html;
  }
}

/**
 * Enhanced text cleaning for readability analysis
 */
export function cleanTextContent(text: string): string {
  if (!text) return "";

  return (
    text
      // Decode HTML entities
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&amp;/g, "&")
      .replace(/&[a-zA-Z0-9#]+;/g, " ")

      // Remove URLs (they add noise to readability metrics)
      .replace(/https?:\/\/[^\s]+/g, " ")
      .replace(/www\.[^\s]+/g, " ")

      // Remove technical artifacts but preserve readable punctuation
      .replace(/[{}[\]<>]/g, " ")
      .replace(/\|/g, " ")
      .replace(/_{2,}/g, " ")
      .replace(/-{3,}/g, " ")
      .replace(/={3,}/g, " ")

      // Remove excessive punctuation but preserve sentence structure
      .replace(/\.{3,}/g, "...")
      .replace(/!{2,}/g, "!")
      .replace(/\?{2,}/g, "?")

      // Clean up whitespace while preserving paragraph breaks
      .replace(/[ \t]+/g, " ")
      .replace(/\n\s*\n/g, "\n\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim()
  );
}

/**
 * Extract quotes from cleaned HTML deterministically
 */
async function extractQuotesFromHTML(
  cleanedHtml: string,
): Promise<Array<{ text: string; context: string; attribution?: string }>> {
  if (!cleanedHtml) return [];

  const quotes: Array<{ text: string; context: string; attribution?: string }> =
    [];
  const seen = new Set<string>();

  try {
    const $ = cheerio.load(cleanedHtml);

    // 1. Extract from blockquote elements
    $("blockquote").each((_: number, elem: any) => {
      const quoteText = $(elem).text().trim();
      if (quoteText && quoteText.length > 20 && !seen.has(quoteText)) {
        seen.add(quoteText);
        // Try to find attribution
        const nextElem = $(elem).next();
        let attribution = "";
        if (
          nextElem.is("cite, figcaption") ||
          nextElem.text().match(/^[-—–]\s*.+/)
        ) {
          attribution = nextElem
            .text()
            .replace(/^[-—–]\s*/, "")
            .trim();
        }

        // Get surrounding context
        const prevText = $(elem).prev().text().trim();
        const nextText = attribution || $(elem).next().text().trim();
        const context = `${prevText ? prevText.slice(-100) : ""}...${nextText ? nextText.slice(0, 100) : ""}`;

        quotes.push({
          text: quoteText,
          context: context,
          attribution: attribution || undefined,
        });
      }
    });

    // 2. Extract from q elements
    $("q").each((_: number, elem: any) => {
      const quoteText = $(elem).text().trim();
      if (quoteText && quoteText.length > 20 && !seen.has(quoteText)) {
        seen.add(quoteText);
        const parent = $(elem).parent();
        quotes.push({
          text: quoteText,
          context: parent.text().trim().slice(0, 200),
        });
      }
    });

    // 3. Extract from elements with class or id containing "quote"
    $('[class*="quote"], [id*="quote"]').filter((_: number, elem: any) => {
      const classes = ($(elem).attr('class') || '').toLowerCase();
      const id = ($(elem).attr('id') || '').toLowerCase();
      const excludePatterns = /(request[_-]?quote|quote[_-]?form|quote[_-]?btn|quote[_-]?button|get[_-]?a?[_-]?quote|insurance[_-]?quote|price[_-]?quote|quote[_-]?request)/;
      return !excludePatterns.test(classes) && !excludePatterns.test(id);
    }).each((_: number, elem: any) => {
      const quoteText = $(elem).text().trim();
      if (quoteText && quoteText.length > 20 && !seen.has(quoteText)) {
        seen.add(quoteText);

        // Try to find attribution within the element or nearby
        let attribution = "";

        // Look for attribution within the element (common patterns)
        const internalCite = $(elem)
          .find(
            'cite, .author, .attribution, [class*="author"], [class*="attribution"]',
          )
          .first();
        if (internalCite.length > 0) {
          attribution = internalCite.text().trim();
        }

        // If no internal attribution, look for patterns in the text itself
        if (!attribution) {
          const textLines = quoteText
            .split("\n")
            .map((line) => line.trim())
            .filter((line) => line.length > 0);
          if (textLines.length > 1) {
            const lastLine = textLines[textLines.length - 1];
            // Check if last line looks like attribution (starts with dash or common attribution words)
            if (
              lastLine.match(/^[-—–]\s*.+/) ||
              lastLine.match(/^(by|author|source):\s*.+/i)
            ) {
              attribution = lastLine
                .replace(/^[-—–]\s*/, "")
                .replace(/^(by|author|source):\s*/i, "")
                .trim();
              // Remove attribution from quote text
              const quoteWithoutAttribution = textLines
                .slice(0, -1)
                .join(" ")
                .trim();
              if (quoteWithoutAttribution.length > 20) {
                quotes.push({
                  text: quoteWithoutAttribution,
                  context: $(elem).parent().text().trim().slice(0, 200),
                  attribution: attribution,
                });
                return; // Skip the full text version below
              }
            }
          }
        }

        // Look for attribution in sibling elements
        if (!attribution) {
          const nextElem = $(elem).next();
          if (
            nextElem.is("cite, figcaption, .author, .attribution") ||
            nextElem.text().match(/^[-—–]\s*.+/)
          ) {
            attribution = nextElem
              .text()
              .replace(/^[-—–]\s*/, "")
              .trim();
          }
        }

        // Get surrounding context from parent
        const context = $(elem).parent().text().trim().slice(0, 200);

        quotes.push({
          text: quoteText,
          context: context,
          attribution: attribution || undefined,
        });
      }
    });

    // 4. Extract quotes from paragraphs using regex patterns
    const paragraphs = $("p").toArray();
    const quotePatterns = [
      // Double quotes
      /"([^"]{30,500})"/g,
      // Smart quotes
      /“([^”]{30,500})”/g,
    ];

    for (const elem of paragraphs) {
      const text = $(elem).text();

      for (const pattern of quotePatterns) {
        let match;
        while ((match = pattern.exec(text)) !== null) {
          const quoteText = match[1].trim();

          // Filter out likely false positives
          if (
            quoteText.length > 30 &&
            quoteText.length < 500 &&
            !seen.has(quoteText) &&
            // Check it's not code or technical content
            !quoteText.match(/[{}[\]<>]/) &&
            // Has some sentence structure
            (quoteText.match(/[.!?]/) || quoteText.split(" ").length > 5)
          ) {
            seen.add(quoteText);

            // Look for attribution patterns
            let attribution = "";
            const afterQuote = text.slice(
              match.index! + match[0].length,
              match.index! + match[0].length + 100,
            );
            const attributionMatch = afterQuote.match(
              /^\s*[-—–]\s*([A-Z][a-z]+(?:\s+[A-Z][a-z]+)*(?:\s*,\s*[^,\n]{2,40})?)/,
            );
            if (attributionMatch) {
              attribution = attributionMatch[1].trim();
            }

            // Check for "said/says" patterns before the quote
            const beforeQuote = text.slice(
              Math.max(0, match.index! - 100),
              match.index!,
            );
            const saidMatch = beforeQuote.match(
              /([A-Z][^,.\n]{2,50})\s+(said|says|stated|explained|noted|wrote|according to)\s*[,:]?\s*$/i,
            );
            if (saidMatch && !attribution) {
              attribution = saidMatch[1].trim();
            }

            quotes.push({
              text: quoteText,
              context: text.slice(
                Math.max(0, match.index! - 50),
                Math.min(text.length, match.index! + match[0].length + 50),
              ),
              attribution: attribution || undefined,
            });
          }
        }
      }
    }

    // 5. Look for testimonial patterns
    const testimonialPatterns = [
      /["“]([^"”]{30,500})["”][\s\n]*[-—–]\s*([A-Za-z\s,]+)/g,
      /([A-Z][^:]{2,50}):\s*["“]([^"”]{30,500})["”]/g,
    ];

    $("p, div").each((_: number, elem: any) => {
      const text = $(elem).text();
      for (const pattern of testimonialPatterns) {
        let match;
        while ((match = pattern.exec(text)) !== null) {
          let quoteText = "";
          let attribution = "";

          if (pattern.source.includes("[-—–]")) {
            quoteText = match[1].trim();
            attribution = match[2].trim();
          } else {
            attribution = match[1].trim();
            quoteText = match[2].trim();
          }

          const genericLabels = /^(note|warning|tip|example|important|caution|info|update|edit|see|source|related|reference|definition|syntax|usage|output|input|error|result|step|rule|summary)$/i;
          if (genericLabels.test(attribution.trim())) continue;

          if (!seen.has(quoteText) && quoteText.length > 30) {
            seen.add(quoteText);
            quotes.push({
              text: quoteText,
              context: text.slice(
                Math.max(0, match.index! - 50),
                Math.min(text.length, match.index! + match[0].length + 50),
              ),
              attribution: attribution,
            });
          }
        }
      }
    });

    // Deduplicate and sort by length (longer quotes often more substantial)
    return quotes
      .filter(q => q && q.text && q.text.trim().length > 0)
      .filter((q, i, arr) => arr.findIndex((x) => x.text === q.text) === i)
      .sort((a, b) => b.text.length - a.text.length)
      .slice(0, 20); // Return top 20 quotes
  } catch (error) {
    console.error("Error extracting quotes:", error);
    return [];
  }
}

/**
 * Extract statistics and data from cleaned HTML deterministically
 */
async function extractStatisticsFromHTML(
  cleanedHtml: string,
): Promise<Array<{ statistic: string; context: string; type: string }>> {
  if (!cleanedHtml) return [];

  const statisticsMap = new Map<
    string,
    { statistic: string; context: string; type: string }
  >();

  // Helper function to normalize statistic keys for deduplication
  const getStatKey = (
    type: string,
    value: string,
    qualifier: string = "",
  ): string => {
    // Normalize the value - remove extra spaces, tabs, newlines
    const normalizedValue = value
      .toLowerCase()
      .replace(/[\t\n\r]+/g, " ")
      .replace(/\s+/g, " ")
      .replace(/[,]/g, "")
      .trim();

    // Normalize the qualifier
    const normalizedQualifier = qualifier
      .toLowerCase()
      .replace(/\s+/g, "_")
      .replace(/[^a-z0-9_]/g, "")
      .trim();

    return `${type}:${normalizedValue}:${normalizedQualifier}`;
  };

  // Helper function to clean context text
  const cleanContext = (text: string): string => {
    return text
      .replace(/[\t]+/g, " ") // Replace tabs with spaces
      .replace(/[\r\n]+/g, " ") // Replace newlines with spaces
      .replace(/\s+/g, " ") // Normalize multiple spaces to single space
      .trim();
  };

  // Helper function to extract qualifiers for monetary values
  const extractMonetaryQualifier = (
    text: string,
    matchIndex: number,
    matchLength: number,
  ): string => {
    const afterMatch = text.slice(
      matchIndex + matchLength,
      matchIndex + matchLength + 50,
    );
    const qualifierMatch = afterMatch.match(
      /^\s*(per\s+\w+(?:\s+per\s+\w+)?|\/\w+|monthly|annually|yearly|weekly|daily)/i,
    );
    return qualifierMatch ? qualifierMatch[0].trim() : "";
  };

  try {
    const $ = cheerio.load(cleanedHtml);

    // Get only leaf-level block elements to avoid duplicates from nested elements
    const leafElements = $(
      "p, li, td, th, caption, figcaption, h1, h2, h3, h4, h5, h6, dt, dd",
    )
      .toArray()
      .filter((elem) => {
        // Include divs/spans only if they don't contain other block elements
        const tagName = elem.tagName.toLowerCase();
        if (tagName === "div" || tagName === "span") {
          return (
            $(elem).find(
              "p, li, td, th, caption, figcaption, dt, dd, h1, h2, h3, h4, h5, h6",
            ).length === 0
          );
        }
        return true;
      });

    for (const elem of leafElements) {
      const text = $(elem).text();
      if (!text || text.length < 10) continue;

      // Track used ranges to avoid overlapping matches
      const usedRanges: Array<{ start: number; end: number }> = [];

      const isOverlapping = (start: number, end: number): boolean => {
        return usedRanges.some(
          (range) =>
            (start >= range.start && start < range.end) ||
            (end > range.start && end <= range.end),
        );
      };

      // 1. Percentage patterns
      const percentPatterns = [
        /(\d+(?:\.\d+)?)\s*%/g,
        /(\d+(?:\.\d+)?)\s*percent/gi,
      ];

      for (const pattern of percentPatterns) {
        let match;
        while ((match = pattern.exec(text)) !== null) {
          if (isOverlapping(match.index!, match.index! + match[0].length))
            continue;

          const startIdx = Math.max(0, match.index! - 100);
          const endIdx = Math.min(
            text.length,
            match.index! + match[0].length + 100,
          );
          const context = cleanContext(text.slice(startIdx, endIdx));
          const stat = match[0].trim();
          const key = getStatKey("percentage", stat);

          const trivialPercentage = /100\s*%\s*(guarantee|satisfaction|free|refund|money[- ]?back|secure|safe|natural|organic|pure|authentic|cotton|juice)/i;
          if (!statisticsMap.has(key) && context.length > 20 && !trivialPercentage.test(context)) {
            statisticsMap.set(key, {
              statistic: stat,
              context: context,
              type: "percentage",
            });
            usedRanges.push({
              start: match.index!,
              end: match.index! + match[0].length,
            });
          }
        }
      }

      // 2. Growth/Change patterns
      const changePatterns = [
        /(increased?|decreased?|grew|fell|rose|dropped|surged|plummeted)\s+(?:by\s+)?(\d+(?:\.\d+)?)\s*(%|percent|times|fold|x)/gi,
        /(\d+(?:\.\d+)?)\s*(%|percent|times|fold|x)\s+(increase|decrease|growth|decline|rise|drop)/gi,
        /(up|down)\s+(\d+(?:\.\d+)?)\s*(%|percent|points)/gi,
      ];

      for (const pattern of changePatterns) {
        let match;
        while ((match = pattern.exec(text)) !== null) {
          if (isOverlapping(match.index!, match.index! + match[0].length))
            continue;

          const startIdx = Math.max(0, match.index! - 100);
          const endIdx = Math.min(
            text.length,
            match.index! + match[0].length + 100,
          );
          const context = cleanContext(text.slice(startIdx, endIdx));
          const key = getStatKey("change", match[0]);

          if (!statisticsMap.has(key) && context.length > 20) {
            statisticsMap.set(key, {
              statistic: match[0].trim(),
              context: context,
              type: "change",
            });
            usedRanges.push({
              start: match.index!,
              end: match.index! + match[0].length,
            });
          }
        }
      }

      // 3. Monetary values - enhanced to capture qualifiers directly in pattern
      const moneyPatterns = [
        // Capture currency with optional qualifier in one go
        /\$\s*(\d{1,3}(?:,\d{3})*(?:\.\d+)?)\s*(million|billion|trillion|thousand|k|m|b)?(?:\s+(per\s+\w+(?:\s+per\s+\w+)?|\/\w+|monthly|annually|yearly|weekly|daily))?/gi,
        /(\d{1,3}(?:,\d{3})*(?:\.\d+)?)\s*(USD|EUR|GBP|dollars?|euros?|pounds?)(?:\s+(per\s+\w+(?:\s+per\s+\w+)?|\/\w+|monthly|annually|yearly|weekly|daily))?/gi,
        /€\s*(\d{1,3}(?:,\d{3})*(?:\.\d+)?)(?:\s+(per\s+\w+(?:\s+per\s+\w+)?|\/\w+|monthly|annually|yearly|weekly|daily))?/gi,
        /£\s*(\d{1,3}(?:,\d{3})*(?:\.\d+)?)(?:\s+(per\s+\w+(?:\s+per\s+\w+)?|\/\w+|monthly|annually|yearly|weekly|daily))?/gi,
      ];

      for (const pattern of moneyPatterns) {
        let match;
        while ((match = pattern.exec(text)) !== null) {
          if (isOverlapping(match.index!, match.index! + match[0].length))
            continue;

          // The full match already includes the qualifier if present
          const fullStat = match[0].trim();

          // Extract just the numeric value for the key
          const numericMatch = fullStat.match(/[\$€£]?\s*\d[\d,.]*/);
          const numericValue = numericMatch ? numericMatch[0] : fullStat;

          // Extract the qualifier part for the key
          const qualifierPart = fullStat
            .replace(
              /[\$€£]?\s*\d[\d,.]*\s*(million|billion|trillion|thousand|k|m|b)?/i,
              "",
            )
            .trim();

          const startIdx = Math.max(0, match.index! - 100);
          const endIdx = Math.min(
            text.length,
            match.index! + match[0].length + 100,
          );
          const context = cleanContext(text.slice(startIdx, endIdx));

          const key = getStatKey("monetary", numericValue, qualifierPart);

          // Only add if we don't have this exact statistic already
          if (!statisticsMap.has(key) && context.length > 20) {
            statisticsMap.set(key, {
              statistic: fullStat.trim(),
              context: context,
              type: "monetary",
            });
            usedRanges.push({
              start: match.index!,
              end: match.index! + match[0].length,
            });
          }
        }
      }

      // 4. Rankings and positions
      const rankingPatterns = [
        /(#|number|no\.?)\s*(\d+)\s+(?:in|among|of|worldwide|globally|nationally)/gi,
        /(top|first|second|third)\s+(\d+|three|five|ten|twenty)/gi,
        /ranked?\s+(\d+(?:st|nd|rd|th))/gi,
        /(\d+(?:st|nd|rd|th))\s+(?:place|position|rank)/gi,
      ];

      for (const pattern of rankingPatterns) {
        let match;
        while ((match = pattern.exec(text)) !== null) {
          if (isOverlapping(match.index!, match.index! + match[0].length))
            continue;

          const startIdx = Math.max(0, match.index! - 100);
          const endIdx = Math.min(
            text.length,
            match.index! + match[0].length + 100,
          );
          const context = cleanContext(text.slice(startIdx, endIdx));
          const key = getStatKey("ranking", match[0]);

          if (!statisticsMap.has(key) && context.length > 20) {
            statisticsMap.set(key, {
              statistic: match[0].trim(),
              context: context,
              type: "ranking",
            });
            usedRanges.push({
              start: match.index!,
              end: match.index! + match[0].length,
            });
          }
        }
      }

      // 5. Ratios and fractions
      const ratioPatterns = [
        /(\d+)\s*(?:out of|of)\s*(\d+)/gi,
        /(\d+):(\d+)\s*ratio/gi,
        /(one|two|three|four|five|six|seven|eight|nine|ten|half|quarter|third)\s+(?:of|in)\s+(?:every\s+)?(\d+|every|all)/gi,
      ];

      for (const pattern of ratioPatterns) {
        let match;
        while ((match = pattern.exec(text)) !== null) {
          if (isOverlapping(match.index!, match.index! + match[0].length))
            continue;

          const beforeRatio = text.slice(Math.max(0, match.index! - 20), match.index!).toLowerCase();
          const paginationPrefix = /(page|step|part|item|slide|chapter|section|episode|result)\s*$/i;
          if (paginationPrefix.test(beforeRatio)) continue;

          const startIdx = Math.max(0, match.index! - 100);
          const endIdx = Math.min(
            text.length,
            match.index! + match[0].length + 100,
          );
          const context = cleanContext(text.slice(startIdx, endIdx));

          if (context.length > 20) {
            const key = getStatKey("ratio", match[0]);
            if (!statisticsMap.has(key)) {
              statisticsMap.set(key, {
                statistic: match[0].trim(),
                context: context,
                type: "ratio",
              });
              usedRanges.push({
                start: match.index!,
                end: match.index! + match[0].length,
              });
            }
          }
        }
      }

      // 6. Large numbers with context
      const largeNumberPatterns = [
        /(\d{1,3}(?:,\d{3})+|\d{2,})\s+(users?|customers?|employees?|people|visitors?|downloads?|views?|clicks?|sales?|units?|items?|products?)/gi,
        /(millions?|billions?|thousands?)\s+of\s+(\w+)/gi,
        /(\d+(?:\.\d+)?)\s*(million|billion|thousand|k|m|b)\s+(\w+)/gi,
      ];

      for (const pattern of largeNumberPatterns) {
        let match;
        while ((match = pattern.exec(text)) !== null) {
          if (isOverlapping(match.index!, match.index! + match[0].length))
            continue;

          const startIdx = Math.max(0, match.index! - 100);
          const endIdx = Math.min(
            text.length,
            match.index! + match[0].length + 100,
          );
          const context = cleanContext(text.slice(startIdx, endIdx));
          const key = getStatKey("count", match[0]);

          if (!statisticsMap.has(key) && context.length > 20) {
            statisticsMap.set(key, {
              statistic: match[0].trim(),
              context: context,
              type: "count",
            });
            usedRanges.push({
              start: match.index!,
              end: match.index! + match[0].length,
            });
          }
        }
      }

      // 7. Statistical terms
      const statTermPatterns = [
        /(average|mean|median|mode)\s+(?:of\s+)?(\$?\d+(?:\.\d+)?)/gi,
        /(\d+(?:\.\d+)?)\s+(average|mean|median)/gi,
      ];

      for (const pattern of statTermPatterns) {
        let match;
        while ((match = pattern.exec(text)) !== null) {
          if (isOverlapping(match.index!, match.index! + match[0].length))
            continue;

          const startIdx = Math.max(0, match.index! - 100);
          const endIdx = Math.min(
            text.length,
            match.index! + match[0].length + 100,
          );
          const context = cleanContext(text.slice(startIdx, endIdx));
          const key = getStatKey("statistical_measure", match[0]);

          if (!statisticsMap.has(key) && context.length > 20) {
            statisticsMap.set(key, {
              statistic: match[0].trim(),
              context: context,
              type: "statistical_measure",
            });
            usedRanges.push({
              start: match.index!,
              end: match.index! + match[0].length,
            });
          }
        }
      }

      // 8. Time-based statistics
      const timePatterns = [
        /(\d+)\s+(years?|months?|weeks?|days?|hours?|minutes?|seconds?)\s+(ago|later|since|before|after)/gi,
        /(since|from|between)\s+(\d{4}|\d{1,2}\/\d{1,2}\/\d{2,4})/gi,
        /(\d+)\s*-\s*year\s+(high|low|record|period|span)/gi,
      ];

      for (const pattern of timePatterns) {
        let match;
        while ((match = pattern.exec(text)) !== null) {
          if (isOverlapping(match.index!, match.index! + match[0].length))
            continue;

          const startIdx = Math.max(0, match.index! - 100);
          const endIdx = Math.min(
            text.length,
            match.index! + match[0].length + 100,
          );
          const context = cleanContext(text.slice(startIdx, endIdx));
          const key = getStatKey("temporal", match[0]);

          const hasQuantitativeContext = /(\d+%|\$\d|\d+\s*(million|billion|thousand|users?|customers?|increase|decrease|growth|revenue|sales|profit))/i.test(context);
          if (!statisticsMap.has(key) && context.length > 20 && hasQuantitativeContext) {
            statisticsMap.set(key, {
              statistic: match[0].trim(),
              context: context,
              type: "temporal",
            });
            usedRanges.push({
              start: match.index!,
              end: match.index! + match[0].length,
            });
          }
        }
      }

      // 9. Scores and ratings
      const scorePatterns = [
        /(\d+(?:\.\d+)?)\s*\/\s*(\d+)\s*(stars?|points?|score)/gi,
        /(\d+(?:\.\d+)?)\s+(stars?|points?|score)/gi,
        /rated?\s+(\d+(?:\.\d+)?)\s*(?:out of\s*)?(?:\d+)?/gi,
        /score(?:d|s)?\s+(\d+(?:\.\d+)?)/gi,
      ];

      for (const pattern of scorePatterns) {
        let match;
        while ((match = pattern.exec(text)) !== null) {
          if (isOverlapping(match.index!, match.index! + match[0].length))
            continue;

          const startIdx = Math.max(0, match.index! - 100);
          const endIdx = Math.min(
            text.length,
            match.index! + match[0].length + 100,
          );
          const context = cleanContext(text.slice(startIdx, endIdx));
          const key = getStatKey("score", match[0]);

          if (!statisticsMap.has(key) && context.length > 20) {
            statisticsMap.set(key, {
              statistic: match[0].trim(),
              context: context,
              type: "score",
            });
            usedRanges.push({
              start: match.index!,
              end: match.index! + match[0].length,
            });
          }
        }
      }

      // 10. Speed and rate metrics
      const speedPatterns = [
        /(\d+(?:\.\d+)?)\s*(mph|kmh|km\/h|m\/s|fps|Mbps|Gbps|KB\/s|MB\/s|GB\/s)/gi,
        /(\d+(?:\.\d+)?)\s*(miles?|kilometers?|km)\s*per\s*(hour|minute|second)/gi,
        /(\d+(?:\.\d+)?)\s*(requests?|queries?|transactions?)\s*per\s*(second|minute|hour)/gi,
      ];

      for (const pattern of speedPatterns) {
        let match;
        while ((match = pattern.exec(text)) !== null) {
          if (isOverlapping(match.index!, match.index! + match[0].length))
            continue;

          const startIdx = Math.max(0, match.index! - 100);
          const endIdx = Math.min(
            text.length,
            match.index! + match[0].length + 100,
          );
          const context = cleanContext(text.slice(startIdx, endIdx));
          const key = getStatKey("speed", match[0]);

          if (!statisticsMap.has(key) && context.length > 20) {
            statisticsMap.set(key, {
              statistic: match[0].trim(),
              context: context,
              type: "speed",
            });
            usedRanges.push({
              start: match.index!,
              end: match.index! + match[0].length,
            });
          }
        }
      }

      // 11. Comparisons and multipliers
      const comparisonPatterns = [
        /(\d+(?:\.\d+)?)\s*x\s+(faster|slower|better|worse|more|less|higher|lower)/gi,
        /(\d+(?:\.\d+)?)\s*times\s+(faster|slower|better|worse|more|less|higher|lower)/gi,
        /(\d+(?:\.\d+)?)\s*-?fold\s*(increase|decrease|improvement|reduction)?/gi,
      ];

      for (const pattern of comparisonPatterns) {
        let match;
        while ((match = pattern.exec(text)) !== null) {
          if (isOverlapping(match.index!, match.index! + match[0].length))
            continue;

          const startIdx = Math.max(0, match.index! - 100);
          const endIdx = Math.min(
            text.length,
            match.index! + match[0].length + 100,
          );
          const context = cleanContext(text.slice(startIdx, endIdx));
          const key = getStatKey("comparison", match[0]);

          if (!statisticsMap.has(key) && context.length > 20) {
            statisticsMap.set(key, {
              statistic: match[0].trim(),
              context: context,
              type: "comparison",
            });
            usedRanges.push({
              start: match.index!,
              end: match.index! + match[0].length,
            });
          }
        }
      }

      // 12. Distance and size metrics
      const distancePatterns = [
        /(\d+(?:\.\d+)?)\s*(miles?|kilometers?|km|meters?\b|feet|ft\b|inches|yards?|yd\b)/gi,
        /(\d+(?:\.\d+)?)\s*(GB|MB|KB|TB|gigabytes?|megabytes?|kilobytes?|terabytes?)/gi,
        /(\d+(?:\.\d+)?)\s*(square|sq\.?)\s*(feet|meters?|miles?|kilometers?)/gi,
      ];

      for (const pattern of distancePatterns) {
        let match;
        while ((match = pattern.exec(text)) !== null) {
          if (isOverlapping(match.index!, match.index! + match[0].length))
            continue;

          const startIdx = Math.max(0, match.index! - 100);
          const endIdx = Math.min(
            text.length,
            match.index! + match[0].length + 100,
          );
          const context = cleanContext(text.slice(startIdx, endIdx));
          const key = getStatKey("distance", match[0]);

          if (!statisticsMap.has(key) && context.length > 20) {
            statisticsMap.set(key, {
              statistic: match[0].trim(),
              context: context,
              type: "distance",
            });
            usedRanges.push({
              start: match.index!,
              end: match.index! + match[0].length,
            });
          }
        }
      }

      // 13. Frequency patterns (require numeric context to avoid false positives like "daily newsletter")
      const frequencyPatterns = [
        /(once|twice|thrice|\d+\s*times?)\s*(per|a|every)\s*(day|week|month|year|hour|minute)/gi,
        /\d+[\s,]*(?:times?\s+)?(daily|weekly|monthly|yearly|hourly|annually|quarterly)/gi,
        /(daily|weekly|monthly|yearly|hourly|annually|quarterly)\s+\d/gi,
        /every\s+(\d+)\s*(days?|weeks?|months?|years?|hours?|minutes?)/gi,
      ];

      for (const pattern of frequencyPatterns) {
        let match;
        while ((match = pattern.exec(text)) !== null) {
          if (isOverlapping(match.index!, match.index! + match[0].length))
            continue;

          const startIdx = Math.max(0, match.index! - 100);
          const endIdx = Math.min(
            text.length,
            match.index! + match[0].length + 100,
          );
          const context = cleanContext(text.slice(startIdx, endIdx));
          const key = getStatKey("frequency", match[0]);

          if (!statisticsMap.has(key) && context.length > 20) {
            statisticsMap.set(key, {
              statistic: match[0].trim(),
              context: context,
              type: "frequency",
            });
            usedRanges.push({
              start: match.index!,
              end: match.index! + match[0].length,
            });
          }
        }
      }
    }

    // Extract from tables if present
    $("table").each((_: number, table: any) => {
      const rows = $(table).find("tr").toArray();
      const headers = $(table)
        .find("th")
        .map((_: number, th: any) => cleanContext($(th).text()))
        .get()
        .join(", ");

      for (const row of rows) {
        const cells = $(row).find("td, th").toArray();
        for (const cell of cells) {
          const cellText = cleanContext($(cell).text());
          // Look for cells with numbers
          const isJustYear = /^\d{4}$/.test(cellText.trim());
          const isJustSmallNumber = /^\d{1,2}$/.test(cellText.trim());
          const isPagination = /^(page|prev|next|\d+\s*of\s*\d+)$/i.test(cellText.trim());
          if (cellText.match(/\d+/) && cellText.length < 100 && !isJustYear && !isJustSmallNumber && !isPagination) {
            const rowText = cleanContext($(row).text());
            if (rowText.length > 10) {
              const key = getStatKey("tabular", cellText, headers);
              if (!statisticsMap.has(key)) {
                statisticsMap.set(key, {
                  statistic: cellText,
                  context: headers ? `${headers}: ${rowText}` : rowText,
                  type: "tabular",
                });
              }
            }
          }
        }
      }
    });

    // Convert map to array and filter
    return Array.from(statisticsMap.values())
      .filter((s) => {
        // Filter out likely false positives
        return (
          s.context.length > 20 &&
          !s.context.match(/[{}[\]<>]/) && // Not code
          !s.context.match(/\.(jpg|png|gif|css|js|html)/i)
        ); // Not file references
      })
      .sort((a, b) => {
        // Prioritize by type importance
        const typePriority: Record<string, number> = {
          monetary: 15, // Monetary values should be highest priority
          percentage: 14,
          change: 13,
          ranking: 12,
          score: 11,
          comparison: 10,
          statistical_measure: 9,
          count: 8,
          speed: 7,
          ratio: 6,
          distance: 5,
          temporal: 4,
          frequency: 3,
          tabular: 2,
        };
        return (typePriority[b.type] || 0) - (typePriority[a.type] || 0);
      })
      .slice(0, 50); // Return top 50 statistics to capture more data
  } catch (error) {
    console.error("Error extracting statistics:", error);
    return [];
  }
}

/**
 * Run all active AI prompts on the markdown content
 */
async function runAIPrompts(
  markdownContent: string,
  url: string,
  skipPrompts: string[] = [],
): Promise<Record<string, any>> {
  const results: Record<string, any> = {};

  try {
    // Get all active AI prompts from the database
    const prompts = await storage.getAIPrompts();
    const activePrompts = prompts.filter((p) => p.isActive);

    if (activePrompts.length === 0) {
      console.log("No active AI prompts found");
      return results;
    }

    console.log(`Running ${activePrompts.length} AI prompts for URL: ${url}`);

    // Filter out prompts that should be skipped
    const promptsToRun = activePrompts.filter((prompt) => {
      // Skip quotes and stats prompts as they are handled deterministically
      if (prompt.name === "quotes" || prompt.name === "stats") {
        console.log(
          `Skipping prompt: ${prompt.name} (using deterministic extraction)`,
        );
        return false;
      }

      // Skip any prompts in the skipPrompts array
      if (skipPrompts.includes(prompt.name)) {
        console.log(`Skipping prompt: ${prompt.name}`);
        return false;
      }

      // Skip the default semantic_summary prompt if it exists (it's just an example)
      if (prompt.name === "semantic_summary" && activePrompts.length > 1) {
        return false;
      }

      return true;
    });

    console.log(`Running ${promptsToRun.length} AI prompts in parallel`);
    const aiService = new AIService();
    await aiService.ensureInitialized();
    aiService.setProviderConfig({ provider: 'groq', model: 'llama-3.3-70b-versatile' });

    // Run all prompts in parallel for better performance
    const promptResults = await Promise.allSettled(
      promptsToRun.map(async (prompt) => {
        const startTime = Date.now();
        console.log(`Starting prompt: ${prompt.name}`);

        try {
          // Get a simple text response from the AI
          const result = await aiService.performSemanticAnalysis(
            markdownContent.substring(0, 50000),
            prompt.name,
          );

          console.log(
            `Completed prompt: ${prompt.name} in ${Date.now() - startTime}ms`,
          );

          return {
            promptName: prompt.name,
            success: true,
            data: {
              id: prompt.id,
              name: prompt.name,
              description: prompt.description,
              result: result || "Analysis complete",
              timestamp: new Date().toISOString(),
              provider: aiService.getCurrentProviderName(),
            },
          };
        } catch (error: any) {
          console.error(
            `Error running prompt ${prompt.name} after ${Date.now() - startTime}ms:`,
            error,
          );

          // If it's the default prompt that failed, try to use a simpler approach
          if (prompt.name === "semantic_summary") {
            return {
              promptName: prompt.name,
              success: true,
              data: {
                id: prompt.id,
                name: prompt.name,
                description: prompt.description,
                result:
                  "This webpage contains information that has been processed for AI analysis.",
                timestamp: new Date().toISOString(),
              },
            };
          } else {
            return {
              promptName: prompt.name,
              success: false,
              data: {
                id: prompt.id,
                name: prompt.name,
                description: prompt.description,
                error: error?.message || "Failed to generate result",
                timestamp: new Date().toISOString(),
              },
            };
          }
        }
      }),
    );

    // Process the results from Promise.allSettled
    for (const result of promptResults) {
      if (result.status === "fulfilled" && result.value) {
        const { promptName, data } = result.value;
        results[promptName] = data;
      } else if (result.status === "rejected") {
        console.error(
          "Unexpected promise rejection in AI prompts:",
          result.reason,
        );
      }
    }

    return results;
  } catch (error) {
    console.error("Error running AI prompts:", error);
    return results;
  }
}

export async function startAnalysisWorker(jobId: string): Promise<void> {
  if (activeJobs.has(jobId)) {
    workerLogger.debug({ jobId }, 'Job is already active on this instance');
    return;
  }

  try {
    // Count active jobs across ALL instances using DB as source of truth
    const activeCount = await getActiveJobCountFromDB(jobId);

    if (activeCount >= MAX_CONCURRENT_JOBS) {
      workerLogger.info(
        { jobId, activeCount, max: MAX_CONCURRENT_JOBS },
        'Queueing job — max concurrent reached',
      );
      await pool.query(
        `UPDATE analysis_reports SET status = 'queued' WHERE id = $1`,
        [jobId]
      );
      return;
    }

    workerLogger.info(
      { jobId, activeCount: activeCount + 1, max: MAX_CONCURRENT_JOBS },
      'Starting job immediately',
    );
    activeJobs.set(jobId, true);
    processAnalysisJob(jobId).finally(() => {
      activeJobs.delete(jobId);
      workerLogger.info({ jobId, remaining: activeJobs.size }, 'Job finished');
      processQueuedJobs().catch(console.error);
    });
  } catch (error) {
    workerLogger.error({ jobId, err: (error as any)?.message }, 'Error starting analysis worker');
    // Fallback: start anyway if DB check fails
    if (!activeJobs.has(jobId)) {
      activeJobs.set(jobId, true);
      processAnalysisJob(jobId).finally(() => {
        activeJobs.delete(jobId);
        processQueuedJobs().catch(console.error);
      });
    }
  }
}

async function processAnalysisJob(jobId: string) {
  const startTime = Date.now();
  const stages: Record<string, number> = {};
  
  try {
    // Get the analysis report
    const report = await storage.getAnalysisReport(jobId);
    if (!report) {
      console.error(`Analysis report ${jobId} not found`);
      return;
    }

    // ── PASS 1: Plain HTTP fetch (fast, mimics AI crawler behaviour) ──────────
    await storage.updateAnalysisReport(jobId, {
      status: "fetching",
      currentStage: "Fetching page...",
    });
    console.log("Fetching HTML content once for all processing...");
    const startFetch = Date.now();
    const response = await fetchWithTimeout(
      report.url,
      {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (compatible; GenerativeReadiness/1.0; +https://generativereadiness.com/bot)",
        },
      },
      15000,
    );
    // TTFB = time from request start to first byte of response (before body read)
    const ttfbMs = Date.now() - startFetch;
    const staticHtml = await response.text();
    const fetchDuration = Date.now() - startFetch;
    stages["Fetch HTML"] = fetchDuration;
    stages["TTFB"] = ttfbMs;
    console.log(
      `HTML fetched in ${fetchDuration}ms (TTFB: ${ttfbMs}ms), size: ${staticHtml.length} bytes`,
    );

    // ── Cache deduplication: skip re-analysis if page hasn't changed ──────
    // Content analysis (readability, AI prompts, quotes/stats) can be cached,
    // but crawlability checks (robots.txt, sitemap, meta tags, headers) are
    // ALWAYS re-run — the user may have fixed a crawlability issue without
    // changing the page content itself.
    const contentHash = computeContentHash(staticHtml);
    const cachedReportId = await findCachedAnalysis(report.url, contentHash);
    if (cachedReportId && cachedReportId !== jobId) {
      const cloned = await cloneCachedResult(cachedReportId, jobId);
      if (cloned) {
        console.log(`[cache] Page unchanged — cloned content results from ${cachedReportId} into ${jobId} (hash: ${contentHash.slice(0, 12)}…)`);
        await storage.updateAnalysisReport(jobId, { currentStage: "Re-checking crawlability..." });

        // Always re-run crawlability checks even when content is cached.
        // Clear the host cache so robots.txt/sitemap are fetched fresh.
        try {
          const hostname = new URL(report.url).hostname;
          hostCache.clearHost(hostname);
          console.log(`[cache] Cleared host cache for ${hostname} — re-running crawlability checks`);
        } catch (e) {
          console.warn('[cache] Could not clear host cache:', e);
        }

        try {
          const clonedReport = await storage.getAnalysisReport(jobId);
          if (clonedReport) {
            // Re-run crawlability analysis with fresh network fetches
            const freshCrawlability = await analyzeCrawlability(
              report.url,
              staticHtml,
              {
                ttfbMs,
                responseHeaders: response.headers,
                normalStatusCode: response.status,
                altTextCoverage: (clonedReport.deterministicData as any)?.structural_analysis?.multimedia_analysis?.alt_text_coverage,
                internalLinkCount: (clonedReport.deterministicData as any)?.structural_analysis?.link_analysis?.internal_links,
              },
            );
            console.log(`[cache] Fresh crawlability score: ${freshCrawlability.overallScore} (was ${(clonedReport.deterministicData as any)?.crawlability_analysis?.overallScore || 'unknown'})`);

            // Also re-run robots.txt and sitemap analysis from analysisService
            // (these are the top-level fields separate from crawlability_analysis)
            const { hostname: host, protocol } = new URL(report.url);
            const { fetchRobotsTxt: fetchRobots, fetchSitemap: fetchSmap } = await import('../utils/crawlFetchers');

            const robotsFetch = await fetchRobots(host, report.url);
            let freshRobotsTxtAnalysis;
            if (robotsFetch.status !== 'success' || !robotsFetch.content) {
              freshRobotsTxtAnalysis = { accessible: false, allows_crawling: false, sitemap_references: [] as string[] };
            } else {
              const sitemapRefs = robotsFetch.content.match(/Sitemap:\s*(.+)/gi) || [];
              const hasRootDisallow = robotsFetch.content.split('\n').some((line: string) => {
                const stripped = line.replace(/#.*$/, '').trim().toLowerCase();
                return /^disallow\s*:\s*\/(\*)?$/.test(stripped);
              });
              freshRobotsTxtAnalysis = {
                accessible: true,
                allows_crawling: !hasRootDisallow,
                sitemap_references: sitemapRefs.map((ref: string) => ref.replace(/Sitemap:\s*/i, '').trim()),
              };
            }

            const sitemapUrl = `${protocol}//${new URL(report.url).host}/sitemap.xml`;
            const smapFetch = await fetchSmap(host, sitemapUrl);
            let freshSitemapAnalysis;
            if (smapFetch.status === 'not_found') {
              freshSitemapAnalysis = { xml_sitemap_found: false, sitemap_urls: [] as string[], sitemap_errors: ['XML sitemap not found at standard location'] };
            } else if (smapFetch.status === 'error') {
              freshSitemapAnalysis = { xml_sitemap_found: false, sitemap_urls: [] as string[], sitemap_errors: ['Error accessing sitemap'] };
            } else {
              const $sm = cheerio.load(smapFetch.content || '', { xmlMode: true });
              const urls = $sm('url loc').map((_: any, el: any) => $sm(el).text()).get();
              freshSitemapAnalysis = { xml_sitemap_found: true, sitemap_urls: urls, sitemap_errors: [] as string[] };
            }

            // Patch the deterministic data with fresh crawlability results
            const patchedDeterministicData = {
              ...(clonedReport.deterministicData as any),
              crawlability_analysis: freshCrawlability,
              robots_txt_analysis: freshRobotsTxtAnalysis,
              sitemap_analysis: freshSitemapAnalysis,
            };

            // Recompute scores with fresh crawlability data
            const reportForScoring = {
              url: clonedReport.url,
              deterministicData: patchedDeterministicData,
              aiPromptResults: clonedReport.aiPromptResults,
              contentAuthor: clonedReport.contentAuthor,
              contentPublishedDate: clonedReport.contentPublishedDate,
              contentLastUpdatedDate: clonedReport.contentLastUpdatedDate,
              llmData: clonedReport.llmData,
            };
            const clientContentScore = Math.round(calculateDetailedContentScore(reportForScoring).overall * 10 * 10) / 10;
            const clientOverallScore = calculateTotalAIReadinessScore(reportForScoring);
            const clientCrawlabilityScore = Math.round((freshCrawlability.overallScore || 0) * 10) / 10;

            await storage.updateAnalysisReport(jobId, {
              currentStage: null,
              deterministicData: patchedDeterministicData,
              finalScores: {
                overall: clientOverallScore,
                content_score: clientContentScore,
                crawlability_score: clientCrawlabilityScore,
                _fromCache: true,
                _crawlabilityRefreshed: true,
              },
            });
            console.log(`[cache] Updated report ${jobId} with fresh crawlability (score: ${clientCrawlabilityScore}) and recomputed overall: ${clientOverallScore}`);
          }
        } catch (err) {
          console.warn('[cache] Could not refresh crawlability on cached report, falling back to cloned scores:', err);
          // Fallback: at least set currentStage to null and compute scores from cloned data
          try {
            const clonedReport = await storage.getAnalysisReport(jobId);
            if (clonedReport) {
              const reportForScoring = {
                url: clonedReport.url,
                deterministicData: clonedReport.deterministicData,
                aiPromptResults: clonedReport.aiPromptResults,
                contentAuthor: clonedReport.contentAuthor,
                contentPublishedDate: clonedReport.contentPublishedDate,
                contentLastUpdatedDate: clonedReport.contentLastUpdatedDate,
                llmData: clonedReport.llmData,
              };
              const clientContentScore = Math.round(calculateDetailedContentScore(reportForScoring).overall * 10 * 10) / 10;
              const clientOverallScore = calculateTotalAIReadinessScore(reportForScoring);
              const clientCrawlabilityScore = Math.round(((clonedReport.deterministicData as any)?.crawlability_analysis?.overallScore || 0) * 10) / 10;
              await storage.updateAnalysisReport(jobId, {
                currentStage: null,
                finalScores: {
                  overall: clientOverallScore,
                  content_score: clientContentScore,
                  crawlability_score: clientCrawlabilityScore,
                  _fromCache: true,
                },
              });
            }
          } catch (innerErr) {
            console.warn('[cache] Could not patch scores on cloned report:', innerErr);
            await storage.updateAnalysisReport(jobId, { currentStage: null });
          }
        }
        return;
      }
      console.warn(`[cache] Clone failed for ${cachedReportId} → ${jobId}, proceeding with fresh analysis`);
    }

    // Compute raw visible word count from static HTML (what any bot gets from plain HTTP).
    // Use tag-stripped text — NOT Readability. Readability fails on non-article pages
    // (dashboards, topic listings, SPAs with SSR) and returns very low word counts even
    // when the HTML actually has thousands of visible words.
    const rawStaticText = staticHtml
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<style[\s\S]*?<\/style>/gi, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const rawStaticWordCount = rawStaticText.split(' ').filter((w: string) => w.length > 1).length;
    const rawStaticSnippet = rawStaticText.slice(0, 300) || '(no readable content in raw HTML)';

    // Readability extraction for content quality analysis (separate from bot-view metrics)
    const staticExtracted = await extractReadableContent(staticHtml, report.url);
    // Static Readability word count — measures main content from static HTML only.
    // Unlike rawStaticWordCount (which includes nav, footer, sidebar text), this reflects
    // what Readability considers the "article" content from the plain HTTP response.
    const staticReadabilityText = (staticExtracted.text || '').trim();
    const staticReadabilityWordCount = staticReadabilityText.split(/\s+/).filter((w: string) => w.length > 0).length;

    // Shared framework-marker detection used by both the pre-check and the final classification
    const frameworkDetection = (() => {
      const h = staticHtml;
      const hasNextJs    = h.includes('__NEXT_DATA__') || h.includes('id="__next"') || h.includes("id='__next'");
      const hasReact     = h.includes('data-reactroot') || h.includes('id="root"') || h.includes("id='root'");
      const hasVue       = h.includes('id="__nuxt"') || h.includes("id='__nuxt'") || h.includes('id="app"') || h.includes("id='app'") || h.includes('data-v-app');
      const hasAngular   = h.includes('ng-version=');
      const hasWebpack   = h.includes('__webpack_require__') || h.includes('webpackChunkName');
      const hasBundleOrChunk = /src=["'][^"']*(?:chunk|bundle)\.js["']/i.test(h);
      const hasNoscript  = /<noscript[^>]*>[\s\S]{0,300}(?:enable javascript|javascript is required|javascript to run)/i.test(h);
      const hasSPAMarkers = hasNextJs || hasReact || hasVue || hasAngular || hasWebpack || hasBundleOrChunk || hasNoscript;
      const detectedFramework: string | null = hasNextJs ? 'Next.js'
        : hasAngular ? 'Angular'
        : hasVue ? 'Vue/Nuxt'
        : hasReact ? 'React'
        : hasWebpack ? 'a JavaScript framework'
        : hasBundleOrChunk ? 'a JavaScript framework'
        : hasNoscript ? 'a JavaScript framework'
        : null;
      return { hasSPAMarkers, detectedFramework };
    })();
    const hasSPAMarkers = frameworkDetection.hasSPAMarkers;
    const detectedFramework = frameworkDetection.detectedFramework;

    // Pre-check to decide whether to spend resources on a headless browser render.
    // If SPA framework markers are detected, always render with Playwright.
    // SSR sites (e.g. angular.dev, react.dev) can produce 500+ static words via
    // Trafilatura but still need browser rendering for full content extraction.
    const quickJsCheck = hasSPAMarkers;

    // ── PASS 2: Headless browser fetch (only when JS rendering detected) ──────
    let pageHtml = staticHtml;
    let renderedWordCount: number | null = null;
    let renderedWithBrowser = false;
    let browserRenderError: string | undefined;
    let rawRenderedWordCount: number = 0; // word count from rendered HTML (when available)

    if (quickJsCheck) {
      console.log(`[browserRenderer] JS-rendered page detected (${rawStaticWordCount} static words) — attempting headless render`);
      await storage.updateAnalysisReport(jobId, { status: "rendering", currentStage: "Rendering JavaScript..." });

      const renderResult = await renderWithBrowser(report.url);

      if (renderResult.error === 'PLAYWRIGHT_DISABLED') {
        console.log('[browserRenderer] Playwright disabled — continuing with static HTML');
        browserRenderError = 'PLAYWRIGHT_DISABLED';
      } else if (renderResult.error) {
        browserRenderError = renderResult.error;
        console.warn(`[browserRenderer] Browser render error: ${renderResult.error}`);
      } else if (renderResult.html) {
        // Compute rendered word count using the SAME tag-stripping method as rawStaticWordCount
        // so the JS visibility gap comparison is apples-to-apples.
        // Previously we used Playwright's innerText word count (renderResult.wordCount),
        // but that uses a different extraction method than the static side's tag-stripping,
        // causing the static count to sometimes EXCEED the rendered count even when JS
        // adds content (tag-stripping is noisier and counts hidden/attribute text differently).
        const rawRenderedText = renderResult.html
          .replace(/<script[\s\S]*?<\/script>/gi, '')
          .replace(/<style[\s\S]*?<\/style>/gi, '')
          .replace(/<[^>]+>/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();
        rawRenderedWordCount = rawRenderedText.split(' ').filter((w: string) => w.length > 1).length;

        if (rawRenderedWordCount > rawStaticWordCount) {
          pageHtml = renderResult.html;
          renderedWordCount = rawRenderedWordCount;
          renderedWithBrowser = true;
          stages["Browser Render"] = 0; // timing already inside renderWithBrowser
          console.log(`[browserRenderer] Rendered HTML: ${rawRenderedWordCount} words (vs ${rawStaticWordCount} static)`);
        } else {
          // Browser rendered successfully but found similar/less content — SSR is working.
          // Still record the rendered word count so the gap visualization works.
          renderedWordCount = rawRenderedWordCount || rawStaticWordCount;
          renderedWithBrowser = true;
          stages["Browser Render"] = 0;
          console.log(`[browserRenderer] Rendered ${rawRenderedWordCount} words (vs ${rawStaticWordCount} static) — SSR content is adequate`);
        }
      }
    }

    // Extract readable content using Mozilla Readability (same technology as Firefox Reader Mode)
    // Uses browser-rendered HTML if available, static HTML otherwise
    console.log("Extracting content with Mozilla Readability...");
    const startReadability = Date.now();
    const extractedContent = renderedWithBrowser
      ? await extractReadableContent(pageHtml, report.url)
      : staticExtracted; // reuse the already-extracted static content
    const readabilityDuration = Date.now() - startReadability;
    stages["Mozilla Readability"] = readabilityDuration;

    const extractedText = extractedContent.text;
    let cleanedHtml = extractedContent.cleanedHtml;
    const contentAuthor = extractedContent.author;
    const contentPublishedDate = extractedContent.publishedDate;
    const contentLastUpdatedDate = extractedContent.lastUpdatedDate;

    // Guard against undefined/null extractedText
    const safeExtractedText = extractedText || '';
    const wordCount = safeExtractedText.trim().split(/\s+/).filter(w => w.length > 0).length;

    // Readability word count from rendered HTML (main content only).
    // When browser-rendered, extractedContent comes from rendered HTML → wordCount is rendered Readability.
    // When not rendered, fall back to staticReadabilityWordCount.
    const renderedReadabilityWordCount = renderedWithBrowser ? wordCount : staticReadabilityWordCount;
    // Strip <script> and <style> blocks before body-level heuristics so that
    // inline JS strings like console.error("key doesn't exist!") don't trigger
    // false-positive 404/403 detections.
    const htmlLower = pageHtml
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<style[\s\S]*?<\/style>/gi, '')
      .toLowerCase();
    
    // Content thresholds
    // "Minimal content" = truly empty/blocked pages (< 50 chars or < 10 words)
    // "Substantial content" = real article content (> 200 words) - skip most heuristics
    const minContentLength = 50;
    const minWordCount = 10;
    const substantialWordCount = 200;
    const hasMinimalContent = safeExtractedText.trim().length < minContentLength || wordCount < minWordCount;
    const hasSubstantialContent = wordCount >= substantialWordCount;
    
    let shouldFail = false;
    let errorMessage = "";
    let errorDetails: string[] = [];
    
    // STEP 1: Check HTTP response status (most reliable indicator)
    // These should ALWAYS fail regardless of content extracted
    if (response.status === 403) {
      shouldFail = true;
      errorMessage = "Access to this page is forbidden.";
      errorDetails = [
        "The website is blocking access to this specific page",
        "This could be due to geographic restrictions or access controls",
        "Try analyzing a publicly accessible page on this site"
      ];
    } else if (response.status === 404) {
      shouldFail = true;
      errorMessage = "This page was not found.";
      errorDetails = [
        "The URL may have changed or the page no longer exists",
        "Double-check the URL is correct and try again",
        "Try analyzing the main homepage instead"
      ];
    } else if (response.status >= 500) {
      shouldFail = true;
      errorMessage = "The website returned a server error.";
      errorDetails = [
        "The site may be experiencing technical difficulties",
        "Try again later when the site is working properly"
      ];
    } else if (response.status === 401) {
      shouldFail = true;
      errorMessage = "This page requires authentication to view.";
      errorDetails = [
        "The content is behind a login or paywall",
        "We can only analyze publicly accessible content",
        "Try analyzing a public page that doesn't require sign-in"
      ];
    }
    
    // Helper function to extract title tag content
    const getTitleContent = (html: string): string => {
      const titleMatch = html.match(/<title[^>]*>([^<]*)<\/title>/i);
      return titleMatch ? titleMatch[1].toLowerCase().trim() : '';
    };
    
    // Helper function to extract H1 content  
    const getH1Content = (html: string): string => {
      const h1Match = html.match(/<h1[^>]*>([^<]*)<\/h1>/i);
      return h1Match ? h1Match[1].toLowerCase().trim() : '';
    };
    
    const pageTitle = getTitleContent(pageHtml);
    const h1Content = getH1Content(pageHtml);
    
    // STEP 2: Check for error pages indicated by title/H1 (always run - these are strong signals)
    if (!shouldFail) {
      // Look for error indicators in title or H1 (definitive signals regardless of content)
      const titleHas403 = pageTitle.includes('403') || pageTitle.includes('forbidden');
      const titleHas404 = pageTitle.includes('404') || (pageTitle.includes('not found') && pageTitle.includes('page'));
      const titleHas500 = pageTitle.includes('500') || pageTitle.includes('server error') || pageTitle.includes('internal error');
      
      const h1Has403 = h1Content.includes('403') || h1Content.includes('forbidden') || h1Content.includes('access denied');
      const h1Has404 = h1Content.includes('404') || h1Content.includes('not found') || h1Content.includes('page not found');
      const h1Has500 = h1Content.includes('500') || h1Content.includes('server error') || h1Content.includes('internal error');
      
      if (titleHas403 || h1Has403) {
        shouldFail = true;
        errorMessage = "Access to this page is forbidden.";
        errorDetails = [
          "The website is blocking access to this specific page",
          "This could be due to geographic restrictions or access controls",
          "Try analyzing a publicly accessible page on this site"
        ];
      } else if (titleHas404 || h1Has404) {
        shouldFail = true;
        errorMessage = "This page was not found.";
        errorDetails = [
          "The URL may have changed or the page no longer exists",
          "Double-check the URL is correct and try again",
          "Try analyzing the main homepage instead"
        ];
      } else if (titleHas500 || h1Has500) {
        shouldFail = true;
        errorMessage = "The website returned a server error.";
        errorDetails = [
          "The site may be experiencing technical difficulties",
          "Try again later when the site is working properly"
        ];
      }
    }
    
    // STEP 3: Check for authentication/login pages (always run if password field detected)
    if (!shouldFail) {
      // Password field detection (flexible - handles various attribute formats)
      const hasPasswordField = /type\s*=\s*["']password["']/i.test(pageHtml);
      
      if (hasPasswordField) {
        // Check for login indicators in title
        const titleIndicatesLogin = pageTitle.includes('login') || pageTitle.includes('sign in') || 
                                     pageTitle.includes('log in') || pageTitle.includes('authenticate');
        
        // Check for auth challenge text patterns (clear "you need to log in" messaging)
        const hasAuthChallengeText = htmlLower.includes('please sign in') || htmlLower.includes('please log in') || 
                                      htmlLower.includes('you must be logged in') || htmlLower.includes('you must log in') ||
                                      htmlLower.includes('sign in to continue') || htmlLower.includes('log in to continue') ||
                                      htmlLower.includes('login required') || htmlLower.includes('sign in required') ||
                                      htmlLower.includes('authentication required') || htmlLower.includes('please authenticate');
        
        // Check for login form action patterns (flexible path matching)
        const hasLoginFormAction = /action\s*=\s*["'][^"']*\/(login|signin|sign-in|auth|session|account)[^"']*["']/i.test(pageHtml);
        
        // A dedicated login page: password field + (title indicates login OR challenge text OR login form action)
        const isLoginPage = titleIndicatesLogin || hasAuthChallengeText || hasLoginFormAction;
        
        if (isLoginPage) {
          shouldFail = true;
          errorMessage = "This page requires authentication to view.";
          errorDetails = [
            "The content is behind a login or paywall",
            "We can only analyze publicly accessible content",
            "Try analyzing a public page that doesn't require sign-in"
          ];
        }
      }
    }
    
    // If we successfully extracted substantial content (200+ words), skip remaining heuristic checks
    // Pages with real article content are not bot challenge pages or empty SPAs
    if (!shouldFail && hasSubstantialContent) {
      console.log(`Substantial content extracted (${wordCount} words) - proceeding with analysis`);
      // All clear - proceed with analysis
    }
    // STEP 4-5: Additional heuristics when we have limited content
    else if (!shouldFail && !hasSubstantialContent) {
      // Check for common error page phrases in body (only when content is limited)
      const bodyHas404 = htmlLower.includes("page not found") || htmlLower.includes("page you're looking for") ||
                          htmlLower.includes("page you are looking for") || htmlLower.includes("couldn't find that page") ||
                          htmlLower.includes("doesn't exist") || htmlLower.includes("does not exist");
      const bodyHas403 = htmlLower.includes("access denied") || htmlLower.includes("permission denied") ||
                          htmlLower.includes("you don't have permission") || htmlLower.includes("not authorized");
      
      if (bodyHas403) {
        shouldFail = true;
        errorMessage = "Access to this page is forbidden.";
        errorDetails = [
          "The website is blocking access to this specific page",
          "This could be due to geographic restrictions or access controls",
          "Try analyzing a publicly accessible page on this site"
        ];
      } else if (bodyHas404) {
        shouldFail = true;
        errorMessage = "This page was not found.";
        errorDetails = [
          "The URL may have changed or the page no longer exists",
          "Double-check the URL is correct and try again",
          "Try analyzing the main homepage instead"
        ];
      }
      
      // STEP 5: If we got minimal content, check for bot protection and SPA indicators
      if (!shouldFail && hasMinimalContent) {
        console.log(`Insufficient content extracted: ${safeExtractedText.length} chars, ${wordCount} words - checking for blocking indicators`);
        
        // Bot protection detection
        const hasCaptcha = htmlLower.includes('captcha') || htmlLower.includes('recaptcha') || htmlLower.includes('hcaptcha') || htmlLower.includes('cf-challenge');
        const hasCloudflareChallenge = (htmlLower.includes('cloudflare') && htmlLower.includes('checking your browser')) || 
                                        (htmlLower.includes('cf-ray') && htmlLower.includes('just a moment'));
        const hasBotChallenge = (htmlLower.includes('bot detected') || htmlLower.includes('bot verification') || 
                                 htmlLower.includes('are you a robot') || htmlLower.includes('prove you are human'));
        
        // JavaScript-heavy sites (SPA indicators)
        const hasReactRoot = pageHtml.includes('id="root"') || pageHtml.includes('id="app"') || pageHtml.includes('id="__next"');
        const hasMinimalBody = pageHtml.match(/<body[^>]*>[\s\S]{0,500}<\/body>/i);
        const hasScriptBundles = htmlLower.includes('bundle.js') || htmlLower.includes('main.js') || htmlLower.includes('app.js');
        
        if (hasCaptcha || hasCloudflareChallenge || hasBotChallenge) {
          shouldFail = true;
          errorMessage = "This website has bot protection that prevents automated analysis.";
          errorDetails = [
            "The site uses CAPTCHA or bot detection that blocks our analysis tool",
            "Try analyzing a different page on the same domain that may have less protection",
            "Some pages like blog posts or documentation may be more accessible"
          ];
        } else if (hasReactRoot || hasMinimalBody || hasScriptBundles) {
          shouldFail = true;
          errorMessage = "This page uses heavy JavaScript and renders content dynamically.";
          errorDetails = [
            "The page content is loaded via JavaScript after the initial page load",
            "Single-page applications (React, Vue, Angular) often have this limitation",
            "Try analyzing a page with server-rendered content instead",
            "Blog posts, documentation pages, and static content pages usually work better"
          ];
        } else {
          shouldFail = true;
          errorMessage = "No readable content was found on this page.";
          errorDetails = [
            "The page may be empty or contain only images/media without text",
            "The content structure may not be recognizable by our analysis tool",
            "Try analyzing a different page with more text content"
          ];
        }
      }
    }
    
    if (shouldFail) {
      // Format the full error message with details
      const fullErrorMessage = errorDetails.length > 0 
        ? `${errorMessage}\n\n**What you can try:**\n${errorDetails.map(d => `• ${d}`).join('\n')}`
        : errorMessage;
      
      await storage.updateAnalysisReport(jobId, {
        status: "failed",
        errorMessage: fullErrorMessage,
      });
      
      console.log(`Analysis job ${jobId} failed: ${errorMessage}`);
      return;
    }

    // Start screenshot capture early - runs in parallel with all analysis stages
    // This is non-blocking and will update the report when done
    console.log("Starting parallel screenshot capture...");
    const screenshotStartTime = Date.now();
    const screenshotPromise = captureScreenshot(report.url, jobId)
      .then(async (screenshotUrl) => {
        if (screenshotUrl) {
          const screenshotDuration = Date.now() - screenshotStartTime;
          await storage.updateAnalysisReport(jobId, { screenshotUrl });
          console.log(`Screenshot saved to disk in ${screenshotDuration}ms for job ${jobId}`);
        } else {
          console.log(`Screenshot capture returned null for job ${jobId}`);
        }
      })
      .catch((err) => {
        console.warn(`Screenshot capture failed for job ${jobId}:`, err);
      });

    // Stage 1: Deterministic Analysis (pass the already fetched HTML and extracted text)
    await storage.updateAnalysisReport(jobId, { status: "processing", currentStage: "Parsing content structure..." });
    console.log("Performing deterministic analysis with cached HTML...");
    const startDeterministic = Date.now();
    const deterministicData = await performDeterministicAnalysis(
      report.url,
      pageHtml,
      extractedText,
      {
        ttfbMs,
        responseHeaders: response.headers,
        normalStatusCode: response.status,
      },
    );
    const deterministicDuration = Date.now() - startDeterministic;
    stages["Deterministic Analysis"] = deterministicDuration;
    console.log(
      `Deterministic analysis completed in ${deterministicDuration}ms`,
    );

    // Remove all CSS classes from the cleaned HTML
    const startCssRemoval = Date.now();
    if (cleanedHtml) {
      cleanedHtml = await removeCSSFromHTML(cleanedHtml);
      console.log("Cleaned HTML with CSS classes removed");
    }
    stages["CSS Removal"] = Date.now() - startCssRemoval;

    // Convert cleaned HTML from Readability to markdown if available
    const startMarkdown = Date.now();
    let readabilityMarkdown: string | null = null;
    if (cleanedHtml) {
      readabilityMarkdown = await convertHtmlToMarkdown(cleanedHtml);
    }
    stages["HTML to Markdown"] = Date.now() - startMarkdown;

    // Compute static readability markdown for debug content views
    // When renderedWithBrowser is true, readabilityMarkdown is from rendered HTML,
    // so we need a separate markdown from static Readability extraction
    let readabilityStaticMarkdown: string | null = null;
    if (renderedWithBrowser && staticExtracted.cleanedHtml) {
      const cleanedStaticHtml = await removeCSSFromHTML(staticExtracted.cleanedHtml);
      readabilityStaticMarkdown = await convertHtmlToMarkdown(cleanedStaticHtml);
    } else {
      // No browser rendering — static and rendered are the same
      readabilityStaticMarkdown = readabilityMarkdown;
    }

    // Run Quotes/Stats Extraction and AI Prompts in parallel for speed
    // Screenshot runs in background after analysis completes to avoid blocking
    await storage.updateAnalysisReport(jobId, { currentStage: "Scoring & extracting signals..." });
    console.log("Starting parallel processing: Quotes/Stats, AI Prompts...");
    const startParallel = Date.now();

    // Helper functions for quotes/stats extraction
    const normalizeText = (text: string | undefined | null): string => {
      if (!text) return '';
      return text.toLowerCase().trim().replace(/\s+/g, ' ').substring(0, 100);
    };
    
    const getQuoteKey = (q: { text: string; context: string; attribution?: string }): string => {
      return normalizeText(q.text);
    };
    
    const getStatKey = (s: { statistic: string; context: string; type: string }): string => {
      return normalizeText(s.statistic);
    };

    // Define parallel tasks (screenshot runs separately in background after analysis completes)
    const quotesStatsTask = async () => {
      const start = Date.now();
      let deterministicResults: Record<string, any> = {};

      // ── Three-tier visibility classification ────────────────────────────────
      //
      //  TIER 1 — "full"      : found in trafilatura cleanedHtml (main content body).
      //                         Camp A AI crawlers (GPTBot, ClaudeBot) WILL see this.
      //
      //  TIER 2 — "low"       : found in static raw HTML but NOT in cleanedHtml.
      //                         In-HTML but outside main content (sidebars, footers,
      //                         testimonial widgets). Bots that don't strip boilerplate
      //                         may see it; trafilatura-style extractors won't.
      //
      //  TIER 3 — "invisible" : found in browser-rendered HTML but NOT in static HTML.
      //                         Loaded purely by JavaScript; invisible to ALL static
      //                         crawlers. Only detected when Playwright is enabled.
      //
      // Score impact: full=1.0, low=0.25, invisible=0.0 contribution weight.

      console.log("Extracting quotes and statistics from raw HTML...");

      // Rendered HTML (may equal staticHtml if browser render wasn't used)
      const sanitizedRenderedHtml = await sanitizeRawHtmlForExtraction(pageHtml);
      const renderedQuotes = await extractQuotesFromHTML(sanitizedRenderedHtml);
      const renderedStats  = await extractStatisticsFromHTML(sanitizedRenderedHtml);

      // Static HTML — always the plain HTTP response (used to detect invisible tier)
      let staticOnlyQuotes: typeof renderedQuotes = [];
      let staticOnlyStats:  typeof renderedStats  = [];
      if (renderedWithBrowser) {
        // Only meaningful when pageHtml ≠ staticHtml
        const sanitizedStaticHtml = await sanitizeRawHtmlForExtraction(staticHtml);
        staticOnlyQuotes = await extractQuotesFromHTML(sanitizedStaticHtml);
        staticOnlyStats  = await extractStatisticsFromHTML(sanitizedStaticHtml);
      } else {
        // pageHtml === staticHtml — no separate extraction needed
        staticOnlyQuotes = renderedQuotes;
        staticOnlyStats  = renderedStats;
      }

      const staticQuoteKeys = new Set(staticOnlyQuotes.map(getQuoteKey).filter(k => k));
      const staticStatKeys  = new Set(staticOnlyStats.map(getStatKey).filter(k => k));

      // Invisible = in browser-rendered HTML but absent from static HTML
      const invisibleQuotes = renderedWithBrowser
        ? renderedQuotes.filter(q => { const k = getQuoteKey(q); return k && !staticQuoteKeys.has(k); })
        : [];
      const invisibleStats = renderedWithBrowser
        ? renderedStats.filter(s => { const k = getStatKey(s); return k && !staticStatKeys.has(k); })
        : [];

      console.log(`Found ${renderedQuotes.length} rendered quotes (${invisibleQuotes.length} invisible), ${renderedStats.length} rendered stats (${invisibleStats.length} invisible)`);

      // Cleaned HTML (trafilatura main content)
      let cleanedQuotes: Array<{ text: string; context: string; attribution?: string }> = [];
      let cleanedStatistics: Array<{ statistic: string; context: string; type: string }> = [];
      if (cleanedHtml) {
        cleanedQuotes     = await extractQuotesFromHTML(cleanedHtml);
        cleanedStatistics = await extractStatisticsFromHTML(cleanedHtml);
        console.log(`Found ${cleanedQuotes.length} quotes and ${cleanedStatistics.length} stats in cleaned HTML (trafilatura)`);
      }

      const cleanedQuoteKeys = new Set(cleanedQuotes.map(getQuoteKey).filter(k => k));
      const cleanedStatKeys  = new Set(cleanedStatistics.map(getStatKey).filter(k => k));
      const invisibleQuoteKeys = new Set(invisibleQuotes.map(getQuoteKey).filter(k => k));
      const invisibleStatKeys  = new Set(invisibleStats.map(getStatKey).filter(k => k));

      // Low-visibility = in static HTML but not in cleanedHtml and not invisible
      const lowQuotes = staticOnlyQuotes.filter(q => {
        const k = getQuoteKey(q);
        return k && !cleanedQuoteKeys.has(k) && !invisibleQuoteKeys.has(k);
      });
      const lowStats = staticOnlyStats.filter(s => {
        const k = getStatKey(s);
        return k && !cleanedStatKeys.has(k) && !invisibleStatKeys.has(k);
      });

      console.log(`Visibility: quotes — ${cleanedQuotes.length} full / ${lowQuotes.length} low / ${invisibleQuotes.length} invisible`);
      console.log(`Visibility: stats  — ${cleanedStatistics.length} full / ${lowStats.length} low / ${invisibleStats.length} invisible`);

      // Build unified lists with three-tier visibleToAI flag
      const allQuotesWithVisibility = [
        ...cleanedQuotes.map(q     => ({ ...q, visibleToAI: 'full'      as const })),
        ...lowQuotes.map(q         => ({ ...q, visibleToAI: 'low'       as const })),
        ...invisibleQuotes.map(q   => ({ ...q, visibleToAI: 'invisible' as const })),
      ];
      const allStatsWithVisibility = [
        ...cleanedStatistics.map(s => ({ ...s, visibleToAI: 'full'      as const })),
        ...lowStats.map(s          => ({ ...s, visibleToAI: 'low'       as const })),
        ...invisibleStats.map(s    => ({ ...s, visibleToAI: 'invisible' as const })),
      ];

      // effectiveCount drives scoring: full counts 1.0, low counts 0.25, invisible 0.0
      const quotesEffective  = cleanedQuotes.length + lowQuotes.length * 0.25;
      const statsEffective   = cleanedStatistics.length + lowStats.length * 0.25;

      // visibilityMultiplier: penalises scores when a high proportion is invisible (JS-only)
      // Invisible items represent a genuine AI-readiness failure — content that NO static
      // crawler can see. Low-visibility items are deprioritised but accessible.
      const quoteTotal = cleanedQuotes.length + lowQuotes.length + invisibleQuotes.length;
      const statTotal  = cleanedStatistics.length + lowStats.length + invisibleStats.length;

      const quotesInvisibleRatio = quoteTotal > 0 ? invisibleQuotes.length / quoteTotal : 0;
      const statsInvisibleRatio  = statTotal  > 0 ? invisibleStats.length  / statTotal  : 0;
      // Penalty: up to 50% reduction when all items are invisible
      const quotesVisibilityMultiplier = Math.max(0.5, 1 - quotesInvisibleRatio * 0.5);
      const statsVisibilityMultiplier  = Math.max(0.5, 1 - statsInvisibleRatio  * 0.5);

      if (cleanedQuotes.length > 0 || renderedQuotes.length > 0) {
        deterministicResults["quotes"] = {
          id: "deterministic_quotes",
          name: "quotes",
          description: "Quotes extracted deterministically from the content",
          result: JSON.stringify(cleanedQuotes, null, 2),
          allItems: JSON.stringify(allQuotesWithVisibility, null, 2),
          timestamp: new Date().toISOString(),
          provider: "deterministic",
          rawCount: renderedQuotes.length,
          cleanedCount: cleanedQuotes.length,
          missedCount: lowQuotes.length + invisibleQuotes.length,
          visibilityBreakdown: {
            full: cleanedQuotes.length,
            low: lowQuotes.length,
            invisible: invisibleQuotes.length,
            effectiveCount: quotesEffective,
            visibilityMultiplier: quotesVisibilityMultiplier,
          },
        };
      }

      if (cleanedStatistics.length > 0 || renderedStats.length > 0) {
        deterministicResults["stats"] = {
          id: "deterministic_stats",
          name: "stats",
          description: "Statistics and data points extracted deterministically from the content",
          result: JSON.stringify(cleanedStatistics, null, 2),
          allItems: JSON.stringify(allStatsWithVisibility, null, 2),
          timestamp: new Date().toISOString(),
          provider: "deterministic",
          rawCount: renderedStats.length,
          cleanedCount: cleanedStatistics.length,
          missedCount: lowStats.length + invisibleStats.length,
          visibilityBreakdown: {
            full: cleanedStatistics.length,
            low: lowStats.length,
            invisible: invisibleStats.length,
            effectiveCount: statsEffective,
            visibilityMultiplier: statsVisibilityMultiplier,
          },
        };
      }
      
      stages["Quotes & Stats Extraction"] = Date.now() - start;
      return deterministicResults;
    };

    const aiPromptsTask = async () => {
      const start = Date.now();
      console.log("Running AI prompts on markdown content...");
      const result = await runAIPrompts(readabilityMarkdown || "", report.url);
      stages["AI Prompts"] = Date.now() - start;
      return result;
    };

    const vectorConsensusTask = async () => {
      try {
        // Extract title from raw HTML
        const titleMatch = staticHtml.match(/<title[^>]*>([^<]+)<\/title>/i);
        const pageTitle = titleMatch ? titleMatch[1].trim() : '';
        if (!pageTitle || !extractedText || extractedText.length < 100) {
          return { vector_consensus: null };
        }
        const { calculateVectorConsensus } = await import('../services/embeddingService');
        const result = await calculateVectorConsensus(pageTitle, extractedText);
        return { vector_consensus: result };
      } catch (err: any) {
        console.warn('[vectorConsensus] Failed:', err?.message);
        return { vector_consensus: null };
      }
    };

    // Execute quotes/stats and AI prompts in parallel (screenshot runs in background after completion)
    const [deterministicResults, aiResults, vectorConsensusResult] = await Promise.all([
      quotesStatsTask(),
      aiPromptsTask(),
      vectorConsensusTask(),
    ]);

    const parallelDuration = Date.now() - startParallel;
    console.log(`Parallel processing completed in ${parallelDuration}ms (Quotes/Stats + AI Prompts ran concurrently)`);

    // Merge deterministic results with AI results, preferring deterministic for quotes and stats
    const aiPromptResults = {
      ...aiResults,
      ...deterministicResults, // Deterministic results override AI results for quotes and stats
      ...vectorConsensusResult, // adds vector_consensus key
    };

    // Detect JavaScript-rendered (client-side-only) pages.
    //
    // Two-gate system designed to minimise false positives:
    //
    // GATE 1 — Framework marker required.
    //   We only flag a page if it contains at least one recognisable SPA/JS-framework
    //   signal in the raw HTML. Plain HTML, PHP, WordPress, etc. are never flagged.
    //
    // GATE 2 — Content quality check.
    //   Even if a framework is detected, we look at how much *quality* content the
    //   plain-HTTP fetch produced (via Readability):
    //     • 500+ words  → SSR is serving real content; no warning.
    //     • 200–499 words → ambiguous; inspect paragraph quality. If 5+ paragraphs
    //       contain 40+ characters of text (real sentences, not nav snippets), SSR
    //       is working and we don't warn. Otherwise we do.
    //     • <200 words   → flag it — a crawler would find almost nothing useful.
    // If SPA framework markers are present, classify as JS-rendered regardless
    // of static word count. SSR frameworks deliver HTML but the full experience
    // (and often additional content) requires JS execution.
    const isJavascriptRendered = hasSPAMarkers;

    // Calculate JS visibility gap (what AI bots miss)
    // Uses Readability-extracted word counts (main content only) for a meaningful comparison:
    //   staticWordCount   = Readability word count from static HTML (what AI bots extract)
    //   renderedWordCount = Readability word count from rendered HTML (what browsers see)
    // This compares main content only, excluding nav/footer/sidebar chrome.
    // When Playwright is disabled, renderedWordCount stays null and we skip the gap display.
    const jsVisibilityGap = (() => {
      if (!isJavascriptRendered) return null;
      if (renderedWordCount === null) {
        // Playwright not enabled or had an error — show the static Readability count so the user
        // knows what bots see, but don't fabricate a rendered count
        const isActuallyDisabled = browserRenderError === 'PLAYWRIGHT_DISABLED';
        return {
          staticWordCount: staticReadabilityWordCount,
          renderedWordCount: null as null,
          missingPercent: null as null,
          severity: 'unknown' as const,
          staticSnippet: rawStaticSnippet.slice(0, 300),
          renderedWithBrowser: false,
          browserRenderError: browserRenderError ?? 'Headless rendering not enabled',
          playwrightDisabled: isActuallyDisabled,
          detectedFramework,
        };
      }
      const effectiveRendered = renderedReadabilityWordCount;
      const effectiveStatic = staticReadabilityWordCount;
      const missingPct = effectiveRendered > 0
        ? Math.round(Math.max(0, 1 - effectiveStatic / effectiveRendered) * 100)
        : 0;
      const severity: 'low' | 'medium' | 'critical' =
        missingPct >= 70 ? 'critical' : missingPct >= 30 ? 'medium' : 'low';
      return {
        staticWordCount: effectiveStatic,
        renderedWordCount: effectiveRendered,
        missingPercent: missingPct,
        severity,
        staticSnippet: rawStaticSnippet.slice(0, 300),
        renderedWithBrowser,
        browserRenderError,
        playwrightDisabled: false,
        detectedFramework,
      };
    })();

    // ── Phase 2: Compute content pillar signals ─────────────────────────────
    const contentSignalsStart = Date.now();

    // 1. Density signals (entity ratio + fluff penalty)
    const densitySignals = analyzeDensity(safeExtractedText);

    // 2. Factuality signals: body external link density
    const factualitySignals = (() => {
      const $f = cheerio.load(pageHtml);
      // Count external links in content body only (exclude nav/header/footer/aside)
      $f('nav, header, footer, aside').remove();
      const contentArea = $f('main, article, [role="main"]');
      const searchIn = contentArea.length > 0 ? contentArea : $f('body');
      const baseDomain = (() => { try { return new URL(report.url).hostname; } catch { return ''; } })();
      let bodyExternalLinks = 0;
      searchIn.find('a[href]').each((_: number, el: any) => {
        const href = $f(el).attr('href');
        if (!href || href.startsWith('/') || href.startsWith('#')) return;
        try {
          if (new URL(href).hostname !== baseDomain) bodyExternalLinks++;
        } catch {}
      });
      const totalTokens = densitySignals.totalTokens || 1;
      const density = (bodyExternalLinks / totalTokens) * 1000;
      return { body_external_links: bodyExternalLinks, body_external_link_density: density };
    })();

    // 3. Structural signals: table/list density + heading hierarchy violations
    const structuralSignals = (() => {
      const $s = cheerio.load(pageHtml);
      // Table/List word density
      const structuredText = $s('table, ul, ol').text();
      const structuredWords = structuredText.split(/\s+/).filter((w: string) => w.length > 0).length;
      const totalTokens = densitySignals.totalTokens || 1;
      const tableListDensity = (structuredWords / totalTokens) * 100;

      // Heading hierarchy violations
      const headings = $s('h1, h2, h3, h4, h5, h6').toArray();
      let violations = 0;
      let prevLevel = 0;
      const headingTexts: string[] = [];
      const headingDetails: { level: number; text: string; issue?: string }[] = [];
      for (const h of headings) {
        const level = parseInt(h.tagName.charAt(1));
        const hText = $s(h).text().trim();
        const issue = prevLevel > 0 && level > prevLevel + 1 ? 'hierarchy_skip' : undefined;
        if (prevLevel > 0 && level > prevLevel + 1) violations++;
        prevLevel = level;
        headingTexts.push(hText.toLowerCase());
        headingDetails.push({ level, text: hText.substring(0, 80), issue });
      }
      // Count duplicate heading texts and collect them
      const textCount = new Map<string, number>();
      for (const t of headingTexts) {
        if (t) textCount.set(t, (textCount.get(t) || 0) + 1);
      }
      let dupeCount = 0;
      const duplicateHeadings: string[] = [];
      for (const [text, count] of textCount) {
        if (count > 1) {
          dupeCount += count - 1;
          duplicateHeadings.push(text);
        }
      }
      // Mark duplicate headings in details
      const dupeSet = new Set(duplicateHeadings);
      for (const hd of headingDetails) {
        if (dupeSet.has(hd.text.toLowerCase()) && !hd.issue) {
          hd.issue = 'duplicate';
        }
      }

      return {
        table_list_density: Math.round(Math.min(tableListDensity, 100) * 100) / 100,
        heading_hierarchy_violations: violations,
        duplicate_heading_count: dupeCount,
        duplicate_headings: duplicateHeadings.slice(0, 10), // top 10 for display
        heading_details: headingDetails.slice(0, 30),
      };
    })();

    // 4. Freshness signals: temporal word density
    const freshnessSignals = (() => {
      if (!safeExtractedText || safeExtractedText.length === 0) {
        return { temporal_word_density: 0, temporal_references: 0 };
      }

      // Strip footer/copyright sections before analysis
      let contentText = safeExtractedText;
      const footerIdx = contentText.search(/(?:copyright|©|all rights reserved)\s*/i);
      if (footerIdx > 0 && footerIdx > contentText.length * 0.5) {
        contentText = contentText.substring(0, footerIdx);
      }

      // Remove URLs to avoid matching years inside them
      contentText = contentText.replace(/https?:\/\/[^\s]+/gi, '');
      // Remove version numbers (v2.0, 3.14.1, Node 22.6.1, HTTP/2)
      contentText = contentText.replace(/\bv?\d+\.\d+(\.\d+)*/gi, '');
      contentText = contentText.replace(/\b(HTTP|TLS|SSL|Node|Python|Ruby|Go|PHP|Java)\s*\/?\s*\d+(\.\d+)*/gi, '');

      let temporalRefs = 0;
      try {
        const doc = nlp(contentText) as any;
        temporalRefs += (doc.dates?.() || doc.match('#Date')).length;
      } catch {}

      // Recent years — deduplicate (count each unique year once)
      const yearMatches = contentText.match(/\b(2024|2025|2026)\b/g);
      if (yearMatches) {
        const uniqueYears = new Set(yearMatches);
        temporalRefs += uniqueYears.size;
      }

      // Recency words
      const recencyMatches = contentText.match(/\b(recently|updated|latest|new|current|today|this year|this month)\b/gi);
      if (recencyMatches) temporalRefs += recencyMatches.length;

      const totalTokens = densitySignals.totalTokens || 1;
      const density = (temporalRefs / totalTokens) * 1000;
      return { temporal_word_density: Math.round(density * 100) / 100, temporal_references: temporalRefs };
    })();

    // 5. Uniqueness signals: TTR (Type-Token Ratio)
    const uniquenessSignals = (() => {
      const tokens = safeExtractedText.split(/\s+/).filter((w: string) => w.length > 0).map((w: string) => w.toLowerCase());
      if (tokens.length === 0) return { ttr: 0, uniqueTokens: 0, totalTokens: 0 };
      const uniqueTokens = new Set(tokens).size;
      // Use root TTR (sqrt) to normalize for text length
      const ttr = uniqueTokens / Math.sqrt(tokens.length);
      // Normalize to 0-1 range (typical root TTR for web content: 10-45)
      const normalizedTtr = Math.min(1, ttr / 45);
      return { ttr: Math.round(normalizedTtr * 1000) / 1000, uniqueTokens, totalTokens: tokens.length };
    })();

    stages["Content Signals"] = Date.now() - contentSignalsStart;

    // Add stage timing to deterministic data for debug logging
    const deterministicDataWithTiming = {
      ...deterministicData,
      density_signals: densitySignals,
      factuality_signals: factualitySignals,
      structural_signals: structuralSignals,
      freshness_signals: freshnessSignals,
      uniqueness_signals: uniquenessSignals,
      isJavascriptRendered,
      jsVisibilityGap,
      detectedFramework,
      _stageTiming: { ...stages, "Parallel Processing (Total)": parallelDuration },
      _analysisStartTime: startTime,
    };

    // Update status and save deterministic data with extracted text, markdown, and AI prompt results
    // Screenshot will be added in background after analysis completes
    await storage.updateAnalysisReport(jobId, {
      status: "analyzing_ai",
      deterministicData: deterministicDataWithTiming,
      extractedText,
      aiPromptResults,
      cleanedHtml,
      readabilityMarkdown,
      markdownContent: readabilityMarkdown,
      contentAuthor,
      contentPublishedDate,
      contentLastUpdatedDate,
      readabilityStaticMarkdown,
    });

    // Stage 2: AI Analysis — content clarity + helpfulness assessment via Gemini Flash
    let llmData = null;
    try {
      const aiForStage2 = new AIService();
      await aiForStage2.ensureInitialized();
      // Use Groq for Stage 2 — fast and cost-effective for content analysis
      aiForStage2.setProviderConfig({ provider: 'groq', model: 'llama-3.3-70b-versatile' });

      const stage2Content = (readabilityMarkdown || extractedText || "").substring(0, 40000);
      if (stage2Content.trim().length > 100) {
        const stage2Start = Date.now();
        const stage2Result = await Promise.race([
          aiForStage2.analyzeContent(stage2Content, report.url),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 20000)), // 20s timeout
        ]);
        llmData = stage2Result;
        stages["AI Stage 2"] = Date.now() - stage2Start;
        console.log(`Stage 2 AI analysis completed in ${stages["AI Stage 2"]}ms`);
      }
    } catch (err: any) {
      console.warn(`Stage 2 AI analysis failed (non-fatal): ${err?.message}`);
      llmData = null;
    }

    const totalTime = Date.now() - startTime;
    
    // Final stage timing with total
    const finalStageTiming = {
      ...stages,
      "Parallel Processing (Total)": parallelDuration,
      "Total Analysis Time": totalTime,
    };

    // Update deterministic data with complete stage timing
    // Build from deterministicDataWithTiming to preserve all previously stored fields
    const finalDeterministicData = {
      ...deterministicDataWithTiming,
      _stageTiming: finalStageTiming,
      _analysisEndTime: Date.now(),
    };

    // Compute the client-equivalent overall score using the same formula the report page uses,
    // so the sidebar can display it accurately without needing the full deterministicData.
    const reportForScoring = {
      url: report.url,
      deterministicData: finalDeterministicData,
      aiPromptResults,
      contentAuthor,
      contentPublishedDate,
      contentLastUpdatedDate,
      llmData,
    };
    // All four scores computed from shared/scoring.ts — single source of truth,
    // matching exactly what the report page displays.
    const clientOverallScore = calculateTotalAIReadinessScore(reportForScoring);
    const clientContentScore = Math.round(calculateDetailedContentScore(reportForScoring).overall * 10 * 10) / 10;
    const clientCrawlabilityScore = Math.round((finalDeterministicData.crawlability_analysis?.overallScore || 0) * 10) / 10;
    const finalScoresWithOverall = {
      overall: clientOverallScore,
      content_score: clientContentScore,
      crawlability_score: clientCrawlabilityScore,
    };

    // Update status to complete with all data (including content hash for cache dedup)
    await storage.updateAnalysisReport(jobId, {
      status: "complete",
      currentStage: null,
      deterministicData: finalDeterministicData,
      llmData,
      finalScores: finalScoresWithOverall,
      aiPromptResults, // Include AI prompt results in final update
      contentHash,
    });

    console.log(`Analysis job ${jobId} completed successfully in ${totalTime}ms`);
    console.log("Breakdown by stages:");
    Object.entries(stages).forEach(([stage, duration]) => {
      console.log(`- ${stage}: ${duration}ms (${((duration / totalTime) * 100).toFixed(1)}%)`);
    });

    // Screenshot was started in parallel at the beginning of analysis
    // It will complete independently and update the report when done
  } catch (error) {
    console.error(`Error processing analysis job ${jobId}:`, error);

    // Prepare error message for user
    let errorMessage = "An unexpected error occurred while analyzing the website.";
    
    if (error instanceof Error) {
      if (error.name === 'UnsafeRedirectError') {
        errorMessage = error.message;
      } else if (error.message.includes('timeout')) {
        errorMessage = "The website took too long to respond. Please try again later.";
      } else if (error.message.includes('ECONNREFUSED') || error.message.includes('connect')) {
        errorMessage = "Could not connect to the website. The site may be down or blocking our requests.";
      } else if (error.message.includes('ENOTFOUND')) {
        errorMessage = "The website domain could not be found. Please check the URL is correct.";
      }
    }

    // Update status to failed with error message
    await storage.updateAnalysisReport(jobId, {
      status: "failed",
      errorMessage,
    });
  }
}
