import { useState } from 'react';
import { Link } from 'wouter';
import {
  Bot,
  Briefcase,
  Clock,
  CreditCard,
  Eye,
  FileText,
  Globe,
  House,
  KeyRound,
  LogOut,
  Palette,
  Plug,
  Plus,
  Search,
  Settings,
  Shield,
  User,
  Users,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import logoImage from '@assets/genready-ai-logo-150px_1764620632963.png';
import { Button } from '@/components/ui/button';
import { useLogout } from '@/hooks/use-auth';
import type { AppMenu } from '@/hooks/use-app-menu';
import type { AppNavGroup, AppNavId, AppNavItem } from '@/lib/app-nav';
import { reportIdIn } from '@/lib/app-paths';
import { isListOpen, readChoices, saveChoices, type SidebarListId } from '@/lib/sidebar-lists';
import { cn } from '@/lib/utils';
import { SidebarFooter } from './sidebar-footer';
import {
  allScans,
  allSites,
  Expandable,
  ScanItems,
  sidebarScans,
  SiteItems,
} from './sidebar-lists';
import { rowClass } from './sidebar-row';
import { SiteMenu } from './site-menu';

const ICONS: Record<AppNavId, LucideIcon> = {
  sites: Globe,
  scans: FileText,
  overview: House,
  visibility: Eye,
  search: Search,
  bots: Bot,
  issues: Wrench,
  pages: FileText,
  'agent-readiness': Plug,
  settings: Settings,
  schedules: Clock,
  clients: Briefcase,
  profile: User,
  billing: CreditCard,
  team: Users,
  branding: Palette,
  'api-keys': KeyRound,
  'connected-apps': Plug,
  staff: Shield,
};

const iconClass = 'h-[18px] w-[18px] shrink-0';

interface EntryLinkProps {
  item: AppNavItem;
  className?: string;
}

function EntryLink({ item: { id, href, label, current, count }, className }: EntryLinkProps) {
  const Icon = ICONS[id];
  return (
    <Link
      href={href}
      data-button=""
      aria-current={current ? 'page' : undefined}
      className={cn(rowClass, className)}
    >
      <Icon aria-hidden="true" className={iconClass} />
      <span className="truncate">{label}</span>
      {count !== undefined && (
        <>
          {' '}
          <span className="ml-auto text-sm font-semibold tabular-nums">
            {count.toLocaleString('en-US')}
          </span>
        </>
      )}
    </Link>
  );
}

function Entry({ item }: { item: AppNavItem }) {
  return (
    <li>
      <EntryLink item={item} />
    </li>
  );
}

/** "Sites" and "Page scans", each with its list. */
function Lists({ menu, isOpen, onToggle }: ListsProps) {
  const { nav, location } = menu;
  const openId = reportIdIn(location);
  return nav.top.map((item) => {
    // An empty list has nothing to open.
    if (!item.count) return <Entry key={item.id} item={item} />;
    const id = item.id as SidebarListId;
    const open = isOpen(id);
    const isSites = id === 'sites';
    // The open page scan has the mark itself while its list is open.
    const markBelow = !isSites && open && sidebarScans(menu).some((scan) => scan.id === openId);
    return (
      <Expandable
        key={id}
        entry={
          <EntryLink
            item={markBelow ? { ...item, current: false } : item}
            className="min-w-0 shrink"
          />
        }
        label={isSites ? 'List of sites' : 'List of page scans'}
        open={open}
        onToggle={() => onToggle(id)}
        all={isSites ? allSites(item.count) : allScans(item.count)}
      >
        {isSites ? <SiteItems menu={menu} /> : <ScanItems menu={menu} />}
      </Expandable>
    );
  });
}

function LogOutEntry() {
  const logout = useLogout();
  return (
    <li>
      <button
        type="button"
        className={cn(rowClass, 'disabled:opacity-50')}
        onClick={() => logout.mutate()}
        disabled={logout.isPending}
        data-testid="sidebar-logout"
      >
        <LogOut aria-hidden="true" className={iconClass} />
        Sign out
      </button>
    </li>
  );
}

function Group({ group, withLogOut }: { group: AppNavGroup; withLogOut: boolean }) {
  return (
    <>
      {group.title && (
        <p className="px-2.5 pb-1 pt-3 text-sm font-semibold text-slate-500">{group.title}</p>
      )}
      <ul aria-label={group.title}>
        {group.items.map((item) => (
          <Entry key={item.href} item={item} />
        ))}
        {withLogOut && <LogOutEntry />}
      </ul>
    </>
  );
}

interface ListsProps {
  menu: AppMenu;
  isOpen: (id: SidebarListId) => boolean;
  onToggle: (id: SidebarListId) => void;
}

interface AppSidebarProps {
  menu: AppMenu;
  onAddSite: () => void;
  className?: string;
}

/**
 * The one menu of the signed-in app. The lists stand at the top and the account
 * at the bottom. All between the logo and the account scrolls.
 */
export function AppSidebar({ menu, onAddSite, className }: AppSidebarProps) {
  const { nav, sites, site, location } = menu;
  const [choices, setChoices] = useState(readChoices);
  const isOpen = (id: SidebarListId) => isListOpen(id, location, choices);

  function toggle(id: SidebarListId) {
    const next = { ...choices, [id]: !isOpen(id) };
    setChoices(next);
    saveChoices(next);
  }

  return (
    <nav
      aria-label="Main"
      className={cn('flex h-full min-h-0 flex-col bg-white px-3 pb-3 pt-2', className)}
    >
      <Link
        href="/dashboard"
        data-button=""
        className="mb-1 flex h-11 w-fit shrink-0 items-center gap-2.5 rounded-lg px-1 text-lg font-bold text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        data-testid="sidebar-logo"
      >
        <img src={logoImage} alt="" width={30} height={30} className="h-[30px] w-[30px]" />
        GenReady
      </Link>
      {sites?.length === 0 && (
        <Button variant="outline" className="mb-2 w-full shrink-0 bg-white" onClick={onAddSite}>
          <Plus aria-hidden="true" />
          Add a site
        </Button>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto pb-2">
        <ul>
          <Lists menu={menu} isOpen={isOpen} onToggle={toggle} />
        </ul>
        <div className="mt-2 border-t border-slate-200 pt-2">
          {/* The list of sites names the open site, and leads to the others. */}
          {nav.area === 'site' &&
            (site && isOpen('sites') ? (
              <p className="truncate px-2.5 pb-1 pt-1 font-semibold text-slate-900">
                {site.hostname}
              </p>
            ) : (
              <SiteMenu menu={menu} onAddSite={onAddSite} />
            ))}
          {nav.middle.map((group) => (
            <Group key={group.items[0]?.href} group={group} withLogOut={nav.area === 'account'} />
          ))}
        </div>
      </div>
      <SidebarFooter inAccount={nav.area === 'account'} />
    </nav>
  );
}
