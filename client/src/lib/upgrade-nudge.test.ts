import { describe, it, expect } from 'vitest';
import { shouldShowUpgradeNudge } from './upgrade-nudge';

describe('shouldShowUpgradeNudge', () => {
  const base = { upgradeNudgeEnabled: true, isAuthenticated: true, plan: 'free' };

  it('shows for an authenticated free-plan user when enabled', () => {
    expect(shouldShowUpgradeNudge(base)).toBe(true);
  });

  it('hides when the flag is disabled', () => {
    expect(shouldShowUpgradeNudge({ ...base, upgradeNudgeEnabled: false })).toBe(false);
  });

  it('hides for paid plans', () => {
    expect(shouldShowUpgradeNudge({ ...base, plan: 'pro' })).toBe(false);
  });

  it('hides for anonymous plan', () => {
    expect(shouldShowUpgradeNudge({ ...base, plan: 'anonymous' })).toBe(false);
  });

  it('hides when not authenticated', () => {
    expect(shouldShowUpgradeNudge({ ...base, isAuthenticated: false })).toBe(false);
  });

  it('hides when plan is undefined', () => {
    expect(shouldShowUpgradeNudge({ ...base, plan: undefined })).toBe(false);
  });
});
