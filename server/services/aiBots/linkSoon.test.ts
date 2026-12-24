import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => ({
  state: 'enabled',
  loadedJob: vi.fn(),
  afterVerified: vi.fn(),
  logged: [] as unknown[],
}));
vi.mock('../../utils/logger', () => {
  const write = (...args: unknown[]) => void h.logged.push(args);
  return { createLogger: () => ({ info: write, warn: write, error: write, debug: write }) };
});
vi.mock('./cloudflareClient', () => ({ cloudflareState: () => h.state }));
vi.mock('../../jobs/cloudflareSync', () => {
  h.loadedJob();
  return { cloudflareAfterDomainVerified: h.afterVerified };
});

import { linkCloudflareSoon } from './linkSoon';

beforeEach(() => {
  h.state = 'enabled';
  h.afterVerified.mockReset();
  h.logged.length = 0;
});

describe('linkCloudflareSoon', () => {
  it.each(['disabled', 'not_configured'])('does not load the job when it is %s', async (state) => {
    h.state = state;
    linkCloudflareSoon('u1');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(h.loadedJob).not.toHaveBeenCalled();
  });

  it('starts the link step in the background', async () => {
    expect(linkCloudflareSoon('u1')).toBeUndefined();
    expect(h.afterVerified).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(h.afterVerified.mock.calls).toEqual([['u1']]));
  });

  it('never fails the caller, and logs a label without the error text', async () => {
    h.afterVerified.mockImplementation(() => {
      throw new TypeError('text with refresh-secret');
    });
    expect(linkCloudflareSoon('u1')).toBeUndefined();
    await vi.waitFor(() => expect(h.logged).toHaveLength(1));
    expect(JSON.stringify(h.logged)).toContain('TypeError');
    expect(JSON.stringify(h.logged)).not.toContain('secret');
  });
});
