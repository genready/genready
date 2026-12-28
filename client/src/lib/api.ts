import { ApiError, apiRequest } from './queryClient';
import type { AnalysisReport } from '@shared/schemas/reports';

export interface AnalyzeResponse {
  jobId: string;
}

export async function analyzeUrl(url: string): Promise<AnalyzeResponse> {
  const response = await apiRequest('/api/analyze', 'POST', { url });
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
   * True for the account of the report and its team. Missing on the answer of
   * an older server: then it is not known.
   */
  isOwner?: boolean;
  screenshotUrl?: string | null;
}

/** Lightweight report status (status, progress, finalScores). Polled while a scan runs. */
export async function fetchReportStatus(jobId: string): Promise<ReportStatus> {
  const res = await fetch(`/api/report/${jobId}/status`, { credentials: 'include' });
  if (!res.ok) throw new ApiError(res.status, {}, 'Failed to fetch status');
  return res.json();
}
