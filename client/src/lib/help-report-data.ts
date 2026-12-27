/**
 * Builds report-context data for the help sidebar panel.
 * Maps metric keys to their current values + human-readable summary.
 */
import type { HelpReportData } from '@/components/ui/help-panel';
import { describeDiversity } from '@shared/contentRepetition';
import { aiAgentsChecked, robotsAccessUnverified } from '@shared/siteChecks';
import { firewallCheckView } from '@shared/firewallCheck';
import {
  EXTRACTABLE_CONTENT_MIN_PERCENT,
  measuredExtractableContent,
} from '@shared/extractableContent';

export function buildHelpReportData(report: any): HelpReportData {
  if (!report) return {};

  const det = report.deterministicData as any;
  const crawl = det?.crawlability_analysis;
  const data: HelpReportData = {};

  // Helper
  const r = (n: number | undefined | null, fallback = 0) => Math.round(n ?? fallback);

  // ── Content metrics ──────────────────────────────────────────────

  const entityRatio = det?.density_signals?.entityRatio ?? 0;
  data['Facts & Details'] = {
    value: `${r(entityRatio)}% entity density`,
    summary:
      entityRatio >= 10
        ? 'Many specific names, numbers and dates.'
        : entityRatio >= 5
          ? 'Average density - adding more specific entities would help.'
          : 'Low density - add more names, numbers, and facts.',
  };

  const fluff = det?.density_signals?.fluffPercentage ?? 0;
  data['Filler Words'] = {
    value: `${r(fluff)}% filler content`,
    summary:
      fluff <= 6
        ? 'Clean, focused writing.'
        : fluff <= 15
          ? 'Some filler words - cut the ones that add nothing.'
          : 'Many filler words - they make the text longer and add nothing.',
  };

  const citations = det?.factuality_signals?.body_external_links ?? 0;
  data['Links to Sources'] = {
    value: `${citations} outbound citation${citations !== 1 ? 's' : ''}`,
    summary:
      citations > 2
        ? 'Good citation practice.'
        : citations >= 1
          ? 'Few citations - add more source links.'
          : 'No outbound citations found.',
  };

  const cohesion = (report.aiPromptResults as any)?.vector_consensus?.score ?? 0;
  const median = (report.aiPromptResults as any)?.vector_consensus?.median;
  data['Topic Focus'] = {
    value:
      median != null
        ? `${Math.round(median * 100)}% median relevance`
        : cohesion
          ? `${r(cohesion)}/10 cohesion`
          : 'Not available',
    summary:
      cohesion >= 8
        ? 'Excellent alignment between title and content.'
        : cohesion >= 4
          ? 'Moderate - some sections may drift from the main topic.'
          : cohesion > 0
            ? 'Low cohesion - the text may not match the title.'
            : 'Could not calculate - embedding service unavailable.',
  };

  const headingViolations = det?.structural_signals?.heading_hierarchy_violations ?? 0;
  const h1Count = det?.structural_analysis?.heading_structure?.h1_count ?? 0;
  data['Heading Structure'] = {
    value: `${headingViolations} violation${headingViolations !== 1 ? 's' : ''}, ${h1Count} H1 tag${h1Count !== 1 ? 's' : ''}`,
    summary:
      headingViolations === 0 && h1Count === 1
        ? 'Clean heading order.'
        : 'Issues detected - check heading structure.',
  };

  const tld = det?.structural_signals?.table_list_density ?? 0;
  data['Tables and Lists'] = {
    value: `${r(tld)}% structured content`,
    summary:
      tld >= 10
        ? 'Good use of tables and lists.'
        : tld >= 5
          ? 'Some lists or tables.'
          : 'Very little structured content.',
  };

  const hasSchema =
    (det?.enhanced_schema_analysis?.schemas?.length ?? 0) > 0 ||
    det?.schema_analysis?.structured_data_present;
  data['Schema Markup'] = {
    value: hasSchema ? 'Schema present' : 'No schema found',
    summary: hasSchema ? 'Google can use it for rich results.' : 'No structured data on this page.',
  };

  const publishedDate =
    report.contentPublishedDate || det?.enhanced_schema_analysis?.datePublished || '';
  const lastUpdated =
    report.contentLastUpdatedDate || det?.enhanced_schema_analysis?.dateModified || '';
  const mostRecent = lastUpdated || publishedDate;
  data['Freshness'] = {
    value: mostRecent || 'No date found',
    summary: mostRecent
      ? `Last known date: ${mostRecent}`
      : 'We found no date, so we cannot tell the age.',
  };

  const usUnique = det?.uniqueness_signals;
  const dupData = det?.duplicate_signals || det?.sentence_redundancy;
  const dupPct = dupData?.duplicatePct ?? dupData?.redundantPct ?? null;
  const diversity = describeDiversity(usUnique);
  const variedPct = diversity?.pct ?? null;
  data['Content Repetition'] = {
    value:
      diversity != null
        ? `${r(diversity.pct)}% ${diversity.label}${dupPct ? `, ${r(dupPct)}% repeated sentences` : ''}`
        : 'Not available',
    summary:
      variedPct == null
        ? 'Repetition data not available.'
        : usUnique?.insufficientText
          ? 'Too little text on the page to assess repetition.'
          : variedPct >= 70
            ? 'Varied wording throughout the page.'
            : variedPct >= 55
              ? 'Some recycled wording - vary phrasing and merge repeated points.'
              : 'Heavily recycled wording - the page reads as templated.',
  };

  const aiText = det?.ai_text_signals;
  if (aiText && aiText.score >= 0) {
    data['AI Text'] = {
      value:
        aiText.verdict === 'pass'
          ? 'Natural'
          : aiText.verdict === 'warn'
            ? 'Mixed signals'
            : 'AI-style text',
      summary:
        aiText.verdict === 'pass'
          ? 'The text reads naturally.'
          : aiText.verdict === 'warn'
            ? `Some patterns common in AI-generated writing (${aiText.triggeredFamilies} signal types). Review the flagged phrases.`
            : `Many patterns common in AI-generated writing (${aiText.triggeredFamilies} signal types). Rewrite the flagged phrases in plain, specific words.`,
    };
  }

  // ── Crawlability metrics ─────────────────────────────────────────

  if (crawl) {
    const gap = det?.jsVisibilityGap;
    const listingPageTypes = new Set([
      'CollectionPage',
      'CategoryPage',
      'SearchResultsPage',
      'HomePage',
      'LandingPage',
    ]);
    const isListingType = gap?.pageType ? listingPageTypes.has(gap.pageType) : false;
    const gapIsSmall = gap?.missingPercent != null && gap.missingPercent < 10;
    data['crawl-ai-content-visibility'] = {
      value:
        gap?.missingPercent != null
          ? `${100 - gap.missingPercent}% visible without JavaScript`
          : 'Fully visible (no JS dependency)',
      summary: !gap
        ? 'Content served directly in HTML.'
        : isListingType && gapIsSmall
          ? 'Listing page served in the initial HTML - a bot does not need JavaScript to read it.'
          : gap.missingPercent >= 30
            ? `A bot without JavaScript does not get ${gap.missingPercent}% of the content.`
            : 'Most content visible.',
    };

    const extractable = measuredExtractableContent(det);
    data['crawl-extractable-content'] =
      extractable?.percent != null
        ? {
            value: `${extractable.percent}% of main text kept`,
            summary:
              extractable.percent < EXTRACTABLE_CONTENT_MIN_PERCENT
                ? `AI text extractors keep ${extractable.extractorWords.toLocaleString('en-US')} of ${extractable.mainTextWords.toLocaleString('en-US')} words of main text and skip the rest.`
                : 'AI text extractors keep enough of the main text.',
          }
        : {
            value: 'Not measured',
            summary: 'We could not measure this page in this scan, or it has too little main text.',
          };

    data['crawl-xml-sitemap'] = {
      value: crawl.sitemapAnalysis?.isAccessibleAndValid
        ? 'Valid sitemap found'
        : 'Sitemap missing or invalid',
      summary: crawl.sitemapAnalysis?.message || '',
    };

    const blocked = crawl.robotsAnalysis?.blockedGenerativeAgents ?? [];
    const unverified = robotsAccessUnverified(crawl.robotsAnalysis);
    data['crawl-bot-access-rules'] = {
      value:
        blocked.length > 0
          ? `${blocked.length} of ${aiAgentsChecked(crawl.robotsAnalysis)} AI agents blocked`
          : unverified
            ? 'Not verified'
            : 'All AI agents allowed',
      summary:
        blocked.length > 0
          ? `Blocked: ${blocked.join(', ')}`
          : unverified
            ? crawl.robotsAnalysis?.message || 'AI crawler access could not be verified.'
            : 'No blocks detected.',
    };

    data['crawl-https-security'] = {
      value: crawl.httpsAnalysis?.status === 'Pass' ? 'HTTPS enabled' : 'HTTPS missing',
      summary: crawl.httpsAnalysis?.message || '',
    };

    data['crawl-waf-bot-blocking'] = {
      value: firewallCheckView(crawl.wafAnalysis, crawl.botRefusal).label,
      summary: crawl.wafAnalysis?.message || '',
    };

    const ttfb = crawl.ttfbMs ?? 0;
    data['crawl-ttfb'] = {
      value: ttfb > 0 ? `${ttfb}ms response time` : 'Not measured',
      summary:
        ttfb < 500
          ? 'Fast response.'
          : ttfb < 1500
            ? 'Acceptable but could be faster.'
            : 'Slow. OpenAI, Anthropic and Perplexity do not publish their time limits, so a fast answer is safer.',
    };

    const dirs = crawl.aiDirectives;
    data['crawl-ai-meta-directives'] = {
      value:
        dirs?.noai || dirs?.noindex || dirs?.noimageai
          ? 'Restrictive directives found'
          : 'No restrictive directives',
      summary: dirs?.noai
        ? 'The noai tag asks AI systems not to use this page. We know of no large AI company that says it follows it.'
        : dirs?.noindex
          ? 'noindex keeps this page out of Google.'
          : dirs?.noimageai
            ? 'The noimageai tag asks AI systems not to use the images of this page. We know of no large AI company that says it follows it.'
            : 'We found no tag that asks AI systems to stay away.',
    };

    const kb = crawl.htmlSizeAnalysis ? Math.round(crawl.htmlSizeAnalysis.bytes / 1024) : 0;
    data['crawl-html-payload-size'] = {
      value: kb > 0 ? `${kb} KB HTML` : 'Unknown',
      summary:
        kb < 150
          ? 'Small page, full points.'
          : kb < 300
            ? 'Moderate size.'
            : 'Large page. Googlebot reads the first 2 MB. OpenAI, Anthropic and Perplexity do not publish a limit.',
    };

    data['crawl-paywall-detection'] = {
      value: crawl.paywallDetection?.detected ? 'Paywall detected' : 'No paywall',
      summary: crawl.paywallDetection?.detected
        ? `Signals: ${(crawl.paywallDetection.signals || []).join(', ')}`
        : 'Full content accessible.',
    };

    data['crawl-internal-links'] = {
      value: `Score: ${crawl.internalLinkScore ?? 0}/2`,
      summary:
        (crawl.internalLinkScore ?? 0) >= 2
          ? 'Good internal linking.'
          : 'Few or no internal links found.',
    };
  }

  // ── Agent Readiness metrics ──────────────────────────────────────
  const ar = det?.agent_readiness_analysis;
  if (ar) {
    const statusLabel = (r: any) =>
      r?.status === 'detected'
        ? 'Detected'
        : r?.status === 'unknown'
          ? "Couldn't check"
          : 'Not found';
    const agentResult = (r: any) => ({ value: statusLabel(r), summary: r?.message ?? '' });

    data['Agent Readiness'] = {
      value: `${ar.detectedCount ?? 0} of 8 standards detected`,
      summary:
        (ar.bonusPoints ?? 0) > 0
          ? `+${ar.bonusPoints} bonus added to your total score.`
          : 'Bonus-only: adding any standard raises your score. Missing them never lowers it.',
    };
    data['MCP Server Card'] = agentResult(ar.mcpServerCard);
    data['A2A Agent Card'] = agentResult(ar.a2aAgentCard);
    data['webMCP'] = agentResult(ar.webmcp);
    data['NLWeb'] = agentResult(ar.nlweb);
    data['Markdown for agents'] = agentResult(ar.markdownNegotiation);
    data['Agent Skills'] = agentResult(ar.agentSkillsIndex);
    data['UCP Commerce'] = agentResult(ar.ucp);
    data['x402 Payments'] = agentResult(ar.x402);
  }

  return data;
}
