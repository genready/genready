import { useQuery } from '@tanstack/react-query';

interface PublicSettings {
  upgradeNudgeEnabled: boolean;
}

export function useUpgradeNudgeEnabled(): boolean {
  const { data } = useQuery<PublicSettings>({
    queryKey: ['/api/public-settings'],
    staleTime: 60_000,
  });
  return data?.upgradeNudgeEnabled ?? false;
}
