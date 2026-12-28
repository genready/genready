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
import type { AppNavGroup, AppNavItem } from '@/lib/app-nav';
import { cn } from '@/lib/utils';
import { SidebarFooter } from './sidebar-footer';
import { rowClass } from './sidebar-row';
import { SiteMenu } from './site-menu';

/** By the label of the entry in lib/app-nav.ts. */
const ICONS: Record<string, LucideIcon> = {
  Sites: Globe,
  'Page scans': FileText,
  Overview: House,
  'AI visibility': Eye,
  'Google Search': Search,
  'AI bot visits': Bot,
  'Issues and fixes': Wrench,
  Pages: FileText,
  'Agent readiness': Plug,
  'Site settings': Settings,
  Schedules: Clock,
  Clients: Briefcase,
  Profile: User,
  Billing: CreditCard,
  Team: Users,
  Branding: Palette,
  'API keys': KeyRound,
  'Connected apps': Plug,
  Admin: Shield,
  Content: Shield,
};

const iconClass = 'h-[18px] w-[18px] shrink-0';

function Entry({ item: { href, label, current, count } }: { item: AppNavItem }) {
  const Icon = ICONS[label];
  return (
    <li>
      <Link
        href={href}
        data-button=""
        aria-current={current ? 'page' : undefined}
        className={rowClass}
      >
        {Icon && <Icon aria-hidden="true" className={iconClass} />}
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
    </li>
  );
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
        Log out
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

interface AppSidebarProps {
  menu: AppMenu;
  onAddSite: () => void;
  className?: string;
}

/**
 * The one menu of the signed-in app. The lists stand at the top and the account
 * at the bottom. Only the middle scrolls, so both stay in reach on a low screen.
 */
export function AppSidebar({ menu, onAddSite, className }: AppSidebarProps) {
  const { nav, sites } = menu;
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
        <Button
          variant="outline"
          className="mb-2 h-11 w-full shrink-0 bg-white md:h-10"
          onClick={onAddSite}
        >
          <Plus aria-hidden="true" />
          Add a site
        </Button>
      )}
      <ul className="shrink-0">
        {nav.top.map((item) => (
          <Entry key={item.href} item={item} />
        ))}
      </ul>
      <div className="mt-2 min-h-0 flex-1 overflow-y-auto border-t border-slate-200 py-2">
        {nav.area === 'site' && <SiteMenu menu={menu} onAddSite={onAddSite} />}
        {nav.middle.map((group) => (
          <Group key={group.items[0]?.href} group={group} withLogOut={nav.area === 'account'} />
        ))}
      </div>
      <SidebarFooter inAccount={nav.area === 'account'} />
    </nav>
  );
}
