import { afterEach, expect, it, vi } from 'vitest';

const { apiRequest } = vi.hoisted(() => ({ apiRequest: vi.fn() }));
vi.mock('./queryClient', () => ({ apiRequest, ApiError: class extends Error {} }));

import { analyzeUrl } from './api';

afterEach(() => vi.unstubAllGlobals());

// The server labels scan_started with it, as the page view of the same browser.
it.each([
  [{ webdriver: true }, { url: 'https://example.com/', automated: true }],
  [{ webdriver: false }, { url: 'https://example.com/' }],
])('says that software controls the browser: %j', async (navigator, body) => {
  vi.stubGlobal('navigator', navigator);
  apiRequest.mockResolvedValue({ json: async () => ({ jobId: 'j1' }) });
  await analyzeUrl('https://example.com/');
  expect(apiRequest).toHaveBeenLastCalledWith('/api/analyze', 'POST', body);
});
