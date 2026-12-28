// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buttonByName,
  cleanup,
  click,
  pageText,
  render,
  requestedPaths,
  stubFetch,
  type Reply,
  type Routes,
} from './search-console/test-utils';
import { AnalysisSidebar } from './analysis-sidebar';

vi.mock('@/hooks/use-usage', () => ({ useUsage: () => ({ data: { plan: 'free' } }) }));

const NOBODY: Reply = { status: 401, body: {} };
const ADA: Reply = {
  body: {
    id: 'u1',
    name: 'Ada',
    email: 'ada@example.com',
    plan: 'free',
    account: { role: 'owner', plan: 'agency10' },
  },
};
const DATA: Routes = {
  '/api/my-reports': {
    body: {
      reports: [
        { id: 'a', url: 'https://example.com/a', status: 'complete', finalScores: { overall: 91 } },
        { id: 'b', url: 'https://example.com/b', status: 'processing' },
      ],
      total: 2,
    },
  },
  '/api/domains': { body: { domains: [{ id: '7', hostname: 'example.com', pausedAt: null }] } },
};

async function open(user: Reply, phone = false) {
  window.history.pushState({}, '', '/report/b');
  const mock = stubFetch({ ...DATA, '/api/auth/user': user });
  await render(
    <AnalysisSidebar isCollapsed={false} onToggle={() => {}} isMobile={phone} isOpen={phone} />,
  );
  return mock;
}
const reports = () =>
  [...document.querySelectorAll('[data-testid="report-row"] a')].map((a) => [
    a.getAttribute('href'),
    a.getAttribute('aria-current'),
  ]);

afterEach(cleanup);

// The menu of the public report, for a visitor and for a person who only has the link.
describe.each([
  ['on a computer', false],
  ['on a phone', true],
])('the menu of the public report %s', (_name, phone) => {
  it('lists the reports of a visitor at the public address', async () => {
    const mock = await open(NOBODY, phone);
    expect(reports()).toEqual([
      ['/report/a', null],
      ['/report/b', 'page'],
    ]);
    expect(pageText()).toContain('Sign up to save');
    expect(requestedPaths(mock)).not.toContain('/api/domains');
  });

  it('leads a signed-in person into the app', async () => {
    await open(ADA, phone);
    expect(reports().map(([href]) => href)).toEqual(['/dashboard/report/a', '/dashboard/report/b']);
    expect(document.querySelector('a[href="/dashboard/domains/7"]')).not.toBeNull();
    expect(document.querySelector('a[href="/dashboard/scans"]')?.textContent).toContain(
      'Scan a page',
    );
    // The clients are in the sidebar of the app.
    expect(document.querySelector('a[href="/clients"]')).toBeNull();
  });

  it('says why a free account cannot add a second site', async () => {
    await open(ADA, phone);
    await click(buttonByName('Add a site'));
    await vi.waitFor(() =>
      expect(document.querySelector('[role="dialog"]')?.textContent).toContain('site limit'),
    );
  });
});
