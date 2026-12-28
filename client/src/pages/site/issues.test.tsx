// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { buttonByName, cleanup, click, pageText } from '@/components/search-console/test-utils';
import { DOMAIN } from '@/components/ai-visibility/test-fixtures';
import { issue, openSite, RUN, SITE } from './test-utils';

vi.mock('@/hooks/use-auth', () => ({
  useAuth: () => ({
    user: { plan: 'pro', role: 'user' },
    isAdmin: false,
    account: null,
    isLoading: false,
  }),
}));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('@/lib/analytics', () => ({ trackEvent: vi.fn() }));
vi.mock('@/hooks/use-hidden-site-parts', () => ({ useHiddenSiteParts: () => new Set() }));
vi.mock('@/components/domain-fix-files-card', () => ({ DomainFixFilesCard: () => null }));
vi.mock('@/components/domain-issues-trend', () => ({ DomainIssuesTrend: () => null }));

const page = { reportId: 'r1', url: 'https://example.com/a', severity: 'high', problem: 'Long' };
const ISSUES = `/api/site-analyses/${RUN}/issues`;
const open = (routes = {}) =>
  openSite({
    at: '/issues',
    routes: {
      [ISSUES]: { body: { issues: [{ ...issue('Titles'), examplePages: [page] }] } },
      '/api/help/keys': { body: { keys: ['Titles'] } },
      '/api/help/Titles': {
        body: { title: 'Titles', slug: 't', content: '<p>Why</p>', excerpt: null },
      },
      ...routes,
    },
  });

afterEach(cleanup);

it('lists the issues, and opens the help with the result of this site', async () => {
  await open();
  expect(pageText()).toContain('Issues found - 1');
  await click(buttonByName(/Titles/));
  await click(buttonByName(/learn more/i));
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain('Your Result');
});

it('a re-scan opens its progress, and the site shows the new run after it', async () => {
  const { requests, address } = await open({
    [`/api/domains/${DOMAIN}/targeted-analyses`]: { body: { siteAnalysisId: 'new' } },
  });
  await click(buttonByName(/Titles/));
  const site = () => requests().filter((path) => path === `/api/domains/${DOMAIN}`).length;
  expect(site()).toBe(1);
  await click(buttonByName(/^Re-scan/));
  expect(address()).toBe(`${SITE}/analyze?sa=new`);
  expect(site()).toBe(2);
});

it('a re-scan opens its progress before the site has answered again', async () => {
  const { address, fetch } = await open({
    [`/api/domains/${DOMAIN}/targeted-analyses`]: { body: { siteAnalysisId: 'new' } },
  });
  await click(buttonByName(/Titles/));
  const answer = fetch.getMockImplementation()!;
  fetch.mockImplementation((input, init) =>
    String(input).endsWith(`/api/domains/${DOMAIN}`) ? new Promise(() => {}) : answer(input, init),
  );
  await click(buttonByName(/^Re-scan/));
  expect(address()).toBe(`${SITE}/analyze?sa=new`);
});
