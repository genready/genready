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
import Admin from '@/pages/admin';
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
import DomainsPage from '@/pages/domains';
import DomainDashboardPage from '@/pages/domain-dashboard';
import SiteAnalysisProgressPage from '@/pages/site-analysis-progress';
import { lazy, Suspense, useEffect } from 'react';
import { useAuth } from '@/hooks/use-auth';
import { useLocation } from 'wouter';

const Pricing = lazy(() => import('@/pages/pricing'));
const ApiDocs = lazy(() => import('@/pages/api-docs'));
const ApiKeys = lazy(() => import('@/pages/api-keys'));
const ScheduledScans = lazy(() => import('@/pages/scheduled-scans'));
const McpDocs = lazy(() => import('@/pages/mcp-docs'));
const Refund = lazy(() => import('@/pages/refund'));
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
      <Route path="/settings" component={Settings} />
      <Route path="/admin" component={Admin} />
      <Route path="/profile" component={Profile} />
      <Route path="/profile/:section" component={Profile} />
      <Route path="/blog" component={BlogList} />
      <Route path="/blog/:slug" component={ArticlePage} />
      <Route path="/help" component={HelpList} />
      <Route path="/help/:slug" component={ArticlePage} />
      <Route path="/support" component={Support} />
      <Route path="/privacy" component={Privacy} />
      <Route path="/terms" component={Terms} />
      <Route path="/pricing">
        {() => (
          <Suspense fallback={<div />}>
            <Pricing />
          </Suspense>
        )}
      </Route>
      <Route path="/docs/api">
        {() => (
          <Suspense fallback={<div />}>
            <ApiDocs />
          </Suspense>
        )}
      </Route>
      <Route path="/api-keys">
        {() => (
          <Suspense fallback={<div />}>
            <ApiKeys />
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
      <Route path="/docs/mcp">
        {() => (
          <Suspense fallback={<div />}>
            <McpDocs />
          </Suspense>
        )}
      </Route>
      <Route path="/refund">
        {() => (
          <Suspense fallback={<div />}>
            <Refund />
          </Suspense>
        )}
      </Route>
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
