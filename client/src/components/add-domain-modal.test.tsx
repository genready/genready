// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ApiError } from '../lib/queryClient';

const toast = vi.fn();
const startSiteAnalysis = vi.fn();
const creating = vi.hoisted(() => ({ isPending: false }));

vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast }) }));
vi.mock('@/hooks/use-auth', () => ({ useAuth: () => ({ user: { plan: 'pro' } }) }));
vi.mock('../hooks/use-domains', () => ({
  useCreateDomain: () => ({
    mutate: (_vars: unknown, opts: { onSuccess: (res: unknown) => Promise<void> }) =>
      opts.onSuccess({ domain: { id: 'd1' } }),
    isPending: creating.isPending,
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
  creating.isPending = false;
  document.body.innerHTML = '';
  vi.clearAllMocks();
});

async function addSite(onAdded: (domainId: string, runId: string | null) => void) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root!.render(<AddDomainModal open onClose={() => {}} onAdded={onAdded} />));

  const input = document.querySelector('input')!;
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    setValue.call(input, 'example.com');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const submit = [...document.querySelectorAll('button')].find(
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

describe('AddDomainModal with the keyboard', () => {
  const dialog = () => document.querySelector('[role="dialog"]');
  const button = (name: string) =>
    [...document.querySelectorAll('button')].find((b) => b.textContent === name)!;
  const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 10))));

  function Page() {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button onClick={() => setOpen(true)}>Open</button>
        <AddDomainModal open={open} onClose={() => setOpen(false)} onAdded={() => {}} />
      </>
    );
  }
  async function openDialog() {
    const container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root!.render(<Page />));
    button('Open').focus();
    act(() => button('Open').click());
    await settle();
  }
  // On the document: Escape works also when the focus is not in the dialog.
  async function pressEscape() {
    act(() => {
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
    });
    await settle();
  }

  it('starts in the address field, and has a name and a description', async () => {
    await openDialog();
    expect(document.activeElement).toBe(document.querySelector('input'));
    const textOf = (attribute: string) =>
      document.getElementById(dialog()?.getAttribute(attribute) ?? '')?.textContent;
    expect(textOf('aria-labelledby')).toBe('Analyze a full site');
    expect(textOf('aria-describedby')).toContain('choose which ones to analyze');
  });

  it('closes with Escape and gives the focus back', async () => {
    await openDialog();
    await pressEscape();
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(button('Open'));
  });

  it('gives the focus back after Cancel', async () => {
    await openDialog();
    act(() => button('Cancel').click());
    await settle();
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(button('Open'));
  });

  it('stays open while the site is added', async () => {
    creating.isPending = true;
    await openDialog();
    await pressEscape();
    expect(dialog()).not.toBeNull();
  });

  it('stays open after a click beside it, so the address is not lost', async () => {
    await openDialog();
    act(() => {
      document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
      document.body.click();
    });
    await settle();
    expect(dialog()).not.toBeNull();
  });
});
