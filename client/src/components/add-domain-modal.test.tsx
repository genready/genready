// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ApiError } from '../lib/queryClient';

const toast = vi.fn();
const startSiteAnalysis = vi.fn();

vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast }) }));
vi.mock('@/hooks/use-auth', () => ({ useAuth: () => ({ user: { plan: 'pro' } }) }));
vi.mock('../hooks/use-domains', () => ({
  useCreateDomain: () => ({
    mutate: (_vars: unknown, opts: { onSuccess: (res: unknown) => Promise<void> }) =>
      opts.onSuccess({ domain: { id: 'd1' } }),
    isPending: false,
    error: null,
  }),
}));
vi.mock('../lib/api-domains', () => ({ domainsApi: { startSiteAnalysis } }));

const { AddDomainModal } = await import('./add-domain-modal');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  vi.clearAllMocks();
});

async function addSite(onAdded: (domainId: string, runId: string | null) => void) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root!.render(<AddDomainModal open onClose={() => {}} onAdded={onAdded} />));

  const input = container.querySelector('input')!;
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    setValue.call(input, 'example.com');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const submit = [...container.querySelectorAll('button')].find(
    (b) => b.textContent === 'Analyze site',
  )!;
  await act(async () => submit.click());
}

describe('AddDomainModal', () => {
  it('opens the new site with its run when the analysis starts', async () => {
    startSiteAnalysis.mockResolvedValue({ siteAnalysisId: 'sa1' });
    const onAdded = vi.fn();
    await addSite(onAdded);
    expect(onAdded).toHaveBeenCalledWith('d1', 'sa1');
    expect(toast).not.toHaveBeenCalled();
  });

  // The caller closes the dialog in onAdded, so an error shown inside the
  // dialog was never seen: the user landed on the site page with no reason.
  it('tells the user why the analysis did not start', async () => {
    startSiteAnalysis.mockRejectedValue(
      new ApiError(429, { error: 'weekly_cap_reached' }, 'weekly_cap_reached'),
    );
    const onAdded = vi.fn();
    await addSite(onAdded);
    expect(onAdded).toHaveBeenCalledWith('d1', null);
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({
        description: expect.stringContaining('one analysis per site each week'),
      }),
    );
  });
});
