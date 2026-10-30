import { apiRequest, ApiError } from './queryClient';

export interface AdminDomainSummary {
  id: string;
  hostname: string;
  verificationStatus: string;
  ownerEmail: string;
  /** Set when the site was removed from the account (the row is archived). */
  archivedAt: string | null;
  analysisCount: number;
  latestAnalysisStatus: string | null;
  latestAnalysisCreatedAt: string | null;
}

export interface ResetAnalysesResult {
  message: string;
  analysesDeleted: number;
  pagesDeleted: number;
}

export interface ArchiveDomainResult {
  message: string;
  alreadyRemoved: boolean;
}

export const adminDomainsApi = {
  list: async () => {
    const res = await apiRequest('/api/admin/domains', 'GET');
    return (await res.json()) as { domains: AdminDomainSummary[] };
  },
  resetAnalyses: async (id: string) => {
    const res = await apiRequest(`/api/admin/domains/${id}/reset-analyses`, 'POST');
    return (await res.json()) as ResetAnalysesResult;
  },
  archive: async (id: string) => {
    const res = await apiRequest(`/api/admin/domains/${id}/archive`, 'POST');
    return (await res.json()) as ArchiveDomainResult;
  },
};

/** What the remove dialog tells the admin before the site leaves the account. */
export function formatArchiveConfirmationCopy(domain: AdminDomainSummary): string {
  return (
    `This removes ${domain.hostname} from the account ${domain.ownerEmail}, the same as the ` +
    'Remove button in that account. Its scans and reports stay in the database but no longer ' +
    'show in any account. Another account can then add and verify the site.'
  );
}

/**
 * What the reset-analyses confirmation dialog should tell the admin before
 * they commit - names the domain and states exactly what gets removed,
 * including the frequency-gate side effect
 * (server/services/usageService.ts#canStartSiteAnalysis reads
 * site_analyses.created_at, so wiping the rows also clears the weekly/
 * monthly cap for this domain).
 */
export function formatResetConfirmationCopy(domain: AdminDomainSummary): string {
  const analysesPhrase =
    domain.analysisCount === 1 ? '1 analysis run' : `${domain.analysisCount} analysis runs`;
  return (
    `This permanently deletes ${analysesPhrase} for ${domain.hostname}, along with every page row ` +
    'those runs produced. Single-page reports generated from those pages are not deleted. ' +
    'This also clears the weekly/monthly site-analysis frequency limit for this domain, so a fresh ' +
    'run can start immediately after the reset.'
  );
}

/** Human-readable summary of a completed reset, built from the server's real counts. */
export function formatResetResultCopy(result: ResetAnalysesResult): string {
  if (result.analysesDeleted === 0) {
    return 'No analyses existed for this domain - nothing to reset.';
  }
  const analysesPhrase =
    result.analysesDeleted === 1 ? '1 analysis run' : `${result.analysesDeleted} analysis runs`;
  const pagesPhrase = result.pagesDeleted === 1 ? '1 page row' : `${result.pagesDeleted} page rows`;
  return `Removed ${analysesPhrase} and ${pagesPhrase}. The domain is ready for a fresh analysis.`;
}

export type ResetRefusalReason = 'analysis_in_progress' | 'unknown';

export interface ResetFailure {
  reason: ResetRefusalReason;
  message: string;
  status?: string;
}

/**
 * Classify a failed reset-analyses call. The server's refusal shape
 * (server/routes/adminDomains.ts) is:
 * `{ message, reason: 'analysis_in_progress', status: 'discovering' | 'analyzing' }`
 * on a 409 - everything else falls back to a generic failure with the
 * server's own message when available.
 */
export function classifyResetFailure(error: unknown): ResetFailure {
  const body = error instanceof ApiError ? error.body : undefined;
  const message = (error as Error | null)?.message ?? 'Failed to reset analyses. Please try again.';

  if (body?.reason === 'analysis_in_progress') {
    return {
      reason: 'analysis_in_progress',
      message,
      status: body.status as string | undefined,
    };
  }

  return { reason: 'unknown', message };
}
