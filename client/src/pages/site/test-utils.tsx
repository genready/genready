/** Opens a part of a site in the app, with the answers of the site already loaded. For tests only. */
import { act } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Route, Switch } from 'wouter';
import {
  render,
  requestedPaths,
  settle,
  stubFetch,
  type Routes,
} from '@/components/search-console/test-utils';
import { csrf, DOMAIN } from '@/components/ai-visibility/test-fixtures';
import { DashboardContext } from '@/contexts/dashboard-context';
import SitePage from './site-page';

export const HOST = 'example.com';
export const RUN = '66666666-6666-4666-8666-666666666666';
/** The last complete run before a failed one. */
export const OLD = '77777777-7777-4777-8777-777777777777';
export const SITE = `/dashboard/domains/${DOMAIN}`;

export type RunStatus =
  'discovering' | 'awaiting_curation' | 'analyzing' | 'paused' | 'complete' | 'failed' | null;

export const run = (status: RunStatus, over: Record<string, unknown> = {}) =>
  status && {
    id: RUN,
    status,
    totalPages: 24,
    completedPages: status === 'complete' ? 24 : 5,
    failedPages: 0,
    completedAt: status === 'complete' ? '2026-12-15T10:00:00Z' : null,
    aggregateScores: {},
    siteChecks: null,
    errorMessage: status === 'failed' ? 'The crawl stopped.' : null,
    ...over,
  };

export const lastComplete = run('complete', { id: OLD, completedAt: '2026-12-08T12:00:00Z' });

interface SiteOptions {
  /** Fields of the site itself. */
  domain?: Record<string, unknown>;
  /** Fields of the answer beside the site: isOwner, lastCompleteSiteAnalysis, ... */
  answer?: Record<string, unknown>;
  /** Fields of the run. */
  scan?: Record<string, unknown>;
}

export const siteAnswer = (status: RunStatus, { domain, answer, scan }: SiteOptions = {}) => ({
  domain: {
    id: DOMAIN,
    hostname: HOST,
    verificationStatus: 'verified',
    clientName: null,
    pausedAt: null,
    ...domain,
  },
  isOwner: true,
  latestSiteAnalysis: run(status, scan),
  ...answer,
});

export const pageRow = (path: string, overall: number | null) => ({
  id: path,
  url: `https://${HOST}${path}`,
  pageType: 'other',
  weight: '1',
  status: overall === null ? 'failed' : 'complete',
  sectionId: null,
  analysisReportId: null,
  report:
    overall === null ? null : { id: `r${path}`, status: 'complete', finalScores: { overall } },
});

export const issue = (metric: string, category = 'content') => ({
  metric,
  category,
  maxSeverity: 'high',
  affectedPageCount: 1,
  scannedPageCount: 1,
  confidence: 'exact',
  bySection: [],
  examplePages: [],
  commonFix: '',
  commonProblem: '',
});

interface OpenOptions extends SiteOptions {
  /** After the address of the site: "/issues", "?cf=connected". */
  at?: string;
  status?: RunStatus;
  routes?: Routes;
  /** Before the first render. */
  seed?: (client: QueryClient) => void;
}

const address = () => window.location.pathname + window.location.search;

export async function openSite({
  at = '',
  status = 'complete',
  routes = {},
  seed,
  ...site
}: OpenOptions = {}) {
  const table: Routes = {
    ...csrf,
    [`/api/domains/${DOMAIN}`]: { body: siteAnswer(status, site) },
    [`/api/site-analyses/${RUN}`]: { body: { siteAnalysis: run(status, site.scan), pages: [] } },
    [`/api/site-analyses/${RUN}/issues`]: { body: { issues: [] } },
    ...routes,
  };
  const fetch = stubFetch(table);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  seed?.(client);
  window.history.pushState({}, '', `${SITE}${at}`);
  await render(
    <QueryClientProvider client={client}>
      <DashboardContext.Provider value={{ insideDashboard: true }}>
        <Switch>
          <Route path="/dashboard/domains/:id/:part" component={SitePage} />
          <Route path="/dashboard/domains/:id" component={SitePage} />
          <Route>
            <p>ANOTHER PAGE</p>
          </Route>
        </Switch>
      </DashboardContext.Provider>
    </QueryClientProvider>,
  );
  await settle();
  return {
    client,
    fetch,
    address,
    requests: () => requestedPaths(fetch),
    /** Other answers from now on. */
    setRoutes: (next: Routes) => Object.assign(table, next),
    go: async (next: string) => {
      await act(async () => window.history.pushState({}, '', `${SITE}${next}`));
      await settle();
    },
    /** The server says that the open run has another status now. */
    setStatus: async (next: RunStatus) => {
      await act(async () => {
        client.setQueryData(['domain', DOMAIN], siteAnswer(next, site));
        client.setQueryData(['site-analysis', RUN], {
          siteAnalysis: run(next, site.scan),
          pages: [],
        });
      });
      await settle();
    },
  };
}

export const h1 = () => [...document.querySelectorAll('h1')].map((el) => el.textContent);
export const linkByName = (name: string) =>
  [...document.querySelectorAll('a')].find((a) => a.textContent?.trim() === name);
export const parts = () =>
  [...document.querySelectorAll('[data-part]')].map((el) => el.getAttribute('data-part'));
