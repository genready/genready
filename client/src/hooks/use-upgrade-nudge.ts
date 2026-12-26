import { usePublicSettings } from './use-public-settings';

export function useUpgradeNudgeEnabled(): boolean {
  return usePublicSettings().data?.upgradeNudgeEnabled ?? false;
}
