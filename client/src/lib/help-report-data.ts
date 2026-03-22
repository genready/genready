/**
 * Builds report-context data for the help sidebar panel.
 * Maps metric keys to their current values + human-readable summary.
 */
import type { HelpReportData } from "@/components/ui/help-panel";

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
    summary: entityRatio >= 10 ? 'Rich in citable facts — good density.' : entityRatio >= 5 ? 'Average density — adding more specific entities would help.' : 'Low density — add more names, numbers, and facts.',
  };

  const fluff = det?.density_signals?.fluffPercentage ?? 0;
  data['Filler Words'] = {
    value: `${r(fluff)}% filler content`,
    summary: fluff <= 35 ? 'Clean, focused writing.' : fluff <= 50 ? 'Moderate bloat — trimming filler would help.' : 'High bloat — too much filler diluting key messages.',
  };

  const citations = det?.factuality_signals?.body_external_links ?? 0;
  data['Links to Sources'] = {
    value: `${citations} outbound citation${citations !== 1 ? 's' : ''}`,
    summary: citations > 2 ? 'Good citation practice.' : citations >= 1 ? 'Few citations — add more source links.' : 'No outbound citations found.',
  };

  const cohesion = (report.aiPromptResults as any)?.vector_consensus?.score ?? 0;
  data['Topic Focus'] = {
    value: `${r(cohesion)}/10 cohesion`,
    summary: cohesion >= 8 ? 'Excellent alignment between title and content.' : cohesion >= 4 ? 'Moderate — some sections may drift from the main topic.' : 'Low cohesion — content may not match what the title promises.',
  };

  const headingViolations = det?.structural_signals?.heading_hierarchy_violations ?? 0;
  const h1Count = det?.structural_analysis?.heading_structure?.h1_count ?? 0;
  data['Heading Structure'] = {
    value: `${headingViolations} violation${headingViolations !== 1 ? 's' : ''}, ${h1Count} H1 tag${h1Count !== 1 ? 's' : ''}`,
    summary: headingViolations === 0 && h1Count === 1 ? 'Clean heading hierarchy.' : 'Issues detected — check heading structure.',
  };

  const tld = det?.structural_signals?.table_list_density ?? 0;
  data['Tables and Lists'] = {
    value: `${r(tld)}% structured content`,
    summary: tld >= 10 ? 'Good use of tables and lists.' : tld >= 5 ? 'Some structured content — adding more would help.' : 'Very little structured content.',
  };

  const hasSchema = (det?.enhanced_schema_analysis?.schemas?.length ?? 0) > 0 || det?.schema_analysis?.structured_data_present;
  data['Schema Markup'] = {
    value: hasSchema ? 'Schema present' : 'No schema found',
    summary: hasSchema ? 'Structured data helps AI understand your content.' : 'No structured data — AI has to guess your content type.',
  };

  const metaDescPresent = det?.technical_trust_signals?.meta_description_present ?? false;
  const ogCount = [
    det?.technical_trust_signals?.og_completeness?.has_og_title,
    det?.technical_trust_signals?.og_completeness?.has_og_description,
    det?.technical_trust_signals?.og_completeness?.has_og_image,
    det?.technical_trust_signals?.og_completeness?.has_og_url,
    det?.technical_trust_signals?.og_completeness?.has_og_type,
  ].filter(Boolean).length;
  data['Meta Tags'] = {
    value: `${ogCount}/5 OG tags, meta desc ${metaDescPresent ? 'present' : 'missing'}`,
    summary: ogCount >= 4 && metaDescPresent ? 'Good metadata coverage.' : 'Incomplete metadata — some important tags are missing.',
  };

  const publishedDate = report.contentPublishedDate || det?.enhanced_schema_analysis?.datePublished || '';
  const lastUpdated = report.contentLastUpdatedDate || det?.enhanced_schema_analysis?.dateModified || '';
  const mostRecent = lastUpdated || publishedDate;
  data['Freshness'] = {
    value: mostRecent || 'No date found',
    summary: mostRecent ? `Last known date: ${mostRecent}` : 'AI cannot assess how fresh your content is.',
  };

  const temporalRefs = det?.freshness_signals?.temporal_references ?? 0;
  data['Recent References'] = {
    value: `${temporalRefs} temporal reference${temporalRefs !== 1 ? 's' : ''}`,
    summary: temporalRefs >= 3 ? 'Good temporal context.' : temporalRefs >= 1 ? 'Few time references.' : 'No temporal references found.',
  };

  const ttr = (det?.uniqueness_signals?.ttr ?? 0) * 100;
  data['Word Variety'] = {
    value: `${r(ttr)}% vocabulary diversity`,
    summary: ttr >= 40 ? 'Rich vocabulary — original writing.' : ttr >= 25 ? 'Moderate diversity.' : 'Low vocabulary diversity.',
  };

  const sentenceDensity = det?.density_signals?.sentenceDensity;
  if (sentenceDensity) {
    const highPct = r(sentenceDensity.highPct);
    data['Detail Per Sentence'] = {
      value: `${highPct}% high-density sentences`,
      summary: highPct >= 40 ? 'Most sentences are packed with extractable information.' : highPct >= 20 ? 'Mixed density — some sentences carry information while others are thin.' : 'Low information density — most sentences lack specific facts.',
    };
  }

  const frontLoaded = det?.front_loaded_density;
  if (frontLoaded) {
    const flSections = frontLoaded.totalSections ?? 0;
    const flFront = frontLoaded.frontLoadedSections ?? 0;
    data['Key Facts First'] = {
      value: `${flFront}/${flSections} sections front-loaded`,
      summary: flSections > 0 && (flFront / flSections) >= 0.7 ? 'Most sections lead with key information.' : flSections > 0 && (flFront / flSections) >= 0.4 ? 'Some sections bury key facts — move important data up.' : 'Most sections don\'t lead with their main point.',
    };
  }

  const anaphora = det?.anaphora_resolution;
  if (anaphora) {
    const arProblematic = anaphora.problematicParagraphs ?? 0;
    const arTotal = anaphora.totalParagraphs ?? 0;
    data['Clear Subjects'] = {
      value: `${arProblematic} problematic paragraph${arProblematic !== 1 ? 's' : ''}`,
      summary: arProblematic === 0 ? 'All paragraphs name their subject clearly.' : arProblematic <= 2 ? 'A few paragraphs rely on ambiguous pronouns.' : 'Many paragraphs use pronouns without naming the subject.',
    };
  }

  const sentRedundancy = det?.sentence_redundancy;
  if (sentRedundancy) {
    const redundantPct = r(sentRedundancy.redundantPct ?? 0);
    data['Content Repetition'] = {
      value: `${redundantPct}% redundant sentences`,
      summary: redundantPct <= 10 ? 'Minimal repetition — sentences each contribute unique information.' : redundantPct <= 20 ? 'Some repetition — consider merging similar sentences.' : 'High repetition — many consecutive sentences convey the same information.',
    };
  }

  // ── Crawlability metrics ─────────────────────────────────────────

  if (crawl) {
    const gap = det?.jsVisibilityGap;
    data['crawl-ai-content-visibility'] = {
      value: gap?.missingPercent != null ? `${100 - gap.missingPercent}% visible to AI` : 'Fully visible (no JS dependency)',
      summary: !gap ? 'Content served directly in HTML.' : gap.missingPercent >= 30 ? `${gap.missingPercent}% of content is invisible to AI crawlers.` : 'Most content visible.',
    };

    data['crawl-xml-sitemap'] = {
      value: crawl.sitemapAnalysis?.isAccessibleAndValid ? 'Valid sitemap found' : 'Sitemap missing or invalid',
      summary: crawl.sitemapAnalysis?.message || '',
    };

    const blocked = crawl.robotsAnalysis?.blockedGenerativeAgents ?? [];
    data['crawl-bot-access-rules'] = {
      value: blocked.length > 0 ? `${blocked.length} AI agent${blocked.length !== 1 ? 's' : ''} blocked` : 'All AI agents allowed',
      summary: blocked.length > 0 ? `Blocked: ${blocked.join(', ')}` : 'No blocks detected.',
    };

    data['crawl-https-security'] = {
      value: crawl.httpsAnalysis?.status === 'Pass' ? 'HTTPS enabled' : 'HTTPS missing',
      summary: crawl.httpsAnalysis?.message || '',
    };

    data['crawl-waf-bot-blocking'] = {
      value: crawl.wafAnalysis?.status === 'Pass' ? 'No WAF blocking' : 'WAF blocking detected',
      summary: crawl.wafAnalysis?.message || '',
    };

    const ttfb = crawl.ttfbMs ?? 0;
    data['crawl-ttfb'] = {
      value: ttfb > 0 ? `${ttfb}ms response time` : 'Not measured',
      summary: ttfb < 500 ? 'Fast response.' : ttfb < 1500 ? 'Acceptable but could be faster.' : 'Very slow — AI crawlers may timeout.',
    };

    const dirs = crawl.aiDirectives;
    data['crawl-ai-meta-directives'] = {
      value: dirs?.noai || dirs?.noindex ? 'Restrictive directives found' : 'No restrictive directives',
      summary: dirs?.noai ? 'noai directive blocks AI usage.' : dirs?.noindex ? 'noindex blocks search indexing.' : 'AI systems are free to use your content.',
    };

    const kb = crawl.htmlSizeAnalysis ? Math.round(crawl.htmlSizeAnalysis.bytes / 1024) : 0;
    data['crawl-html-payload-size'] = {
      value: kb > 0 ? `${kb} KB HTML` : 'Unknown',
      summary: kb < 100 ? 'Lightweight and efficient.' : kb < 200 ? 'Moderate size.' : 'Large payload — may be truncated by AI crawlers.',
    };

    data['crawl-paywall-detection'] = {
      value: crawl.paywallDetection?.detected ? 'Paywall detected' : 'No paywall',
      summary: crawl.paywallDetection?.detected ? `Signals: ${(crawl.paywallDetection.signals || []).join(', ')}` : 'Full content accessible.',
    };

    data['crawl-internal-links'] = {
      value: `Score: ${crawl.internalLinkScore ?? 0}/2`,
      summary: (crawl.internalLinkScore ?? 0) >= 2 ? 'Good internal linking.' : 'Few or no internal links found.',
    };
  }

  return data;
}
