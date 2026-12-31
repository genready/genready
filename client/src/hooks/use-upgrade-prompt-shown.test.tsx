// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useState } from 'react';
import type { UpgradeFeature } from '@shared/analyticsEvents';
import { buttonByName, cleanup, click, render } from '../components/search-console/test-utils';

const { trackEvent, copy } = vi.hoisted(() => ({ trackEvent: vi.fn(), copy: { selfHost: false } }));
vi.mock('@/lib/analytics', () => ({ trackEvent }));
vi.mock('@/lib/self-host', () => ({ selfHost: () => copy.selfHost }));

import { useUpgradePromptShown } from './use-upgrade-prompt-shown';

/** The button changes `shown`, and so it also renders the prompt again. */
function Prompt({ feature, opens = false }: { feature: UpgradeFeature; opens?: boolean }) {
  const [open, setOpen] = useState(!opens);
  const [, renderAgain] = useState(0);
  useUpgradePromptShown(feature, open);
  return (
    <>
      <button onClick={() => setOpen(true)}>Open</button>
      <button onClick={() => renderAgain((n) => n + 1)}>Again</button>
    </>
  );
}

beforeEach(() => {
  trackEvent.mockClear();
  copy.selfHost = false;
});
afterEach(cleanup);

it('counts a prompt once, also after another render', async () => {
  await render(<Prompt feature="ai_bots" />);
  await click(buttonByName('Again'));
  expect(trackEvent.mock.calls).toEqual([['upgrade_prompt_shown', { feature: 'ai_bots' }]]);
});

it('counts a dialog when it opens', async () => {
  await render(<Prompt feature="scan_limit" opens />);
  expect(trackEvent).not.toHaveBeenCalled();
  await click(buttonByName('Open'));
  expect(trackEvent).toHaveBeenCalledTimes(1);
});

it('counts nothing in a self-hosted copy, which shows no prompt', async () => {
  copy.selfHost = true;
  await render(<Prompt feature="pdf" />);
  expect(trackEvent).not.toHaveBeenCalled();
});
