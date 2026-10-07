// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CollapsibleMetric } from './collapsible-metric';
import { HelpPanelProvider, useHelpPanel } from './help-panel';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  // No CMS in tests: the panel falls back to the built-in metric help.
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('{}', { status: 404 })),
  );
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe('CollapsibleMetric keyboard access', () => {
  function render() {
    act(() =>
      root.render(
        <CollapsibleMetric status="fail" name="Site Map" rawValue="Not found">
          <button type="button">Learn more</button>
        </CollapsibleMetric>,
      ),
    );
    const toggle = host.querySelector('button[aria-controls]') as HTMLButtonElement;
    const region = document.getElementById(toggle.getAttribute('aria-controls')!) as HTMLElement;
    return { toggle, region };
  }

  // A collapsed row was only clipped to zero height, so its hidden
  // "Learn more" button still took a Tab stop.
  it('takes a collapsed row out of the Tab order', () => {
    const { toggle, region } = render();
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(region.inert).toBe(true);
    expect(region.contains(host.querySelector('button:not([aria-controls])'))).toBe(true);
  });

  it('puts it back when the row opens', () => {
    const { toggle, region } = render();
    act(() => toggle.click());
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(region.inert).toBe(false);
  });
});

describe('HelpPanel keyboard access', () => {
  function Opener() {
    const { openHelp } = useHelpPanel();
    return (
      <button type="button" onClick={() => openHelp('Facts & Details')}>
        Learn more
      </button>
    );
  }

  function render() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    act(() =>
      root.render(
        <QueryClientProvider client={client}>
          <HelpPanelProvider>
            <Opener />
          </HelpPanelProvider>
        </QueryClientProvider>,
      ),
    );
    return host.querySelector('button') as HTMLButtonElement;
  }

  const panel = () => document.querySelector('[role="dialog"]');

  it('keeps the closed panel out of the page, so its controls take no Tab stops', () => {
    render();
    expect(panel()).toBeNull();
    expect(document.querySelector('[aria-label="Close help panel"]')).toBeNull();
  });

  it('moves focus into the panel when it opens', async () => {
    const opener = render();
    opener.focus();
    await act(async () => opener.click());
    expect(panel()).not.toBeNull();
    expect(panel()!.contains(document.activeElement)).toBe(true);
  });

  it('closes on Escape and returns focus to the button that opened it', async () => {
    const opener = render();
    opener.focus();
    await act(async () => opener.click());
    await act(async () => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      );
    });
    // Radix restores focus on the next tick after the panel unmounts.
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(opener);
  });
});
