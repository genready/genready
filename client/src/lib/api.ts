import { apiRequest } from "./queryClient";
import type { AnalysisReport } from "@shared/schema";

export interface AnalyzeResponse {
  jobId: string;
}

export async function analyzeUrl(url: string): Promise<AnalyzeResponse> {
  const response = await apiRequest("POST", "/api/analyze", { url });
  return response.json();
}

export async function getAnalysisReport(jobId: string): Promise<AnalysisReport> {
  const response = await apiRequest("GET", `/api/report/${jobId}`);
  return response.json();
}
