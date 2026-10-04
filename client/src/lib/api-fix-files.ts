import { apiRequest } from './queryClient';
import type { FixFilesResponse } from '@shared/fixFiles';

export type FixFilesViewer = 'anonymous' | 'free' | 'pro';

export function viewerFor(data: FixFilesResponse, isAuthenticated: boolean): FixFilesViewer {
  if (!data.locked) return 'pro';
  return isAuthenticated ? 'free' : 'anonymous';
}

export async function getReportFixFiles(jobId: string): Promise<FixFilesResponse> {
  const res = await apiRequest(`/api/report/${jobId}/fix-files`, 'GET');
  return res.json();
}

export async function getDomainFixFiles(domainId: string): Promise<FixFilesResponse> {
  const res = await apiRequest(`/api/domains/${domainId}/fix-files`, 'GET');
  return res.json();
}

/** Save a generated file through a temporary object URL. Browser only. */
export function downloadFixFile(file: {
  filename: string;
  contentType: string;
  content: string;
}): void {
  const blob = new Blob([file.content], { type: file.contentType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.filename;
  link.click();
  URL.revokeObjectURL(url);
}
