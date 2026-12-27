import { computeLlmsTxtCoverage } from './llmsTxtCoverage';
import { computeAiAccessMap } from './aiAccessMap';
import { computeSchemaConsistency } from './schemaConsistency';
import { computeAgentStandards } from './agentStandards';
import type { SiteChecks } from '@shared/siteChecks';

export interface SiteCheckPageInput {
  url: string;
  pageType: string;
  schemaTypesFound: string[];
  agentReadiness?: Record<string, unknown>;
  /** Firewall turned an AI bot away on this page (crawlability WAF check). */
  wafBlocked?: boolean;
}

export interface ComputeSiteChecksInput {
  hostname: string;
  robotsTxt: string | null;
  /** The file could not be read. That is not the same as a site without one. */
  robotsUnread?: boolean;
  discovered: Array<{ url: string; pageType: string }>;
  pages: SiteCheckPageInput[];
  /** Pages without a scan result. Only robots.txt has an answer for them. */
  unscannedUrls?: string[];
  fetchText?: (url: string) => Promise<string | null>;
}

async function guarded<T>(fn: () => Promise<T> | T): Promise<T | { status: 'error' }> {
  try {
    return await fn();
  } catch (err) {
    console.warn('[site-checks] check failed', err);
    return { status: 'error' as const };
  }
}

/** Site checks must never fail a run: each check is individually wrapped. */
export async function computeSiteChecks(input: ComputeSiteChecksInput): Promise<SiteChecks> {
  const [llmsTxt, aiAccess, schemaConsistency, agentStandards] = await Promise.all([
    guarded(() =>
      computeLlmsTxtCoverage({
        hostname: input.hostname,
        discovered: input.discovered,
        fetchText: input.fetchText,
      }),
    ),
    guarded(() =>
      computeAiAccessMap({
        robotsTxt: input.robotsTxt,
        robotsUnread: input.robotsUnread,
        pages: [...input.pages, ...(input.unscannedUrls ?? []).map((url) => ({ url }))],
      }),
    ),
    guarded(() => computeSchemaConsistency(input.pages)),
    guarded(() => computeAgentStandards(input.pages, input.robotsTxt)),
  ]);

  return {
    version: 1,
    computedAt: new Date().toISOString(),
    llmsTxt,
    aiAccess,
    schemaConsistency,
    agentStandards,
  };
}
