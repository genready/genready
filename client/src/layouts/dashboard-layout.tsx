import { useState } from 'react';
import { Switch, Route } from 'wouter';
import { DashboardContext } from '@/contexts/dashboard-context';
import { DashboardSidebar } from '@/components/dashboard-sidebar';
import { DashboardOverview } from '@/components/dashboard-overview';
import Report from '@/pages/report';
import DomainsPage from '@/pages/domains';
import DomainDashboardPage from '@/pages/domain-dashboard';
import SiteAnalysisProgressPage from '@/pages/site-analysis-progress';

export default function DashboardLayout() {
  const [collapsed, setCollapsed] = useState(false);

  return (
    <DashboardContext.Provider value={{ insideDashboard: true }}>
      <div className="flex h-screen overflow-hidden bg-gray-50">
        <DashboardSidebar
          collapsed={collapsed}
          onToggle={() => setCollapsed((c) => !c)}
        />
        <main className="flex-1 overflow-y-auto">
          <Switch>
            <Route path="/dashboard/report/:jobId" component={Report} />
            <Route path="/dashboard/domains/:id/analyze" component={SiteAnalysisProgressPage} />
            <Route path="/dashboard/domains/:id" component={DomainDashboardPage} />
            <Route path="/dashboard/domains" component={DomainsPage} />
            <Route path="/dashboard">
              {() => <DashboardOverview />}
            </Route>
          </Switch>
        </main>
      </div>
    </DashboardContext.Provider>
  );
}
