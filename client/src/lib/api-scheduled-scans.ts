import { apiRequest } from './queryClient';

export interface ScheduledScan {
  id: string;
  userId: string;
  url: string;
  cadence: 'daily' | 'weekly' | 'monthly';
  enabled: boolean;
  emailNotify: boolean;
  nextRunAt: string;
  lastRunAt: string | null;
  lastReportId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ScheduledScanHistoryReport {
  id: string;
  status: string;
  finalScores: { overall?: number; content?: number; crawlability?: number } | null;
  createdAt: string;
}

export const scheduledScansApi = {
  async list(): Promise<{ scheduledScans: ScheduledScan[] }> {
    const res = await apiRequest('/api/scheduled-scans', 'GET');
    return res.json();
  },

  async create(data: {
    url: string;
    cadence: 'daily' | 'weekly' | 'monthly';
    emailNotify?: boolean;
  }): Promise<{ scheduledScan: ScheduledScan }> {
    const res = await apiRequest('/api/scheduled-scans', 'POST', data);
    return res.json();
  },

  async update(
    id: string,
    data: { cadence?: 'daily' | 'weekly' | 'monthly'; enabled?: boolean; emailNotify?: boolean },
  ): Promise<{ scheduledScan: ScheduledScan }> {
    const res = await apiRequest(`/api/scheduled-scans/${id}`, 'PATCH', data);
    return res.json();
  },

  async delete(id: string): Promise<void> {
    await apiRequest(`/api/scheduled-scans/${id}`, 'DELETE');
  },

  async history(id: string): Promise<{ reports: ScheduledScanHistoryReport[] }> {
    const res = await apiRequest(`/api/scheduled-scans/${id}/history`, 'GET');
    return res.json();
  },
};
