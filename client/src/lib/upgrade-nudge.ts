export interface UpgradeNudgeInput {
  upgradeNudgeEnabled: boolean;
  isAuthenticated: boolean;
  plan: string | undefined;
}

export function shouldShowUpgradeNudge({
  upgradeNudgeEnabled,
  isAuthenticated,
  plan,
}: UpgradeNudgeInput): boolean {
  return upgradeNudgeEnabled && isAuthenticated && plan === 'free';
}
