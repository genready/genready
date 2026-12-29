// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Router } from 'wouter';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/components/header', () => ({ Header: () => null }));
vi.mock('@/components/footer', () => ({ Footer: () => null }));
vi.mock('@/components/signup-prompt-dialog', () => ({ SignupPromptDialog: () => null }));
vi.mock('@/components/upgrade-prompt-dialog', () => ({ UpgradePromptDialog: () => null }));
vi.mock('@/lib/analytics', () => ({ trackEvent: vi.fn() }));
vi.mock('@/hooks/use-scan-launcher', () => ({
  useScanLauncher: () => ({ upgradePromptData: {} }),
}));

import { ProductPage } from './product-page';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => vi.restoreAllMocks());

async function openAt(address: string) {
  window.history.replaceState({}, '', address);
  const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ top: 900 } as DOMRect);
  const box = document.body.appendChild(document.createElement('div'));
  const page = createRoot(box);
  await act(async () =>
    page.render(
      <Router>
        <ProductPage path="/ai-visibility" name="AI visibility" questions={[]}>
          {() => <section id="places">Places</section>}
        </ProductPage>
      </Router>,
    ),
  );
  await act(async () => page.unmount());
  box.remove();
  return scrollTo;
}

describe('a product page', () => {
  it('goes to the section that a link inside the app names', async () => {
    expect(await openAt('/ai-visibility#places')).toHaveBeenCalledWith({ top: 820 });
  });

  it('stays at the top without a section', async () => {
    expect(await openAt('/ai-visibility')).not.toHaveBeenCalled();
  });
});
