// @vitest-environment jsdom
import { act, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  apiRequest: vi.fn(),
  create: vi.fn(),
}));

vi.mock('@/lib/queryClient', async (orig) => ({
  ...(await orig<typeof import('@/lib/queryClient')>()),
  apiRequest: mocks.apiRequest,
}));
vi.mock('@polar-sh/checkout/embed', () => ({ PolarEmbedCheckout: { create: mocks.create } }));

import { useEmbeddedCheckout } from './use-embedded-checkout';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Open = ReturnType<typeof useEmbeddedCheckout>['openCheckout'];
const held: { open?: Open } = {};
function Probe() {
  const { openCheckout } = useEmbeddedCheckout();
  useEffect(() => {
    held.open = openCheckout;
  }, [openCheckout]);
  return null;
}

afterEach(() => vi.clearAllMocks());

describe('useEmbeddedCheckout', () => {
  it('sends the plan and the interval to the checkout route', async () => {
    mocks.apiRequest.mockResolvedValue({
      json: async () => ({ checkoutUrl: 'https://polar.test/c' }),
    });
    mocks.create.mockResolvedValue({ addEventListener: vi.fn(), close: vi.fn() });
    const root = createRoot(document.createElement('div'));
    act(() => root.render(<Probe />));
    await act(async () => held.open!('agency25', 'year'));
    expect(mocks.apiRequest).toHaveBeenCalledWith('/api/polar/checkout', 'POST', {
      planName: 'agency25',
      interval: 'year',
    });
    act(() => root.unmount());
  });

  it('says that software controls the browser', async () => {
    vi.stubGlobal('navigator', { webdriver: true });
    mocks.apiRequest.mockResolvedValue({
      json: async () => ({ checkoutUrl: 'https://polar.test/c' }),
    });
    mocks.create.mockResolvedValue({ addEventListener: vi.fn(), close: vi.fn() });
    const root = createRoot(document.createElement('div'));
    act(() => root.render(<Probe />));
    await act(async () => held.open!('pro1'));
    expect(mocks.apiRequest.mock.calls[0][2]).toMatchObject({ automated: true });
    act(() => root.unmount());
    vi.unstubAllGlobals();
  });

  it('sends month when no interval is given', async () => {
    mocks.apiRequest.mockResolvedValue({
      json: async () => ({ checkoutUrl: 'https://polar.test/c' }),
    });
    mocks.create.mockResolvedValue({ addEventListener: vi.fn(), close: vi.fn() });
    const root = createRoot(document.createElement('div'));
    act(() => root.render(<Probe />));
    await act(async () => held.open!('pro3'));
    expect(mocks.apiRequest.mock.calls[0][2]).toEqual({ planName: 'pro3', interval: 'month' });
    act(() => root.unmount());
  });
});
