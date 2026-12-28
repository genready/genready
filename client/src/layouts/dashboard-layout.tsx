import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, Route, Switch } from 'wouter';
import { DashboardContext } from '@/contexts/dashboard-context';
import { AppSidebar } from '@/components/app-sidebar/app-sidebar';
import { Breadcrumb } from '@/components/breadcrumb';
import { AuthGuard } from '@/components/auth-guard';
import { RedirectKeepQuery } from '@/components/redirect-keep-query';
import { SelfHostFooter } from '@/components/self-host-footer';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { useAddSite } from '@/hooks/use-add-site';
import { useAppMenu, type AppMenu } from '@/hooks/use-app-menu';
import { useIsMobile } from '@/hooks/use-mobile';
import { sitePath } from '@/lib/app-paths';
import { ReportRoute } from '@/lib/report-route';
import { selfHost } from '@/lib/self-host';
import DomainsPage from '@/pages/domains';
import DomainDashboardPage from '@/pages/domain-dashboard';
import NotFound from '@/pages/not-found';
import PageScansPage from '@/pages/page-scans';
import SiteAnalysisProgressPage from '@/pages/site-analysis-progress';
import StartPage from '@/pages/start';
import { isSitePartName } from '@shared/siteParts';
import { Menu } from 'lucide-react';

const Profile = lazy(() => import('@/pages/profile'));
const ApiKeys = lazy(() => import('@/pages/api-keys'));
const ConnectedApps = lazy(() => import('@/pages/connected-apps'));
const ScheduledScans = lazy(() => import('@/pages/scheduled-scans'));
const Team = lazy(() => import('@/ee/pages/team'));
const Clients = lazy(() => import('@/ee/pages/clients'));

/** Every page of the app, with its full address. usesAppLayout() says which addresses come here. */
function AppRoutes() {
  return (
    <Suspense fallback={<div />}>
      <Switch>
        <Route path="/dashboard" component={StartPage} />
        <Route path="/dashboard/scans" component={PageScansPage} />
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

const APP_FOOTER_LINKS = [
  { href: '/help', label: 'Help' },
  { href: '/support', label: 'Contact support' },
  { href: '/privacy', label: 'Privacy' },
  { href: '/terms', label: 'Terms' },
];

function AppFooter() {
  if (selfHost()) return <SelfHostFooter />;
  return (
    <footer className="mx-auto w-full max-w-page px-4 pb-4 sm:px-6 lg:px-8">
      <ul className="flex flex-wrap gap-x-6 border-t border-slate-200 pt-2 text-sm">
        {APP_FOOTER_LINKS.map(({ href, label }) => (
          <li key={href}>
            <Link href={href} className="inline-flex min-h-11 items-center text-slate-600">
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </footer>
  );
}

/** The name of the open page beside the Menu button: "example.com, Overview". */
function placeName({ nav, site }: AppMenu): string {
  const items = [...nav.top, ...nav.middle.flatMap((group) => group.items)];
  const page = items.find((item) => item.current)?.label;
  return [nav.area === 'site' && site?.hostname, page].filter(Boolean).join(', ');
}

interface PhoneBarProps {
  menu: AppMenu;
  onAddSite: () => void;
}

/** The sidebar of a phone: a drawer behind the Menu button. */
function PhoneBar({ menu, onAddSite }: PhoneBarProps) {
  const [open, setOpen] = useState(false);
  const wantsNewSite = useRef(false);
  const { location } = menu;
  useEffect(() => setOpen(false), [location]);

  return (
    <div className="flex h-14 shrink-0 items-center gap-2 border-b border-slate-200 bg-white px-2">
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger asChild>
          <Button variant="ghost" className="h-11 px-3 text-base font-semibold text-slate-900">
            <Menu aria-hidden="true" />
            Menu
          </Button>
        </DialogTrigger>
        <DialogContent
          side="left"
          aria-describedby={undefined}
          onClick={(event) => {
            // Also the link of the open page, which does not change the address.
            if ((event.target as Element).closest('a')) setOpen(false);
          }}
          onEscapeKeyDown={(event) => {
            // The first Escape closes only a menu that is open in the drawer.
            if (document.querySelector('[role="dialog"] [role="menu"]')) event.preventDefault();
          }}
          onCloseAutoFocus={() => {
            if (!wantsNewSite.current) return;
            wantsNewSite.current = false;
            onAddSite();
          }}
        >
          <DialogTitle className="sr-only">Menu</DialogTitle>
          <AppSidebar
            menu={menu}
            onAddSite={() => {
              // The dialog opens when the drawer is gone, and gives the focus back to Menu.
              wantsNewSite.current = true;
              setOpen(false);
            }}
          />
        </DialogContent>
      </Dialog>
      <span className="min-w-0 truncate text-sm text-slate-600">{placeName(menu)}</span>
    </div>
  );
}

function AppShell() {
  const menu = useAppMenu();
  const { addSite, dialogs } = useAddSite();
  const isMobile = useIsMobile();
  const main = useRef<HTMLElement>(null);
  const { location } = menu;

  // The scroll box stays from page to page. An address with a hash names its own place.
  // A layout effect: a page that goes to one of its parts does so after this.
  useLayoutEffect(() => {
    if (main.current && !window.location.hash) main.current.scrollTop = 0;
  }, [location]);

  return (
    <DashboardContext.Provider value={{ insideDashboard: true }}>
      <div className="flex h-dvh flex-col overflow-hidden bg-gray-50 md:flex-row">
        {isMobile ? (
          <PhoneBar menu={menu} onAddSite={addSite} />
        ) : (
          <AppSidebar
            menu={menu}
            onAddSite={addSite}
            className="w-[220px] shrink-0 border-r border-slate-200"
          />
        )}
        {/* `relative` makes <main> the containing block for absolutely
            positioned descendants (sr-only labels, Radix hidden inputs).
            Without it they resolve against the page, escape this scroll box,
            and stretch the window: a second scrollbar and a blank strip once
            the report is scrolled to the bottom. */}
        <main ref={main} className="relative min-h-0 min-w-0 flex-1 overflow-y-auto">
          <div className="flex min-h-full flex-col">
            {menu.breadcrumb.length > 0 && (
              <div className="mx-auto w-full max-w-page px-4 pt-2 sm:px-6 md:pt-5 lg:px-8">
                <Breadcrumb items={menu.breadcrumb} />
              </div>
            )}
            <div className="flex-1">
              <AppRoutes />
            </div>
            <AppFooter />
          </div>
        </main>
      </div>
      {dialogs}
    </DashboardContext.Provider>
  );
}
