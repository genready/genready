import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { scheduledScansApi } from '../lib/api-scheduled-scans';

export function useScheduledScans() {
  return useQuery({
    queryKey: ['scheduled-scans'],
    queryFn: () => scheduledScansApi.list(),
  });
}

export function useCreateScheduledScan() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: scheduledScansApi.create,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['scheduled-scans'] }),
  });
}

export function useUpdateScheduledScan() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...data }: { id: string; cadence?: 'daily' | 'weekly' | 'monthly'; enabled?: boolean; emailNotify?: boolean }) =>
      scheduledScansApi.update(id, data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['scheduled-scans'] }),
  });
}

export function useDeleteScheduledScan() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: scheduledScansApi.delete,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['scheduled-scans'] }),
  });
}

export function useScheduledScanHistory(id: string | undefined) {
  return useQuery({
    queryKey: ['scheduled-scan-history', id],
    queryFn: () => scheduledScansApi.history(id!),
    enabled: !!id,
  });
}
