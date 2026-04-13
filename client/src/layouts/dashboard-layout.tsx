import { useState, useEffect } from 'react';
import { Switch, Route } from 'wouter';
import { DashboardContext } from '@/contexts/dashboard-context';
import { AnalysisSidebar } from '@/components/analysis-sidebar';
import { DashboardOverview } from '@/components/dashboard-overview';
import Report from '@/pages/report';
import DomainsPage from '@/pages/domains';
import DomainDashboardPage from '@/pages/domain-dashboard';
import SiteAnalysisProgressPage from '@/pages/site-analysis-progress';
import { Menu } from 'lucide-react';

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

export default function DashboardLayout() {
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
        <main className="flex-1 overflow-y-auto">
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
              <span className="text-sm font-semibold text-gray-800">Gen Ready</span>
            </div>
          )}
          <Switch>
            <Route path="/report/:jobId" component={Report} />
            <Route path="/domains/:id/analyze" component={SiteAnalysisProgressPage} />
            <Route path="/domains/:id" component={DomainDashboardPage} />
            <Route path="/domains" component={DomainsPage} />
            <Route path="/">{() => <DashboardOverview />}</Route>
          </Switch>
        </main>
      </div>
    </DashboardContext.Provider>
  );
}
