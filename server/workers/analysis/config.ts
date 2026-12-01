/**
 * Centralised configuration constants for the analysis worker pipeline.
 *
 * Environment-configurable values fall back to sensible defaults.
 * All other constants are documented here to avoid undocumented magic numbers
 * scattered across the codebase.
 */

// ── Concurrency ───────────────────────────────────────────────────────────

/** Maximum number of analysis jobs that can run in parallel on this instance. */
export const MAX_CONCURRENT_JOBS = parseInt(process.env.MAX_CONCURRENT_JOBS || '3', 10);

// ── AI prompt limits ──────────────────────────────────────────────────────

/**
 * Character limit for markdown content sent to Stage 1 AI prompts.
 * Keeps prompt payload under provider token limits while retaining
 * enough context for meaningful analysis.
 */
export const AI_STAGE1_CHAR_LIMIT = parseInt(process.env.AI_STAGE1_CHAR_LIMIT || '50000', 10);

/**
 * Character limit for markdown/text content sent to the Stage 2 AI
 * (full-page analyzeContent). Slightly smaller than Stage 1 because
 * Stage 2 uses a more structured prompt that consumes more tokens.
 */
export const AI_STAGE2_CHAR_LIMIT = parseInt(process.env.AI_STAGE2_CHAR_LIMIT || '40000', 10);

/**
 * Maximum time (ms) to wait for Stage 2 AI analysis before giving up.
 * Prevents a single slow LLM call from blocking the entire job.
 */
export const AI_STAGE2_TIMEOUT_MS = parseInt(process.env.AI_STAGE2_TIMEOUT_MS || '20000', 10);

// ── Content thresholds (error detection) ──────────────────────────────────

/** Minimum extracted text length (chars) to consider the page non-empty. */
export const MIN_CONTENT_LENGTH = 50;

/** Minimum word count to consider the page non-empty. */
export const MIN_WORD_COUNT = 10;

/** Word count at which a page is considered to have "substantial" content. */
export const SUBSTANTIAL_WORD_COUNT = 200;

/**
 * A thin page that runs JavaScript but has no framework markers is reported as
 * JavaScript-rendered only when rendering showed at least this share of its
 * visible text to be missing from the raw HTML: the report's own warning level.
 */
export const JS_SHELL_CONFIRMED_GAP_PERCENT = 10;

/**
 * A page "replaces its content" when at least this share of what visitors see
 * is missing from the raw HTML, and at least CONTENT_REPLACED_MIN_HIDDEN_PERCENT
 * of the raw HTML's main text is not visible to them: crawlers without
 * JavaScript read one page, visitors see another.
 */
export const CONTENT_REPLACED_MIN_GAP_PERCENT = 50;
export const CONTENT_REPLACED_MIN_HIDDEN_PERCENT = 50;
/** Less raw main text than this is a shell, not content that was replaced. */
export const CONTENT_REPLACED_MIN_RAW_WORDS = 100;
