import { lazy, Suspense, useState, useEffect } from 'react';
import { Switch, Route } from 'wouter';
import { DashboardContext } from '@/contexts/dashboard-context';
import { AnalysisSidebar } from '@/components/analysis-sidebar';
import { DashboardOverview } from '@/components/dashboard-overview';
import { AuthGuard } from '@/components/auth-guard';
import { RedirectKeepQuery } from '@/components/redirect-keep-query';
import { sitePath } from '@/lib/app-paths';
import { ReportRoute } from '@/lib/report-route';
import DomainsPage from '@/pages/domains';
import DomainDashboardPage from '@/pages/domain-dashboard';
import NotFound from '@/pages/not-found';
import SiteAnalysisProgressPage from '@/pages/site-analysis-progress';
import { isSitePartName } from '@shared/siteParts';
import { Menu } from 'lucide-react';

const Profile = lazy(() => import('@/pages/profile'));
const ApiKeys = lazy(() => import('@/pages/api-keys'));
const ConnectedApps = lazy(() => import('@/pages/connected-apps'));
const ScheduledScans = lazy(() => import('@/pages/scheduled-scans'));
const Team = lazy(() => import('@/ee/pages/team'));
const Clients = lazy(() => import('@/ee/pages/clients'));

const MOBILE_BREAKPOINT_PX = 768;

function useIsMobile(): boolean {
  const [isMobile, setIsMobile] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.innerWidth < MOBILE_BREAKPOINT_PX;
  });

  useEffect(() => {
    const mql = window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT_PX - 1}px)`);
    const update = () => setIsMobile(mql.matches);
    update();
    mql.addEventListener('change', update);
    return () => mql.removeEventListener('change', update);
  }, []);

  return isMobile;
}

/** Every page of the app, with its full address. usesAppLayout() says which addresses come here. */
function AppRoutes() {
  return (
    <Suspense fallback={<div />}>
      <Switch>
        <Route path="/dashboard">{() => <DashboardOverview />}</Route>
        <Route path="/dashboard/scans">{() => <DashboardOverview />}</Route>
        <Route path="/dashboard/report/:jobId" component={ReportRoute} />
        <Route path="/dashboard/domains" component={DomainsPage} />
        <Route path="/dashboard/domains/:id/analyze" component={SiteAnalysisProgressPage} />
        <Route path="/dashboard/domains/:id/:part">
          {({ id, part }) =>
            // The parts have no page of their own yet: Overview shows all of them.
            isSitePartName(part) ? <RedirectKeepQuery to={sitePath(id)} /> : <NotFound />
          }
        </Route>
        <Route path="/dashboard/domains/:id" component={DomainDashboardPage} />
        <Route path="/profile" component={Profile} />
        <Route path="/profile/:section" component={Profile} />
        <Route path="/settings/team" component={Team} />
        <Route path="/clients" component={Clients} />
        <Route path="/scheduled-scans" component={ScheduledScans} />
        <Route path="/api-keys" component={ApiKeys} />
        <Route path="/connected-apps" component={ConnectedApps} />
        <Route component={NotFound} />
      </Switch>
    </Suspense>
  );
}

export default function DashboardLayout() {
  return (
    <AuthGuard>
      <AppShell />
    </AuthGuard>
  );
}

function AppShell() {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const isMobile = useIsMobile();

  useEffect(() => {
    if (!isMobile) setMobileOpen(false);
  }, [isMobile]);

  return (
    <DashboardContext.Provider value={{ insideDashboard: true }}>
      <div className="flex h-screen overflow-hidden bg-gray-50">
        {isMobile ? (
          <AnalysisSidebar
            isCollapsed={false}
            onToggle={() => setMobileOpen((v) => !v)}
            isMobile
            isOpen={mobileOpen}
            onClose={() => setMobileOpen(false)}
          />
        ) : (
          <AnalysisSidebar isCollapsed={collapsed} onToggle={() => setCollapsed((c) => !c)} />
        )}
        {/* `relative` makes <main> the containing block for absolutely
            positioned descendants (sr-only labels, Radix hidden inputs).
            Without it they resolve against the page, escape this scroll box,
            and stretch the window: a second scrollbar and a blank strip once
            the report is scrolled to the bottom. */}
        <main className="relative flex-1 overflow-y-auto">
          {isMobile && (
            <div className="sticky top-0 z-30 flex items-center gap-2 bg-white border-b border-gray-200 px-3 py-2">
              <button
                type="button"
                onClick={() => setMobileOpen(true)}
                className="p-2 rounded-lg hover:bg-gray-100"
                aria-label="Open navigation"
              >
                <Menu className="h-5 w-5 text-gray-700" />
              </button>
              <span className="text-sm font-semibold text-gray-800">GenReady</span>
            </div>
          )}
          <AppRoutes />
        </main>
      </div>
    </DashboardContext.Provider>
  );
}
