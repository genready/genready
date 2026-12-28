// @vitest-environment jsdom
/** The scans of a reader on the public report. In the app the sidebar leads to them. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buttonByName, cleanup, click, pageText } from '@/components/search-console/test-utils';
import { openReport, byTestId, person, REPORT } from './test-utils';

vi.mock('@/lib/analytics', () => ({ trackEvent: vi.fn() }));

const LIST = {
  '/api/my-reports': {
    body: {
      reports: [
        { id: 'a', url: 'https://example.com/a', status: 'complete', finalScores: { overall: 91 } },
        { id: REPORT, url: 'https://example.com/guide', status: 'complete' },
      ],
      total: 2,
    },
  },
};
const rows = () =>
  [...document.querySelectorAll('[data-testid="report-row"] a')].map((a) => [
    a.getAttribute('href'),
    a.getAttribute('aria-current'),
  ]);

afterEach(cleanup);

describe.each([
  ['on a computer', 1440],
  ['on a phone', 390],
])('Recent scans %s', (_name, width) => {
  it('lists the scans of a visitor at the public address', async () => {
    const { requests } = await openReport({ width, routes: LIST });
    expect(requests().filter((path) => path.startsWith('/api/my-reports'))).toEqual([]);
    await click(buttonByName('Recent scans'));
    expect(rows()).toEqual([
      ['/report/a', null],
      [`/report/${REPORT}`, 'page'],
    ]);
    expect(pageText()).toContain('Sign up to save');
    expect(requests()).not.toContain('/api/domains');
  });

  it('leads a signed-in person into the app', async () => {
    await openReport({ width, routes: LIST, user: person('free') });
    await click(buttonByName('Recent scans'));
    expect(rows().map(([href]) => href)).toEqual([
      '/dashboard/report/a',
      `/dashboard/report/${REPORT}`,
    ]);
    expect(pageText()).not.toContain('Sign up to save');
  });

  it('closes when another report opens', async () => {
    await openReport({ width, routes: LIST });
    await click(buttonByName('Recent scans'));
    await click(document.querySelector('[data-testid="report-row"] a')!);
    expect(window.location.pathname).toBe('/report/a');
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.body.style.pointerEvents).not.toBe('none');
  });
});

describe('the scan counter of the public report', () => {
  it('opens the sign-up prompt', async () => {
    await openReport();
    await click(byTestId('scans-left-indicator-anon'));
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  });
});

describe('a report in the app', () => {
  it('has no menu of its own', async () => {
    await openReport({ user: person('pro1'), inApp: true });
    expect(buttonByName('Recent scans')).toBeUndefined();
  });
});
