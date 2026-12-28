// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { buttonByName, cleanup, click, render } from '../components/search-console/test-utils';

const auth = vi.hoisted(() => ({ isAuthenticated: false }));
vi.mock('@/hooks/use-auth', () => ({ useAuth: () => auth }));
vi.mock('@/lib/analytics', () => ({ trackEvent: () => {} }));
vi.mock('@/lib/api', () => ({ analyzeUrl: async () => ({ jobId: 'j1' }) }));

import { useScanLauncher } from './use-scan-launcher';

function Start() {
  const { handleAnalyze } = useScanLauncher('test');
  return <button onClick={() => void handleAnalyze('https://example.com/')}>Scan</button>;
}

afterEach(cleanup);

it.each([
  ['a signed-in person', true, '/dashboard/report/j1'],
  ['a visitor', false, '/report/j1'],
])('opens the new report for %s', async (_who, signedIn, address) => {
  auth.isAuthenticated = signedIn;
  await render(<Start />);
  await click(buttonByName('Scan'));
  expect(window.location.pathname).toBe(address);
});
