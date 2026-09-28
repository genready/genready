import { Switch, Route } from 'wouter';
import { QueryClientProvider, HydrationBoundary, type QueryClient } from '@tanstack/react-query';
import { queryClient as browserQueryClient } from './lib/queryClient';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ErrorBoundary } from '@/components/error-boundary';
import NotFound from '@/pages/not-found';
import Home from '@/pages/home';
import BlogList from '@/pages/blog-list';
import HelpList from '@/pages/help-list';
import ArticlePage from '@/pages/article';
import Support from '@/pages/support';
import Privacy from '@/pages/privacy';
import Terms from '@/pages/terms';
import Pricing from '@/pages/pricing';
import ApiDocs from '@/pages/api-docs';
import McpDocs from '@/pages/mcp-docs';
import Refund from '@/pages/refund';
import JsRendering from '@/pages/js-rendering';
import ForAgencies from '@/pages/for-agencies';
import { lazy, Suspense, useEffect, type ComponentType } from 'react';
import { LazyMotion, domAnimation } from 'framer-motion';
import { useAuth } from '@/hooks/use-auth';
import { useLocation } from 'wouter';

// The rule: a page on a server-rendered route (the table in
// server/ssr/routes.ts) must be imported statically above. entry-server.tsx
// uses synchronous renderToString, which cannot wait on a React.lazy()
// import and silently renders an empty Suspense placeholder instead of the
// page. client/src/app-lazy-routes.test.ts enforces this.
//
// Every other page is lazy, so its code (and heavy libraries such as the
// charts on report and domain pages) stays out of the bundle every public
// visitor downloads. That includes the print documents: the PDF renderer
// loads /print/... in a headless browser and waits for data-print-ready, so
// they never go through renderToString.
const Report = lazy(() => import('@/pages/report'));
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
const Admin = lazy(() => import('@/pages/admin'));
const ApiKeys = lazy(() => import('@/pages/api-keys'));
const ConnectedApps = lazy(() => import('@/pages/connected-apps'));
const ScheduledScans = lazy(() => import('@/pages/scheduled-scans'));
const DashboardLayout = lazy(() => import('@/layouts/dashboard-layout'));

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

const ReportRoute = suspended(Report);
const SettingsRoute = suspended(Settings);
const AuthRoute = suspended(Auth);
const ForgotPasswordRoute = suspended(ForgotPassword);
const ResetPasswordRoute = suspended(ResetPassword);
const ProfileRoute = suspended(Profile);
const DomainsRoute = suspended(DomainsPage);
const DomainDashboardRoute = suspended(DomainDashboardPage);
const SiteAnalysisProgressRoute = suspended(SiteAnalysisProgressPage);
const SingleReportDocumentRoute = suspended(SingleReportDocument);
const SiteReportDocumentRoute = suspended(SiteReportDocument);

function HomeOrDashboard() {
  const { isAuthenticated, isLoading } = useAuth();
  const [, navigate] = useLocation();

  // Redirect authenticated users to the dashboard.
  // We do this in an effect so the initial render always produces homepage
  // content - this matters for prerendering (where the auth query never
  // resolves and we still want the static HTML to contain the real homepage)
  // and for the brief flash before the auth query settles.
  useEffect(() => {
    if (!isLoading && isAuthenticated) {
      navigate('/dashboard', { replace: true });
    }
  }, [isAuthenticated, isLoading, navigate]);

  return <Home />;
}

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
  return (
    <Switch>
      <Route path="/" component={HomeOrDashboard} />
      <Route path="/auth" component={AuthRoute} />
      <Route path="/auth/login" component={AuthRoute} />
      <Route path="/auth/register" component={AuthRoute} />
      <Route path="/forgot-password" component={ForgotPasswordRoute} />
      <Route path="/reset-password" component={ResetPasswordRoute} />
      <Route path="/report/:jobId" component={ReportRoute} />
      <Route path="/print/report/:jobId" component={SingleReportDocumentRoute} />
      <Route path="/print/site-analysis/:analysisId" component={SiteReportDocumentRoute} />
      <Route path="/settings" component={SettingsRoute} />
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
      <Route path="/for-agencies" component={ForAgencies} />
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
              <Toaster />
              <ErrorBoundary>
                <Routes />
              </ErrorBoundary>
            </div>
          </LazyMotion>
        </TooltipProvider>
      </HydrationBoundary>
    </QueryClientProvider>
  );
}

export default App;
