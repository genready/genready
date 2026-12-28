/** Opens a page report with answers of the server. For tests only. */
import { act } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Route, Switch } from 'wouter';
import { vi } from 'vitest';
import {
  render,
  requestedPaths,
  settle,
  stubFetch,
  type Reply,
  type Routes,
} from '@/components/search-console/test-utils';
import { getQueryFn } from '@/lib/queryClient';
import { DashboardContext } from '@/contexts/dashboard-context';
import ReportPage from '@/pages/report';

export const REPORT = 'acae9782-1111-4222-8333-444455556666';
export const PAGE_URL = 'https://example.com/guide';

export const NOBODY: Reply = { status: 401, body: { message: 'Not signed in' } };
export const DOWN: Reply = { status: 500, body: { message: 'Down' } };
export const person = (plan: string): Reply => ({
  body: {
    id: 'u1',
    name: 'Ada',
    email: 'ada@example.com',
    role: 'user',
    plan,
    account: { role: 'owner', plan },
  },
});

const usage = (plan: string) => ({
  plan,
  used: 28,
  limit: 30,
  remaining: 2,
  scansToday: 28,
  dailyCap: 30,
  isUnlimited: plan !== 'anonymous',
});

const pass = { status: 'Pass', message: '', recommendation: null };
/** The sitemap is missing and the firewall refuses a bot: at least two fixes. */
const crawlability = {
  httpsAnalysis: pass,
  robotsAnalysis: { ...pass, isAccessible: true, blockedGenerativeAgents: [], robotsUrl: '' },
  sitemapAnalysis: { ...pass, status: 'Fail', sitemapUrl: null, isAccessibleAndValid: false },
  llmTxtAnalysis: { ...pass, isPresent: true, blocksLLMs: false },
  wafAnalysis: { status: 'Fail', message: '', blockedUserAgents: ['GPTBot'], responseCode: 403 },
  ttfbMs: 120,
  aiDirectives: { noai: false, noimageai: false, noindex: false, raw: [] },
  htmlSizeAnalysis: { bytes: 40960, domElements: 600, status: 'Pass' },
  paywallDetection: { detected: false, signals: [], status: 'Pass' },
  internalLinkScore: 2,
  gate: { triggered: false, level: null, cap: 100, reason: null },
  overallScore: 66,
  summary: '',
};
const off = { status: 'not_detected', message: 'off' };
const agents = {
  mcpServerCard: off,
  a2aAgentCard: off,
  webmcp: off,
  nlweb: off,
  markdownNegotiation: off,
  agentSkillsIndex: off,
  ucp: off,
  x402: off,
  detectedCount: 1,
  bonusPoints: 2,
  summary: '',
};

export const jsGap = (missingPercent: number) => ({
  staticWordCount: 100 - missingPercent,
  renderedWordCount: 100,
  missingPercent,
  severity: missingPercent >= 30 ? 'critical' : 'medium',
  renderedWithBrowser: true,
});

interface ReportOptions {
  id?: string;
  url?: string;
  status?: string;
  isOwner?: boolean;
  locked?: string[];
  ownerPaid?: boolean;
  errorMessage?: string;
  /** Fields of deterministicData. */
  data?: Record<string, unknown>;
}

export function reportRoutes(options: ReportOptions = {}): Routes {
  const { id = REPORT, url = PAGE_URL, status = 'complete', isOwner = false } = options;
  const { errorMessage = null, locked = [], ownerPaid = true, data } = options;
  const report = {
    id,
    url,
    status,
    errorMessage,
    screenshotUrl: '/shot.png',
    createdAt: '2026-12-24T10:00:00.000Z',
    finalScores: { overall: 72, content_score: 70, crawlability_score: 66 },
    deterministicData: {
      crawlability_analysis: crawlability,
      agent_readiness_analysis: agents,
      ...data,
    },
    aiPromptResults: { page_description: { result: 'A guide about bikes.' } },
    readabilityMarkdown: '# The guide of the bot',
    meta: { locked, ownerPaid },
  };
  return {
    [`/api/report/${id}/status`]: { body: { ...report, isOwner } },
    [`/api/report/${id}`]: { body: report },
  };
}

const widthListeners = new Set<() => void>();

/** A phone that turns, or a window that changes its size. */
export async function changeWidth(width: number): Promise<void> {
  await act(async () => {
    vi.stubGlobal('innerWidth', width);
    widthListeners.forEach((listener) => listener());
  });
  await wait();
}

/** What a browser has and jsdom does not. */
export function stubBrowser(width = 1440): void {
  widthListeners.clear();
  vi.stubGlobal('innerWidth', width);
  vi.stubGlobal('scrollTo', vi.fn());
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: (_type: string, listener: () => void) => widthListeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => widthListeners.delete(listener),
  }));
  vi.stubGlobal(
    'EventSource',
    class {
      addEventListener() {}
      close() {}
    },
  );
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  Element.prototype.scrollIntoView = vi.fn();
}

interface OpenOptions {
  /** After the address of the report: "?tab=fixes". */
  at?: string;
  /** The answer about the account. */
  user?: Reply;
  inApp?: boolean;
  width?: number;
  report?: ReportOptions;
  routes?: Routes;
}

export async function openReport({
  at = '',
  user = NOBODY,
  inApp = false,
  width,
  report,
  routes = {},
}: OpenOptions = {}) {
  stubBrowser(width);
  const plan = (user.body as { plan?: string }).plan ?? 'anonymous';
  const table: Routes = {
    '/api/csrf-token': { body: { csrfToken: 'token' } },
    '/api/auth/user': user,
    '/api/usage': { body: usage(plan) },
    '/api/scheduled-scans': { body: { scheduledScans: [] } },
    ...reportRoutes({ isOwner: inApp, ...report }),
    ...routes,
  };
  const fetch = stubFetch(table);
  window.history.pushState({}, '', `${inApp ? '/dashboard' : ''}/report/${REPORT}${at}`);
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: Infinity, queryFn: getQueryFn({ on401: 'throw' }) },
    },
  });
  await render(
    <QueryClientProvider client={client}>
      <DashboardContext.Provider value={{ insideDashboard: inApp }}>
        <Switch>
          <Route path="/report/:jobId" component={ReportPage} />
          <Route path="/dashboard/report/:jobId" component={ReportPage} />
          <Route>
            <p>ANOTHER PAGE</p>
          </Route>
        </Switch>
      </DashboardContext.Provider>
    </QueryClientProvider>,
  );
  await wait();
  return {
    client,
    requests: () => requestedPaths(fetch),
    /** Other answers from now on. */
    setRoutes: (next: Routes) => Object.assign(table, next),
  };
}

/** The parts under the open tab come after the first paint. */
export async function wait(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 60));
  });
  await settle();
}

export const address = () =>
  window.location.pathname + window.location.search + window.location.hash;
export const h1 = () => [...document.querySelectorAll('h1')].map((h) => h.textContent);
const radios = () =>
  [...document.querySelectorAll<HTMLInputElement>('[role="radiogroup"] input')].filter(
    (input) => input.closest('[role="radiogroup"]')?.getAttribute('aria-label') === 'Report',
  );
export const tabNames = () => radios().map((input) => input.parentElement?.textContent);
export const openTab = () => radios().find((input) => input.checked)?.parentElement?.textContent;
export const tabByName = (name: string) =>
  radios().find((input) => input.parentElement?.textContent === name);
/** A tab on a computer, or a section on a phone. */
export const part = (name: string) =>
  [...document.querySelectorAll<HTMLElement>('[data-tabs-panel], details')].find(
    (el) => el.querySelector('h2')?.textContent === name,
  );
export const byTestId = (id: string, root: ParentNode | undefined = document) =>
  root?.querySelector<HTMLElement>(`[data-testid="${id}"]`) ?? undefined;
/** Buttons that look like the main button. */
export const mainButtons = (root: ParentNode | undefined) =>
  [...(root?.querySelectorAll('.bg-primary[data-button]') ?? [])].map((b) => b.textContent);
