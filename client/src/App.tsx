import { Switch, Route } from 'wouter';
import { QueryClientProvider, HydrationBoundary, type QueryClient } from '@tanstack/react-query';
import { queryClient as browserQueryClient } from './lib/queryClient';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ErrorBoundary } from '@/components/error-boundary';
import NotFound from '@/pages/not-found';
import Home from '@/pages/home';
import Report from '@/pages/report';
import Settings from '@/pages/settings';
import Auth from '@/pages/auth';
import ForgotPassword from '@/pages/forgot-password';
import ResetPassword from '@/pages/reset-password';
import Profile from '@/pages/profile';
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
import DomainsPage from '@/pages/domains';
import DomainDashboardPage from '@/pages/domain-dashboard';
import SiteAnalysisProgressPage from '@/pages/site-analysis-progress';
import SingleReportDocument from '@/print/SingleReportDocument';
import SiteReportDocument from '@/print/SiteReportDocument';
import { lazy, Suspense, useEffect } from 'react';
import { useAuth } from '@/hooks/use-auth';
import { useLocation } from 'wouter';

// Pricing, ApiDocs, McpDocs, Refund, JsRendering, and ForAgencies are
// statically imported above, not
// lazy - they're SSR'd (entry-server.tsx uses synchronous renderToString,
// which cannot wait on a React.lazy() dynamic import and silently renders an
// empty Suspense placeholder instead of the page). ApiKeys, ScheduledScans,
// and DashboardLayout stay lazy: they're auth-gated, never SSR'd, and their
// code-splitting is doing real work. SingleReportDocument and
// SiteReportDocument stay static too: they render under this same Switch,
// and nothing here may assume a route will never be reached through the
// synchronous renderToString path.
const Admin = lazy(() => import('@/pages/admin'));
const ApiKeys = lazy(() => import('@/pages/api-keys'));
const ConnectedApps = lazy(() => import('@/pages/connected-apps'));
const ScheduledScans = lazy(() => import('@/pages/scheduled-scans'));
const DashboardLayout = lazy(() => import('@/layouts/dashboard-layout'));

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
      <Route path="/auth" component={Auth} />
      <Route path="/auth/login" component={Auth} />
      <Route path="/auth/register" component={Auth} />
      <Route path="/forgot-password" component={ForgotPassword} />
      <Route path="/reset-password" component={ResetPassword} />
      <Route path="/report/:jobId" component={Report} />
      <Route path="/print/report/:jobId" component={SingleReportDocument} />
      <Route path="/print/site-analysis/:analysisId" component={SiteReportDocument} />
      <Route path="/settings" component={Settings} />
      <Route path="/admin" component={AdminRoute} />
      <Route path="/profile" component={Profile} />
      <Route path="/profile/:section" component={Profile} />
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
      <Route path="/domains" component={DomainsPage} />
      <Route path="/domains/:id/analyze" component={SiteAnalysisProgressPage} />
      <Route path="/domains/:id" component={DomainDashboardPage} />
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
          <div className="flex flex-col min-h-screen">
            <Toaster />
            <ErrorBoundary>
              <Routes />
            </ErrorBoundary>
          </div>
        </TooltipProvider>
      </HydrationBoundary>
    </QueryClientProvider>
  );
}

export default App;
