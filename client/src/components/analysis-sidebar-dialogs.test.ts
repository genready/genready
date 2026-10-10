import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';

// A closed dialog renders nothing, so a render test cannot see it. The desktop
// sidebar once rendered only the add-site modal: a Free user's "Analyze your
// first site" set state for a prompt that was never mounted, and nothing
// happened. Both sidebar layouts must mount both dialogs.
describe('analysis sidebar dialogs', () => {
  const source = readFileSync(resolve(__dirname, 'analysis-sidebar.tsx'), 'utf8');
  const desktopStart = source.indexOf('<TooltipProvider');
  const mobile = source.slice(0, desktopStart);
  const desktop = source.slice(desktopStart);

  it.each([
    ['mobile', mobile],
    ['desktop', desktop],
  ])('the %s sidebar mounts the upgrade prompt and the add-site modal', (_name, part) => {
    expect(part).toMatch(/<DomainUpgradePrompt\s+open=\{upgradePromptOpen\}/);
    expect(part).toMatch(/<DomainUpgradePrompt[\s\S]*?plan=\{usage\?\.plan\}/);
    expect(part).toMatch(/<AddDomainModal[\s\S]*?onAdded=\{handleDomainAdded\}/);
  });
});
