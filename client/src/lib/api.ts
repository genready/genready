import { automatedMark } from './automated';
import { ApiError, apiRequest } from './queryClient';
import { getSessionId } from './session';
import type { AnalysisReport } from '@shared/schemas/reports';

export interface AnalyzeResponse {
  jobId: string;
}

export async function analyzeUrl(url: string): Promise<AnalyzeResponse> {
  const response = await apiRequest('/api/analyze', 'POST', { url, ...automatedMark() });
  return response.json();
}

export async function getAnalysisReport(jobId: string): Promise<AnalysisReport> {
  const response = await apiRequest(`/api/report/${jobId}`, 'GET');
  return response.json();
}

export interface ReportStatus extends Pick<
  AnalysisReport,
  'id' | 'status' | 'url' | 'errorMessage' | 'finalScores' | 'currentStage'
> {
  /**
   * True for the account of the report and its team, and for a scan that this
   * browser made before the person signed in. Missing on the answer of
   * an older server: then it is not known.
   */
  isOwner?: boolean;
  screenshotUrl?: string | null;
}

/** Lightweight report status (status, progress, finalScores). Polled while a scan runs. */
export async function fetchReportStatus(jobId: string): Promise<ReportStatus> {
  const res = await fetch(`/api/report/${jobId}/status`, {
    credentials: 'include',
    // The server reads `isOwner` of a scan without an account from it.
    headers: { 'X-Session-Id': getSessionId() },
  });
  if (!res.ok) throw new ApiError(res.status, {}, 'Failed to fetch status');
  return res.json();
}
