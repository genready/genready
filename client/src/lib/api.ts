import { apiRequest } from './queryClient';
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
