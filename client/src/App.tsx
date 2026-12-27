import { Switch, Route, useLocation } from 'wouter';
import { QueryClientProvider, HydrationBoundary, type QueryClient } from '@tanstack/react-query';
import { queryClient as browserQueryClient } from './lib/queryClient';
import { Toaster } from '@/components/ui/toaster';
import { SkipLink } from '@/components/skip-link';
import { PageViews } from '@/components/page-views';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ErrorBoundary } from '@/components/error-boundary';
import NotFound from '@/pages/not-found';
import { splitRoute, preloadMatchingRoute, type SplitRouteEntry } from '@/lib/split-route';
import { ReportRoute } from '@/lib/report-route';
import { lazy, Suspense, type ComponentType } from 'react';
import { LazyMotion, domAnimation } from 'framer-motion';
import { useAuth } from '@/hooks/use-auth';
import { AccountGate } from '@/ee/components/account-gate';
import { isHiddenPage } from '@shared/selfHostPages';

// Every page lives in its own chunk, so a visitor downloads the shell plus
// the one page they asked for.
//
// Server-rendered pages (the table in server/ssr/routes.ts) use splitRoute
// and are listed in SPLIT_ROUTES below: entry-server.tsx and entry-client.tsx
// load the current route's chunk before rendering, so the server HTML and the
// hydrating client match. A plain React.lazy() page on a server-rendered
// route would instead send crawlers an empty Suspense placeholder, because
// renderToString cannot wait for an import. client/src/app-lazy-routes.test.ts
// enforces both halves.
//
// Pages that are never server-rendered use React.lazy. That includes the
// print documents: the PDF renderer loads /print/... in a headless browser
// and waits for data-print-ready, so they never go through renderToString.
const HomePage = splitRoute(() => import('@/pages/home'));
const Pricing = splitRoute(() => import('@/pages/pricing'));
const ForAgencies = splitRoute(() => import('@/pages/for-agencies'));
const WordPressPlugin = splitRoute(() => import('@/pages/wordpress'));
const JsRendering = splitRoute(() => import('@/pages/js-rendering'));
const AiBotVisits = splitRoute(() => import('@/pages/ai-bot-visits'));
const ApiDocs = splitRoute(() => import('@/pages/api-docs'));
const McpDocs = splitRoute(() => import('@/pages/mcp-docs'));
const Support = splitRoute(() => import('@/pages/support'));
const Privacy = splitRoute(() => import('@/pages/privacy'));
const Terms = splitRoute(() => import('@/pages/terms'));
const Refund = splitRoute(() => import('@/pages/refund'));
const Bot = splitRoute(() => import('@/pages/bot'));
const HowTheScoreWorks = splitRoute(() => import('@/pages/how-the-score-works'));
const BlogList = splitRoute(() => import('@/pages/blog-list'));
const HelpList = splitRoute(() => import('@/pages/help-list'));
const ArticlePage = splitRoute(() => import('@/pages/article'));

/** Which chunk each server-rendered URL needs before it can render. */
export const SPLIT_ROUTES: readonly SplitRouteEntry[] = [
  { path: '/', route: HomePage },
  { path: '/pricing', route: Pricing },
  { path: '/for-agencies', route: ForAgencies },
  { path: '/wordpress', route: WordPressPlugin },
  { path: '/js-rendering', route: JsRendering },
  { path: '/ai-bot-visits', route: AiBotVisits },
  { path: '/docs/api', route: ApiDocs },
  { path: '/docs/mcp', route: McpDocs },
  { path: '/support', route: Support },
  { path: '/privacy', route: Privacy },
  { path: '/terms', route: Terms },
  { path: '/refund', route: Refund },
  { path: '/bot', route: Bot },
  { path: '/how-the-score-works', route: HowTheScoreWorks },
  { path: '/blog', route: BlogList },
  { path: '/help', route: HelpList },
  { path: '/blog/:slug', route: ArticlePage },
  { path: '/help/:slug', route: ArticlePage },
];

/** Load the current route's page chunk. Awaited before render and before hydration. */
export function preloadRoute(url: string): Promise<void> {
  return preloadMatchingRoute(SPLIT_ROUTES, url);
}

/**
 * Start the code for a client-only report route at startup, in parallel with
 * its data (lib/report-prefetch.ts), instead of after the app has rendered.
 * Not awaited: these routes are never hydrated, so rendering need not wait.
 */
export function warmClientRoute(url: string): void {
  const pathname = url.split('?')[0].split('#')[0];
  if (/^\/report\/[^/]+\/?$/i.test(pathname)) {
    ReportRoute.preload().catch(() => {});
  } else if (/^\/dashboard\/report\/[^/]+\/?$/i.test(pathname)) {
    import('@/layouts/dashboard-layout').catch(() => {});
    ReportRoute.preload().catch(() => {});
  }
}

const Settings = lazy(() => import('@/pages/settings'));
const Auth = lazy(() => import('@/pages/auth'));
const ForgotPassword = lazy(() => import('@/pages/forgot-password'));
const ResetPassword = lazy(() => import('@/pages/reset-password'));
const Profile = lazy(() => import('@/pages/profile'));
const DomainsPage = lazy(() => import('@/pages/domains'));
const DomainDashboardPage = lazy(() => import('@/pages/domain-dashboard'));
const SiteAnalysisProgressPage = lazy(() => import('@/pages/site-analysis-progress'));
const SingleReportDocument = lazy(() => import('@/print/SingleReportDocument'));
const SiteReportDocument = lazy(() => import('@/print/SiteReportDocument'));
const ClientReportDocument = lazy(() => import('@/ee/print/ClientReportDocument'));
const Admin = lazy(() => import('@/pages/admin'));
const ApiKeys = lazy(() => import('@/pages/api-keys'));
const ConnectedApps = lazy(() => import('@/pages/connected-apps'));
const ScheduledScans = lazy(() => import('@/pages/scheduled-scans'));
const DashboardLayout = lazy(() => import('@/layouts/dashboard-layout'));
const Team = lazy(() => import('@/ee/pages/team'));
const Invite = lazy(() => import('@/ee/pages/invite'));
const Clients = lazy(() => import('@/ee/pages/clients'));
const ClientHome = lazy(() => import('@/ee/pages/client-home'));
const ClientSite = lazy(() => import('@/ee/pages/client-site'));

/** A lazy page as a route component, with the same empty fallback the app uses elsewhere. */
function suspended<P extends object>(Page: ComponentType<P>) {
  return function SuspendedPage(props: P) {
    return (
      <Suspense fallback={<div />}>
        <Page {...props} />
      </Suspense>
    );
  };
}

const SettingsRoute = suspended(Settings);
const AuthRoute = suspended(Auth);
const ForgotPasswordRoute = suspended(ForgotPassword);
const ResetPasswordRoute = suspended(ResetPassword);
const ProfileRoute = suspended(Profile);
const TeamRoute = suspended(Team);
const InviteRoute = suspended(Invite);
const ClientsRoute = suspended(Clients);
const ClientHomeRoute = suspended(ClientHome);
const ClientSiteRoute = suspended(ClientSite);
const DomainsRoute = suspended(DomainsPage);
const DomainDashboardRoute = suspended(DomainDashboardPage);
const SiteAnalysisProgressRoute = suspended(SiteAnalysisProgressPage);
const SingleReportDocumentRoute = suspended(SingleReportDocument);
const SiteReportDocumentRoute = suspended(SiteReportDocument);
const ClientReportDocumentRoute = suspended(ClientReportDocument);

/**
 * Admin route gate.
 *
 * `lazy()` does not fetch anything by itself - React only calls the import
 * factory when the lazy element is first *rendered*. Checking access here,
 * and returning before `<Admin />` is ever rendered, means the admin chunk is
 * never requested for a logged-out visitor or a normal user. Rendering
 * `<Admin />` and letting its own AuthGuard reject would already have pulled
 * the chunk down.
 *
 * The page keeps its internal AuthGuard: this gate is about what the browser
 * downloads, not about authorization. Authorization is enforced server-side
 * by requireAdmin on the admin API routes.
 */
function AdminRoute() {
  const { isLoading, hasCmsAccess } = useAuth();

  // Hold the route while the session resolves, otherwise a hard refresh on
  // /admin renders NotFound for a moment and never retries the import.
  if (isLoading) return null;
  if (!hasCmsAccess) return <NotFound />;

  return (
    <Suspense fallback={<div />}>
      <Admin />
    </Suspense>
  );
}

function Routes() {
  const [location] = useLocation();
  if (isHiddenPage(location)) return <NotFound />;
  return (
    <Switch>
      <Route path="/" component={HomePage} />
      <Route path="/auth" component={AuthRoute} />
      <Route path="/auth/login" component={AuthRoute} />
      <Route path="/auth/register" component={AuthRoute} />
      <Route path="/forgot-password" component={ForgotPasswordRoute} />
      <Route path="/reset-password" component={ResetPasswordRoute} />
      <Route path="/report/:jobId" component={ReportRoute} />
      <Route path="/print/report/:jobId" component={SingleReportDocumentRoute} />
      <Route path="/print/site-analysis/:analysisId" component={SiteReportDocumentRoute} />
      <Route path="/print/client-report/:clientId" component={ClientReportDocumentRoute} />
      <Route path="/settings" component={SettingsRoute} />
      <Route path="/settings/team" component={TeamRoute} />
      <Route path="/clients" component={ClientsRoute} />
      <Route path="/client" component={ClientHomeRoute} />
      <Route path="/client/sites/:domainId" component={ClientSiteRoute} />
      <Route path="/invite/:token" component={InviteRoute} />
      <Route path="/admin" component={AdminRoute} />
      <Route path="/profile" component={ProfileRoute} />
      <Route path="/profile/:section" component={ProfileRoute} />
      <Route path="/blog" component={BlogList} />
      <Route path="/blog/:slug" component={ArticlePage} />
      <Route path="/help" component={HelpList} />
      <Route path="/help/:slug" component={ArticlePage} />
      <Route path="/support" component={Support} />
      <Route path="/privacy" component={Privacy} />
      <Route path="/terms" component={Terms} />
      <Route path="/pricing" component={Pricing} />
      <Route path="/js-rendering" component={JsRendering} />
      <Route path="/ai-bot-visits" component={AiBotVisits} />
      <Route path="/for-agencies" component={ForAgencies} />
      <Route path="/wordpress" component={WordPressPlugin} />
      <Route path="/docs/api" component={ApiDocs} />
      <Route path="/api-keys">
        {() => (
          <Suspense fallback={<div />}>
            <ApiKeys />
          </Suspense>
        )}
      </Route>
      <Route path="/connected-apps">
        {() => (
          <Suspense fallback={<div />}>
            <ConnectedApps />
          </Suspense>
        )}
      </Route>
      <Route path="/scheduled-scans">
        {() => (
          <Suspense fallback={<div />}>
            <ScheduledScans />
          </Suspense>
        )}
      </Route>
      <Route path="/docs/mcp" component={McpDocs} />
      <Route path="/refund" component={Refund} />
      <Route path="/bot" component={Bot} />
      <Route path="/how-the-score-works" component={HowTheScoreWorks} />
      <Route path="/domains" component={DomainsRoute} />
      <Route path="/domains/:id/analyze" component={SiteAnalysisProgressRoute} />
      <Route path="/domains/:id" component={DomainDashboardRoute} />
      <Route path="/dashboard" nest>
        {() => (
          <Suspense fallback={<div />}>
            <DashboardLayout />
          </Suspense>
        )}
      </Route>
      <Route component={NotFound} />
    </Switch>
  );
}

interface AppProps {
  queryClient?: QueryClient;
  dehydratedState?: unknown;
}

function App({ queryClient, dehydratedState }: AppProps = {}) {
  return (
    <QueryClientProvider client={queryClient ?? browserQueryClient}>
      <HydrationBoundary state={dehydratedState}>
        <TooltipProvider>
          {/* strict: a full `motion.*` component anywhere would pull the whole
              framer-motion bundle back in; use `m.*` instead. */}
          <LazyMotion features={domAnimation} strict>
            <div className="flex flex-col min-h-screen">
              <SkipLink />
              <Toaster />
              <PageViews />
              <ErrorBoundary>
                <AccountGate>
                  <Routes />
                </AccountGate>
              </ErrorBoundary>
            </div>
          </LazyMotion>
        </TooltipProvider>
      </HydrationBoundary>
    </QueryClientProvider>
  );
}

export default App;
