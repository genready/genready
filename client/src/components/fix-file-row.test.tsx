// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { FixFileRow } from '@shared/fixFiles';
import { buttonByName, cleanup, click, render } from './search-console/test-utils';

const { trackEvent, writeText } = vi.hoisted(() => ({ trackEvent: vi.fn(), writeText: vi.fn() }));
vi.mock('@/lib/analytics', () => ({ trackEvent }));
vi.mock('@/lib/api-fix-files', () => ({ downloadFixFile: vi.fn() }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));

import { FixFileRowView } from './fix-file-row';

const row: FixFileRow = {
  kind: 'robots_txt',
  filename: 'robots.txt',
  contentType: 'text/plain',
  changed: true,
  unreadable: false,
  needsHumanInput: false,
  summary: [],
  notes: null,
  content: 'User-agent: GPTBot',
};

beforeEach(() => {
  trackEvent.mockReset();
  writeText.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
});
afterEach(cleanup);

it('counts a file that a person copies or downloads', async () => {
  await render(<FixFileRowView row={row} viewer="pro" />);
  await click(buttonByName('Copy robots.txt'));
  await click(buttonByName('Download robots.txt'));
  expect(trackEvent.mock.calls).toEqual([
    ['fix_taken', { kind: 'file_copied' }],
    ['fix_taken', { kind: 'file_downloaded' }],
  ]);
});

it('counts no copy that failed', async () => {
  writeText.mockRejectedValue(new Error('denied'));
  await render(<FixFileRowView row={row} viewer="pro" />);
  await click(buttonByName('Copy robots.txt'));
  expect(trackEvent).not.toHaveBeenCalled();
});
