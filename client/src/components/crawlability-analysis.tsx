import { Card, CardContent } from '@/components/ui/card';
import { CircularProgress } from '@/components/ui/circular-progress';
import { CollapsibleMetric, SortedMetrics } from '@/components/ui/collapsible-metric';
import {
  AlertTriangle,
  Check,
  Code,
  Monitor,
  EyeOff,
  FileText,
  X,
  type LucideIcon,
} from 'lucide-react';
import { LearnMore } from '@/components/ui/learn-more-button';
import { aiDirectivesScore, crawlabilityScoringVersionOf } from '@shared/crawlabilityScoring';
import { AI_SEARCH_BOTS, aiAgentsChecked, robotsAccessUnverified } from '@shared/siteChecks';
import { FIREWALL_BLOCK_FIX, firewallCheckView } from '@shared/firewallCheck';
import {
  EXTRACTABLE_CONTENT_MIN_PERCENT,
  type ExtractableContent,
} from '@shared/extractableContent';
import { cloudPage } from '@shared/selfHostPages';

// ── Interfaces ────────────────────────────────────────────────────────────

interface AnalysisResult {
  status: 'Pass' | 'Warn' | 'Fail';
  message: string;
  recommendation: string | null;
}

interface LLMTxtAnalysisResult extends AnalysisResult {
  isPresent: boolean;
  blocksLLMs: boolean;
  /** False when we got no answer. `isPresent: false` then means "not known". */
  checked?: boolean;
}

interface RobotsAnalysisResult extends AnalysisResult {
  isAccessible: boolean;
  blockedGenerativeAgents: string[];
  /** Training crawlers that are blocked. Present on reports scored on search and assistant bots only. */
  blockedTrainingAgents?: string[];
  robotsUrl: string;
  /** Bot protection answered in place of the file. */
  unverified?: boolean;
}

interface SitemapAnalysisResult extends AnalysisResult {
  sitemapUrl: string | null;
  isAccessibleAndValid: boolean;
}

interface WafAnalysis {
  status: 'Pass' | 'Warn' | 'Fail';
  message: string;
  blockedUserAgents: string[];
  unverifiedUserAgents?: string[];
  responseCode: number;
  /** False when the check sent crawler names from our own server. Absent on older reports. */
  verified?: boolean;
}

interface AiDirectives {
  noai: boolean;
  noimageai: boolean;
  noindex: boolean;
  raw: string[];
}

interface HtmlSizeAnalysis {
  bytes: number;
  domElements: number;
  status: 'Pass' | 'Warn' | 'Fail';
}

interface PaywallDetection {
  detected: boolean;
  signals: string[];
  status: 'Pass' | 'Fail';
}

interface GateResult {
  triggered: boolean;
  level: 'fatal' | 'severe' | 'major' | null;
  cap: number;
  reason: string | null;
}

interface CrawlabilityReport {
  httpsAnalysis: AnalysisResult;
  robotsAnalysis: RobotsAnalysisResult;
  sitemapAnalysis: SitemapAnalysisResult;
  llmTxtAnalysis: LLMTxtAnalysisResult;
  wafAnalysis?: WafAnalysis;
  /** The site refused GenReadyBot and served a browser name. */
  botRefusal?: { status: number };
  ttfbMs?: number;
  aiDirectives?: AiDirectives;
  htmlSizeAnalysis?: HtmlSizeAnalysis;
  paywallDetection?: PaywallDetection;
  altTextScore?: number;
  internalLinkScore?: number;
  gate?: GateResult;
  rawScore?: number;
  overallScore: number;
  summary: string;
}

interface JsVisibilityGapData {
  staticWordCount: number;
  renderedWordCount: number | null;
  missingPercent: number | null;
  severity: 'low' | 'medium' | 'critical' | 'unknown';
  renderedWithBrowser: boolean;
  detectedFramework?: string | null;
  rawStaticWordCount?: number;
  rawRenderedWordCount?: number;
  pageType?: string | null;
  /** The page replaces its content with JavaScript: crawlers read `hiddenWords` that visitors never see. */
  contentReplaced?: { rawWords: number; hiddenWords: number } | null;
}

interface CrawlabilityAnalysisProps {
  data: CrawlabilityReport;
  pageType?: string;
  jsVisibilityGap?: JsVisibilityGapData | null;
  /** How much of the page's main text the AI text extractor kept. */
  extractableContent?: ExtractableContent | null;
}

// ── Helpers ───────────────────────────────────────────────────────────────

function toBadge(status: 'Pass' | 'Warn' | 'Fail'): 'pass' | 'average' | 'fail' {
  if (status === 'Pass') return 'pass';
  if (status === 'Warn') return 'average';
  return 'fail';
}

const SectionLabel = ({ children }: { children: React.ReactNode }) => (
  <p className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider mt-3 mb-1">
    {children}
  </p>
);

/**
 * A row that rolls up more than one check (AI Access Rules: robots.txt and
 * llms.txt) shows each part's own status, so a reader sees which part set the
 * row's status without reading both messages.
 */
const SUB_CHECK_ICON = {
  Pass: { icon: Check, className: 'text-emerald-700' },
  Warn: { icon: AlertTriangle, className: 'text-amber-500' },
  Fail: { icon: X, className: 'text-red-600' },
} as const;

const SubCheckLabel = ({
  status,
  children,
}: {
  status: 'Pass' | 'Warn' | 'Fail';
  children: React.ReactNode;
}) => {
  const { icon: Icon, className } = SUB_CHECK_ICON[status];
  return (
    <p className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-400 uppercase tracking-wider mt-3 mb-1">
      <span title={status} className="inline-flex">
        <Icon className={`w-3.5 h-3.5 ${className}`} strokeWidth={2.5} aria-hidden />
        <span className="sr-only">{status}</span>
      </span>
      {children}
    </p>
  );
};

/** Short note after the AI Access Rules value when llms.txt is what lowers the row. */
function llmsTxtNote(llms: LLMTxtAnalysisResult) {
  if (llms.status === 'Pass') return undefined;
  if (llms.checked === false) return 'llms.txt not checked';
  return llms.isPresent ? 'llms.txt has issues' : 'No llms.txt';
}

const Tip = ({ children }: { children: React.ReactNode }) => (
  <li className="text-xs text-slate-600">{children}</li>
);

const Detail = ({ label, value }: { label: string; value: React.ReactNode }) => (
  <div className="flex gap-1 text-xs text-slate-600">
    <span className="text-slate-500">{label}:</span>
    <span>{value}</span>
  </div>
);

const Recommendation = ({ children }: { children: React.ReactNode }) => (
  <p className="text-sm text-blue-700 bg-blue-50 p-2 rounded mt-2">💡 {children}</p>
);

const SHARE_TONES = {
  ok: { fill: 'bg-emerald-500', value: 'text-emerald-700', hatch: null, remainder: '' },
  warn: {
    fill: 'bg-amber-500',
    value: 'text-amber-700',
    hatch: 'rgba(245,158,11,0.15)',
    remainder: 'text-amber-400',
  },
  critical: {
    fill: 'bg-red-500',
    // The figure stays amber, as the original gap bar drew it; only the bar turns red.
    value: 'text-amber-700',
    hatch: 'rgba(239,68,68,0.15)',
    remainder: 'text-red-400',
  },
} as const;

interface ShareBarProps {
  icon: LucideIcon;
  label: string;
  /** Grey aside next to the label, e.g. which crawlers or tools. */
  note: string;
  /** Right-aligned figure, e.g. "1,303 words". */
  value: string;
  /** Filled share, 0-100. */
  percent: number;
  tone: keyof typeof SHARE_TONES;
  /** Names the unfilled share ("hidden" reads "40% hidden"); hatched when the tone is not ok. */
  remainderLabel?: string;
  caption: string;
}

/** One labelled share bar: the "who sees what" comparisons in the rows below. */
function ShareBar({
  icon: Icon,
  label,
  note,
  value,
  percent,
  tone,
  remainderLabel,
  caption,
}: ShareBarProps) {
  const t = SHARE_TONES[tone];
  const remainder = 100 - percent;
  return (
    <div>
      <div className="flex items-center justify-between mb-1">
        <span className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
          <Icon className="w-3.5 h-3.5" /> {label}
          <span className="text-[10px] text-slate-400 font-normal">{note}</span>
        </span>
        <span className={`text-xs font-bold ${t.value}`}>{value}</span>
      </div>
      <div className="h-5 rounded-md bg-slate-100 overflow-hidden relative">
        <div
          className={`h-full rounded-md transition-all duration-700 ${t.fill}`}
          style={{ width: `${percent}%` }}
        />
        {remainderLabel && remainder > 0 && t.hatch && (
          <div
            className="absolute top-0 right-0 h-full flex items-center justify-center"
            style={{
              width: `${remainder}%`,
              backgroundImage: `repeating-linear-gradient(135deg, transparent, transparent 3px, ${t.hatch} 3px, ${t.hatch} 6px)`,
            }}
          >
            {remainder >= 10 && (
              <span className={`text-xs font-bold ${t.remainder}`}>
                {remainder}% {remainderLabel}
              </span>
            )}
          </div>
        )}
        <span
          className={`absolute left-2 inset-y-0 flex items-center text-xs font-bold ${percent >= 15 ? 'text-white' : 'text-slate-700'}`}
        >
          {percent}%
        </span>
      </div>
      <p className="text-[10px] text-slate-400 mt-0.5">{caption}</p>
    </div>
  );
}

// ── Main Component ────────────────────────────────────────────────────────

export function CrawlabilityAnalysis({
  data,
  pageType = 'Unknown',
  jsVisibilityGap,
  extractableContent = null,
}: CrawlabilityAnalysisProps) {
  const report = data;

  // ── Derive statuses for each metric ─────────────────────────────────────

  // 1. JavaScript Rendering Gap
  const isJsRendered = !!jsVisibilityGap;
  const missingPercent = jsVisibilityGap?.missingPercent ?? null;
  const isCritical = missingPercent != null && missingPercent >= 30;
  const hasAnyGap = missingPercent != null && missingPercent > 0;
  const visiblePercent = missingPercent != null ? 100 - missingPercent : 100;

  let visibilityStatus: 'pass' | 'average' | 'fail';
  let visibilityMessage: string;
  let visibilityRecommendation: string | null = null;

  const framework = jsVisibilityGap?.detectedFramework || 'a JavaScript framework';

  const LISTING_PAGE_TYPES = new Set([
    'CollectionPage',
    'CategoryPage',
    'SearchResultsPage',
    'HomePage',
    'LandingPage',
  ]);
  const isListingPage = jsVisibilityGap?.pageType
    ? LISTING_PAGE_TYPES.has(jsVisibilityGap.pageType)
    : false;

  if (!isJsRendered || !jsVisibilityGap) {
    visibilityStatus = 'pass';
    visibilityMessage =
      'Your content is delivered directly in HTML. A bot does not need JavaScript to read it.';
  } else if (missingPercent == null) {
    visibilityStatus = 'average';
    visibilityMessage = `Your site appears to be built with ${framework}. In tests, most AI crawlers (GPTBot, ClaudeBot, PerplexityBot) read only the raw HTML. We couldn't fully measure how much of your content is visible without JavaScript.`;
    visibilityRecommendation =
      'Re-run the analysis or ensure your site responds to our test crawler.';
  } else if (isListingPage && missingPercent != null && missingPercent < 10) {
    visibilityStatus = 'pass';
    visibilityMessage = `Your site is built with ${framework} and serves this listing page through server-side rendering, so its content is in the initial HTML and AI crawlers can read it without running JavaScript.`;
  } else if (missingPercent < 10) {
    visibilityStatus = 'pass';
    visibilityMessage = `Your site is built with ${framework}, and ${visiblePercent}% of your content is in the initial HTML. A bot does not need JavaScript to read it. This is probably thanks to server-side rendering (SSR) or static generation.`;
  } else if (jsVisibilityGap?.contentReplaced) {
    visibilityStatus = 'fail';
    visibilityMessage = `Your page replaces its content with JavaScript, so AI crawlers read a different page than your visitors. The raw HTML your server sends holds ${jsVisibilityGap.contentReplaced.hiddenWords.toLocaleString('en-US')} words that visitors never see, and ${missingPercent}% of what visitors see only appears after JavaScript runs. In tests, most AI crawlers (GPTBot, ClaudeBot, PerplexityBot) read only the raw HTML, so they get only that text.`;
    visibilityRecommendation =
      'Serve the content visitors see in the raw HTML (server-side rendering or static generation). Until then, check that the text in the raw HTML is current and says what the page says.';
  } else if (isCritical) {
    visibilityStatus = 'fail';
    visibilityMessage = `Your site is built with ${framework}. ${missingPercent}% of your content only loads after JavaScript runs in a browser. In tests, most AI crawlers (GPTBot, ClaudeBot, PerplexityBot) read only the raw HTML, so they do not get this part. Googlebot and Bingbot can run JavaScript.`;
    visibilityRecommendation =
      'Enable server-side rendering (SSR) or pre-render pages, so that the initial HTML has the full content.';
  } else {
    visibilityStatus = 'average';
    visibilityMessage = `Your site is built with ${framework}. ${missingPercent}% of your content needs JavaScript to appear. In tests, most AI crawlers (GPTBot, ClaudeBot, PerplexityBot) read only the raw HTML, so they do not get this part. Googlebot and Bingbot can run JavaScript.`;
    visibilityRecommendation =
      'Improve your server-side rendering, so that the initial HTML has the full content.';
  }

  // 2. Bot Access Rules (robots.txt + llm.txt combined)
  // Training crawlers blocked by the owner's choice. They do not lower the score.
  const trainingBlocked = Array.isArray(report.robotsAnalysis.blockedTrainingAgents)
    ? report.robotsAnalysis.blockedTrainingAgents
    : [];
  const robotsUnverified = robotsAccessUnverified(report.robotsAnalysis);
  const robotsStatus =
    robotsUnverified && report.robotsAnalysis.status === 'Pass'
      ? 'Warn'
      : report.robotsAnalysis.status;
  const botAccessStatus = toBadge(
    robotsStatus === 'Fail' || report.llmTxtAnalysis.status === 'Fail'
      ? 'Fail'
      : robotsStatus === 'Warn' || report.llmTxtAnalysis.status === 'Warn'
        ? 'Warn'
        : 'Pass',
  );

  // 4. Server response time
  const ttfb = report.ttfbMs;
  const ttfbStatus: 'pass' | 'average' | 'fail' =
    !ttfb || ttfb <= 0 ? 'pass' : ttfb < 500 ? 'pass' : ttfb < 1500 ? 'average' : 'fail';

  // 5. WAF. Only the firewall gate counts here: its reason is the one that
  // starts with "WAF". Matching any reason with "block" in it also caught
  // "robots.txt blocks some AI agents" and failed this row for robots rules.
  const isWafGate = Boolean(report.gate?.triggered && /^WAF\b/.test(report.gate.reason ?? ''));
  const firewall = firewallCheckView(report.wafAnalysis, report.botRefusal);
  const wafStatus: 'pass' | 'average' | 'fail' =
    isWafGate || report.botRefusal
      ? 'fail'
      : report.wafAnalysis
        ? toBadge(report.wafAnalysis.status)
        : 'pass';

  // 6. AI Directives
  const hasDirectives =
    report.aiDirectives &&
    (report.aiDirectives.noai || report.aiDirectives.noimageai || report.aiDirectives.noindex);
  // 0 points also means a limit of 30: noindex, and noai on reports from before version 9.
  const directivesScore = aiDirectivesScore(
    report.aiDirectives ?? {},
    crawlabilityScoringVersionOf(report),
  );
  const directivesStatus: 'pass' | 'average' | 'fail' =
    directivesScore === 0 ? 'fail' : directivesScore === 4 ? 'average' : 'pass';

  // 7. HTML Size
  const htmlSizeStatus = report.htmlSizeAnalysis ? toBadge(report.htmlSizeAnalysis.status) : 'pass';

  // 8. Paywall
  const paywallStatus: 'pass' | 'average' | 'fail' = report.paywallDetection?.detected
    ? 'fail'
    : 'pass';

  // 10. Internal Links
  const linkScore = report.internalLinkScore ?? 3;
  const linkStatus: 'pass' | 'average' | 'fail' = linkScore >= 2 ? 'pass' : 'average';

  // 2. Extractable Content
  const extractablePercent = extractableContent?.percent ?? null;
  const extractableFails =
    extractablePercent != null && extractablePercent < EXTRACTABLE_CONTENT_MIN_PERCENT;
  const extractableStatus: 'pass' | 'average' | 'fail' = extractableFails ? 'fail' : 'pass';
  const keptWords = extractableContent?.extractorWords.toLocaleString('en-US');
  const mainTextWords = extractableContent?.mainTextWords.toLocaleString('en-US');
  let extractableMessage: string;
  if (!extractableContent) {
    extractableMessage =
      'Not measured for this report. Run the analysis again to see how much of this page AI text extractors keep.';
  } else if (extractablePercent == null) {
    extractableMessage = `Not measured: this page has only ${mainTextWords} words of main text, too few to judge.`;
  } else if (extractableFails) {
    extractableMessage = `AI text extractors keep only ${extractablePercent}% of this page's main text: ${keptWords} of ${mainTextWords} words. They skip the rest, usually because it sits in card grids or inside links, so AI systems that collect pages this way never see it. We scored your content on the full main text.`;
  } else {
    extractableMessage = `AI text extractors keep ${extractablePercent}% of this page's main text (${keptWords} of ${mainTextWords} words). That is enough of the page.`;
  }

  // ── Render ──────────────────────────────────────────────────────────────

  return (
    <Card
      id="crawlability"
      className="border-0 shadow-lg shadow-slate-200/50 rounded-2xl overflow-hidden"
    >
      <CardContent className="p-0">
        {/* Header */}
        <div className="flex items-center gap-4 p-5 sm:p-6 pb-4">
          <CircularProgress
            value={report.overallScore}
            label={`${report.overallScore}`}
            size="sm"
            showLabel={false}
          />
          <div>
            <h2 className="text-lg font-semibold text-slate-900">Crawlability Analysis</h2>
            <p className="text-xs text-slate-500">
              How accessible your content is to AI crawlers and bots
            </p>
          </div>
        </div>

        {/* Gate Warning */}
        {report.gate?.triggered && (
          <div className="mx-5 sm:mx-6 mb-4 p-3 bg-red-50 border border-red-200 rounded-lg">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-red-600 flex-shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-semibold text-red-800">
                  Critical Issue: {report.gate.reason}
                </p>
                <p className="text-sm text-red-700 mt-1">
                  Score capped at {report.gate.cap}/100 ({report.gate.level} severity)
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Summary (hidden when gate warning is shown - it's redundant) */}
        {!report.gate?.triggered && (
          <div className="mx-5 sm:mx-6 mb-4 p-3 bg-slate-50 rounded-lg border border-slate-100">
            <p className="text-sm text-slate-700">{report.summary}</p>
          </div>
        )}

        {/* Divider */}
        <div className="flex items-center gap-2 px-5 sm:px-6 mb-1">
          <div className="flex-1 h-px bg-slate-200" />
        </div>

        {/* Metrics. Authored in checking order; SortedMetrics reorders the
            rendered rows worst-first, and is stable, so the checking order
            still decides ties within a status. */}
        <div>
          <SortedMetrics>
            {/* 1. JavaScript Rendering Gap */}
            <CollapsibleMetric
              status={visibilityStatus}
              name="JavaScript Rendering Gap"
              rawValue={isJsRendered && missingPercent != null ? `${visiblePercent}%` : undefined}
            >
              <SectionLabel>What we found</SectionLabel>
              <p className="text-xs text-slate-600">{visibilityMessage}</p>
              {visibilityRecommendation && (
                <Recommendation>{visibilityRecommendation}</Recommendation>
              )}

              {/* Details for JS-rendered sites */}
              {isJsRendered && jsVisibilityGap && (
                <>
                  <SectionLabel>Details</SectionLabel>
                  <div className="space-y-0.5">
                    {jsVisibilityGap.detectedFramework && (
                      <Detail
                        label="Framework detected"
                        value={jsVisibilityGap.detectedFramework}
                      />
                    )}
                    {missingPercent != null && (
                      <Detail label="Content gap" value={`${missingPercent}%`} />
                    )}
                    {jsVisibilityGap.contentReplaced && (
                      <Detail
                        label="Content replaced"
                        value={`${jsVisibilityGap.contentReplaced.hiddenWords.toLocaleString('en-US')} words only crawlers read`}
                      />
                    )}
                  </div>

                  {/* Crawler comparison */}
                  <SectionLabel>Who sees what</SectionLabel>
                  <div className="rounded-lg border border-slate-200 bg-white p-3 space-y-2">
                    <ShareBar
                      icon={EyeOff}
                      label="Fast AI crawlers"
                      note="GPTBot, ClaudeBot, PerplexityBot"
                      value={`${jsVisibilityGap.staticWordCount.toLocaleString()} words`}
                      percent={visiblePercent}
                      tone={isCritical ? 'critical' : hasAnyGap ? 'warn' : 'ok'}
                      remainderLabel="hidden"
                      caption="Read the raw HTML and, in tests, run no JavaScript"
                    />
                    {jsVisibilityGap.renderedWordCount != null && (
                      <ShareBar
                        icon={Monitor}
                        label="Deep crawlers"
                        note="Googlebot, browsers"
                        value={`${jsVisibilityGap.renderedWordCount.toLocaleString()} words`}
                        percent={100}
                        tone="ok"
                        caption="Can run JavaScript"
                      />
                    )}
                  </div>
                </>
              )}

              {isJsRendered && (
                <>
                  <SectionLabel>{isCritical ? 'How to fix' : 'How to improve'}</SectionLabel>
                  <ul className="list-disc list-inside space-y-1">
                    <Tip>Enable server-side rendering (SSR) or static site generation (SSG)</Tip>
                    <Tip>Use pre-rendering services to generate static HTML for crawlers</Tip>
                    <Tip>Turn off JavaScript in your browser to see what is in the raw HTML</Tip>
                    {isCritical && (
                      <Tip>
                        <a
                          href={cloudPage(
                            '/blog/how-to-fix-javascript-rendering-for-ai-crawlers-ssr-ssg-and-pre-rendering-guide',
                          )}
                          className="text-blue-600 hover:underline"
                        >
                          Read our SSR &amp; Prerendering Guide →
                        </a>
                      </Tip>
                    )}
                  </ul>
                </>
              )}
              <LearnMore metricKey="crawl-ai-content-visibility" />
            </CollapsibleMetric>

            {/* 2. Extractable Content */}
            <CollapsibleMetric
              status={extractableStatus}
              name="Extractable Content"
              rawValue={extractablePercent != null ? `${extractablePercent}%` : undefined}
            >
              <SectionLabel>What we found</SectionLabel>
              <p className="text-xs text-slate-600">{extractableMessage}</p>
              {extractableFails && (
                <Recommendation>
                  Give each item, such as a review or a card, its own article or section with a
                  heading and paragraph text. Extractors read that as content.
                </Recommendation>
              )}

              {extractableContent && extractablePercent != null && (
                <>
                  <SectionLabel>Details</SectionLabel>
                  <div className="space-y-0.5">
                    <Detail label="AI text extractors keep" value={`${keptWords} words`} />
                    <Detail label="Main text on the page" value={`${mainTextWords} words`} />
                    <Detail
                      label="Content score based on"
                      value={
                        extractableContent.scoredOn === 'main-text'
                          ? 'the full main text'
                          : 'what AI text extractors keep'
                      }
                    />
                  </div>

                  <SectionLabel>Who keeps what</SectionLabel>
                  <div className="rounded-lg border border-slate-200 bg-white p-3 space-y-2">
                    <ShareBar
                      icon={Code}
                      label="AI text extractors"
                      note="the kind used to build AI training data"
                      value={`${keptWords} words`}
                      percent={extractablePercent}
                      tone={extractableFails ? 'critical' : 'ok'}
                      remainderLabel="dropped"
                      caption="Keep only what they judge to be the main content"
                    />
                    <ShareBar
                      icon={FileText}
                      label="Main text on the page"
                      note="everything except header, navigation and footer"
                      value={`${mainTextWords} words`}
                      percent={100}
                      tone="ok"
                      caption="What a person reading the page sees"
                    />
                  </div>
                </>
              )}

              <SectionLabel>{extractableFails ? 'How to fix' : 'How to improve'}</SectionLabel>
              <ul className="list-disc list-inside space-y-1">
                <Tip>
                  Give each item its own <code>article</code> or <code>section</code> element with a
                  heading and paragraph text, inside <code>main</code>
                </Tip>
                <Tip>Link the title of each card instead of wrapping the whole card in a link</Tip>
                <Tip>Add a short written introduction to list and category pages</Tip>
                <Tip>
                  See exactly what extractors keep in the &quot;How AI sees your site&quot; section
                </Tip>
              </ul>
              <LearnMore metricKey="crawl-extractable-content" />
            </CollapsibleMetric>

            {/* 3. XML Sitemap */}
            <CollapsibleMetric
              status={toBadge(report.sitemapAnalysis.status)}
              name="Site Map"
              rawValue={
                report.sitemapAnalysis.status === 'Pass'
                  ? 'Found'
                  : report.sitemapAnalysis.status === 'Warn'
                    ? 'Has issues'
                    : 'Not found'
              }
            >
              <SectionLabel>What we found</SectionLabel>
              <p className="text-xs text-slate-600">{report.sitemapAnalysis.message}</p>
              {report.sitemapAnalysis.sitemapUrl && (
                <>
                  <SectionLabel>Details</SectionLabel>
                  <Detail
                    label="Sitemap URL"
                    value={
                      <code className="text-xs bg-slate-100 px-1.5 py-0.5 rounded font-mono">
                        {report.sitemapAnalysis.sitemapUrl}
                      </code>
                    }
                  />
                </>
              )}
              {report.sitemapAnalysis.recommendation && (
                <Recommendation>{report.sitemapAnalysis.recommendation}</Recommendation>
              )}
              <SectionLabel>How to improve</SectionLabel>
              <ul className="list-disc list-inside space-y-1">
                <Tip>Create an XML sitemap listing all important pages</Tip>
                <Tip>
                  Submit your sitemap to Google Search Console and Bing Webmaster Tools. OpenAI,
                  Anthropic and Perplexity do not say if their bots read it
                </Tip>
                <Tip>Keep the sitemap updated when adding or removing pages</Tip>
              </ul>
              <LearnMore metricKey="crawl-xml-sitemap" />
            </CollapsibleMetric>

            {/* 3. Bot Access Rules (robots.txt + llm.txt) */}
            <CollapsibleMetric
              status={botAccessStatus}
              name="AI Access Rules"
              rawValue={
                report.robotsAnalysis.blockedGenerativeAgents.length > 0
                  ? `${report.robotsAnalysis.blockedGenerativeAgents.length} of ${aiAgentsChecked(report.robotsAnalysis)} blocked`
                  : trainingBlocked.length > 0
                    ? `Search bots allowed, ${trainingBlocked.length} training crawler${trainingBlocked.length === 1 ? '' : 's'} blocked`
                    : robotsUnverified
                      ? 'Not verified'
                      : 'All allowed'
              }
              rawValueNote={llmsTxtNote(report.llmTxtAnalysis)}
            >
              <SubCheckLabel status={robotsStatus}>robots.txt</SubCheckLabel>
              <p className="text-xs text-slate-600">{report.robotsAnalysis.message}</p>
              {report.robotsAnalysis.recommendation && (
                <Recommendation>{report.robotsAnalysis.recommendation}</Recommendation>
              )}
              {report.robotsAnalysis.blockedGenerativeAgents.length > 0 && (
                <p className="text-xs text-red-700 mt-1">
                  <strong>Blocked AI agents:</strong>{' '}
                  {report.robotsAnalysis.blockedGenerativeAgents.join(', ')}
                </p>
              )}
              {trainingBlocked.length > 0 && (
                <p className="text-xs text-slate-600 mt-1">
                  <strong>Blocked training crawlers:</strong> {trainingBlocked.join(', ')}. This
                  asks these bots not to use your content for training. It does not stop AI search
                  from citing this page.
                  {trainingBlocked.some((bot) => bot.toLowerCase() === 'google-extended') &&
                    ' Google-Extended also controls whether Gemini apps can use the page to ground their answers.'}
                </p>
              )}

              <SubCheckLabel status={report.llmTxtAnalysis.status}>llms.txt</SubCheckLabel>
              <p className="text-xs text-slate-600">{report.llmTxtAnalysis.message}</p>
              {report.llmTxtAnalysis.recommendation && (
                <Recommendation>{report.llmTxtAnalysis.recommendation}</Recommendation>
              )}

              <SectionLabel>How to improve</SectionLabel>
              <ul className="list-disc list-inside space-y-1">
                <Tip>Ensure robots.txt allows the AI search bots: {AI_SEARCH_BOTS.join(', ')}</Tip>
                <Tip>
                  Do llms.txt last: some coding agents read it, but Google Search ignores it
                </Tip>
                <Tip>Review blocked user agents regularly as new AI crawlers emerge</Tip>
              </ul>
              <LearnMore metricKey="crawl-bot-access-rules" />
            </CollapsibleMetric>

            {/* 5. HTTPS Security */}
            <CollapsibleMetric
              status={toBadge(report.httpsAnalysis.status)}
              name="HTTPS Security"
              rawValue={
                report.httpsAnalysis.status === 'Pass'
                  ? 'Enabled'
                  : report.httpsAnalysis.status === 'Warn'
                    ? 'Partial'
                    : 'Not enabled'
              }
            >
              <SectionLabel>What we found</SectionLabel>
              <p className="text-xs text-slate-600">{report.httpsAnalysis.message}</p>
              {report.httpsAnalysis.recommendation && (
                <Recommendation>{report.httpsAnalysis.recommendation}</Recommendation>
              )}
              <SectionLabel>How to improve</SectionLabel>
              <ul className="list-disc list-inside space-y-1">
                <Tip>Enable HTTPS with a valid SSL/TLS certificate</Tip>
                <Tip>Redirect all HTTP traffic to HTTPS</Tip>
                <Tip>Use HSTS headers to enforce secure connections</Tip>
              </ul>
              <LearnMore metricKey="crawl-https-security" />
            </CollapsibleMetric>

            {/* 6. WAF / Bot Blocking */}
            <CollapsibleMetric
              status={wafStatus}
              name="Firewall"
              rawValue={isWafGate ? 'Blocking detected' : firewall.label}
            >
              <SectionLabel>What we found</SectionLabel>
              <p className="text-xs text-slate-600">
                {isWafGate
                  ? report.gate?.reason || 'Firewall or challenge page is blocking AI crawlers.'
                  : firewall.text}
              </p>
              {firewall.namesLabel && report.wafAnalysis && (
                <p
                  className={`text-xs mt-1 ${firewall.claimsBlock ? 'text-red-700' : 'text-amber-700'}`}
                >
                  <strong>{firewall.namesLabel}:</strong>{' '}
                  {report.wafAnalysis.blockedUserAgents.join(', ')}
                </p>
              )}
              {firewall.recommendation && !isWafGate && (
                <Recommendation>{firewall.recommendation}</Recommendation>
              )}
              {(report.wafAnalysis?.status === 'Fail' || isWafGate) && (
                <Recommendation>{FIREWALL_BLOCK_FIX}</Recommendation>
              )}
              <SectionLabel>How to improve</SectionLabel>
              <ul className="list-disc list-inside space-y-1">
                <Tip>
                  Let verified AI search bots pass your firewall, not every visitor with a bot name.
                  Training bots are your choice.
                </Tip>
                <Tip>
                  Do not test with a bot name from your own computer: a good firewall refuses a
                  false name
                </Tip>
                <Tip>Read the log of your firewall to see which verified crawlers it refused</Tip>
              </ul>
              <LearnMore metricKey="crawl-waf-bot-blocking" />
            </CollapsibleMetric>

            {/* 7. Server response time (final request only, not TTFB) */}
            <CollapsibleMetric
              status={ttfbStatus}
              name="Loading Speed"
              rawValue={ttfb && ttfb > 0 ? `${ttfb}ms` : undefined}
            >
              <SectionLabel>What we found</SectionLabel>
              <p className="text-xs text-slate-600">
                {ttfb && ttfb > 0
                  ? `${ttfb}ms - ${ttfb < 500 ? 'Fast response.' : ttfb < 1000 ? 'Acceptable speed. Under 500ms gets full points.' : ttfb < 1500 ? 'Slow response. Some bots fetch the page while a person waits.' : 'Very slow. OpenAI, Anthropic and Perplexity do not publish their time limits, so a fast answer is safer.'}`
                  : 'Could not measure the server response time for this page.'}
              </p>
              {ttfb && ttfb > 0 && (
                <>
                  <SectionLabel>Details</SectionLabel>
                  <Detail label="Response time" value={`${ttfb}ms`} />
                </>
              )}
              <SectionLabel>How to improve</SectionLabel>
              <ul className="list-disc list-inside space-y-1">
                <Tip>Use a CDN to serve content closer to crawlers</Tip>
                <Tip>Optimize server-side rendering and database queries</Tip>
                <Tip>Enable HTTP/2 or HTTP/3 for faster connections</Tip>
              </ul>
              <LearnMore metricKey="crawl-ttfb" />
            </CollapsibleMetric>

            {/* 8. AI Meta Directives */}
            <CollapsibleMetric
              status={directivesStatus}
              name="Meta Tags Restrictions"
              rawValue={
                hasDirectives
                  ? `${[report.aiDirectives!.noai, report.aiDirectives!.noimageai, report.aiDirectives!.noindex].filter(Boolean).length} restrictions`
                  : 'None'
              }
            >
              <SectionLabel>What we found</SectionLabel>
              {hasDirectives ? (
                <>
                  <p className="text-xs text-slate-600 mb-2">
                    Your page contains meta directives that restrict AI usage:
                  </p>
                  <div className="space-y-1">
                    {report.aiDirectives!.noai && (
                      <p className="text-xs text-amber-700 bg-amber-50 px-2 py-1 rounded">
                        ⚠️ <code>noai</code> - asks AI systems not to use this content. We know of
                        no large AI company that says it follows this tag
                      </p>
                    )}
                    {report.aiDirectives!.noimageai && (
                      <p className="text-xs text-amber-700 bg-amber-50 px-2 py-1 rounded">
                        ⚠️ <code>noimageai</code> - asks AI systems not to use the images
                      </p>
                    )}
                    {report.aiDirectives!.noindex && (
                      <p className="text-xs text-amber-700 bg-amber-50 px-2 py-1 rounded">
                        ⚠️ <code>noindex</code> - keeps this page out of Google
                      </p>
                    )}
                  </div>
                </>
              ) : (
                <p className="text-xs text-slate-600">
                  We found no tag that asks AI systems to stay away.
                </p>
              )}
              <SectionLabel>How to improve</SectionLabel>
              <ul className="list-disc list-inside space-y-1">
                <Tip>
                  Remove noindex if you want this page in search, and noai if you do not want to ask
                  AI systems to stay away
                </Tip>
                <Tip>Use robots meta tags strategically - block only what you need to protect</Tip>
              </ul>
              <LearnMore metricKey="crawl-ai-meta-directives" />
            </CollapsibleMetric>

            {/* 9. HTML Payload Size */}
            <CollapsibleMetric
              status={htmlSizeStatus}
              name="Page Size"
              rawValue={
                report.htmlSizeAnalysis
                  ? `${(report.htmlSizeAnalysis.bytes / 1024).toFixed(0)} KB`
                  : undefined
              }
            >
              <SectionLabel>What we found</SectionLabel>
              <p className="text-xs text-slate-600">
                {report.htmlSizeAnalysis
                  ? `${(report.htmlSizeAnalysis.bytes / 1024).toFixed(0)} KB (${report.htmlSizeAnalysis.domElements.toLocaleString()} DOM elements) - ${report.htmlSizeAnalysis.status === 'Pass' ? 'Under 150 KB, so it gets full points.' : report.htmlSizeAnalysis.status === 'Warn' ? 'Larger than our limit of 150 KB. A smaller page is faster, and an AI agent pays for every word it reads.' : 'Very large. Googlebot reads the first 2 MB for Search. OpenAI, Anthropic and Perplexity do not publish a limit.'}`
                  : 'HTML size data not available.'}
              </p>
              {report.htmlSizeAnalysis && (
                <>
                  <SectionLabel>Details</SectionLabel>
                  <div className="space-y-0.5">
                    <Detail
                      label="HTML size"
                      value={`${(report.htmlSizeAnalysis.bytes / 1024).toFixed(0)} KB`}
                    />
                    <Detail
                      label="DOM elements"
                      value={report.htmlSizeAnalysis.domElements.toLocaleString()}
                    />
                  </div>
                </>
              )}
              <SectionLabel>How to improve</SectionLabel>
              <ul className="list-disc list-inside space-y-1">
                <Tip>
                  Move inline scripts, styles and images out of the HTML, and remove comments
                </Tip>
                <Tip>
                  Keep your text in the HTML: many AI bots miss text that JavaScript loads later
                </Tip>
                <Tip>Reduce DOM complexity by simplifying nested layouts</Tip>
              </ul>
              <LearnMore metricKey="crawl-html-payload-size" />
            </CollapsibleMetric>

            {/* 10. Paywall Detection */}
            <CollapsibleMetric
              status={paywallStatus}
              name="Paywall Block"
              rawValue={report.paywallDetection?.detected ? 'Detected' : 'None'}
            >
              <SectionLabel>What we found</SectionLabel>
              <p className="text-xs text-slate-600">
                {report.paywallDetection?.detected
                  ? 'We found signs of a paywall. A bot without a login gets only the free part.'
                  : 'We found no sign of a paywall.'}
              </p>
              {report.paywallDetection?.signals && report.paywallDetection.signals.length > 0 && (
                <>
                  <SectionLabel>Details</SectionLabel>
                  <p className="text-xs text-slate-500">
                    <strong>Signals:</strong> {report.paywallDetection.signals.join(', ')}
                  </p>
                </>
              )}
              <SectionLabel>How to improve</SectionLabel>
              <ul className="list-disc list-inside space-y-1">
                <Tip>Put a clear summary in the free part</Tip>
                <Tip>Use structured data to indicate paywalled content (isAccessibleForFree)</Tip>
                <Tip>Google recommends a free lead-in or some free articles per month</Tip>
              </ul>
              <LearnMore metricKey="crawl-paywall-detection" />
            </CollapsibleMetric>

            {/* 11. Internal Links */}
            <CollapsibleMetric
              status={linkStatus}
              name="Internal Links"
              rawValue={linkScore >= 2 ? 'Good discoverability' : 'Bad discoverability'}
            >
              <SectionLabel>What we found</SectionLabel>
              <p className="text-xs text-slate-600">
                {linkScore >= 2
                  ? 'Good internal linking. People and bots follow these links to find more pages.'
                  : 'Few or no internal links. People and bots follow links to find more pages.'}
              </p>
              <SectionLabel>How to improve</SectionLabel>
              <ul className="list-disc list-inside space-y-1">
                <Tip>Link to related pages within your content naturally</Tip>
                <Tip>Use descriptive anchor text instead of "click here"</Tip>
                <Tip>Ensure important pages are reachable within 2-3 clicks from the homepage</Tip>
              </ul>
              <LearnMore metricKey="crawl-internal-links" />
            </CollapsibleMetric>
          </SortedMetrics>
        </div>
      </CardContent>
    </Card>
  );
}
