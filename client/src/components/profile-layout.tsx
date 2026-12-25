import { ReactNode } from 'react';
import { Link, useLocation } from 'wouter';
import { cn } from '@/lib/utils';
import {
  Plug,
  LayoutDashboard,
  UserCircle,
  CreditCard,
  Palette,
  Key,
  HelpCircle,
  KeyRound,
  LogOut,
  Users,
} from 'lucide-react';
import { useLogout } from '@/hooks/use-auth';
import { useUsage } from '@/hooks/use-usage';
import { useAuth } from '@/hooks/use-auth';
import { useUpgradeNudgeEnabled } from '@/hooks/use-upgrade-nudge';
import { shouldShowUpgradeNudge } from '@/lib/upgrade-nudge';
import { showBillingLink, showTeamLink } from '@/ee/lib/account-nav';
import { CloudOnly, CloudPageLink } from '@/components/cloud-only';
import { isHiddenPage } from '@shared/selfHostPages';

const NAV_ITEMS = [
  { href: '/profile', label: 'Dashboard', icon: LayoutDashboard },
  { href: '/profile/account', label: 'Account', icon: UserCircle },
  { href: '/profile/billing', label: 'Billing', icon: CreditCard },
  { href: '/profile/branding', label: 'Branding', icon: Palette },
  { href: '/profile/password', label: 'Password', icon: Key },
  { href: '/help', label: 'Help', icon: HelpCircle },
  { href: '/api-keys', label: 'API Keys', icon: KeyRound },
  { href: '/connected-apps', label: 'Connected Apps', icon: Plug },
];

const TEAM_ITEM = { href: '/settings/team', label: 'Team', icon: Users };

/** The side menu for a role: no Billing for a member, Team on an Agency plan. */
function navItemsFor(account: Parameters<typeof showTeamLink>[0]) {
  const items = NAV_ITEMS.filter(
    ({ href }) =>
      href === '/help' ||
      (!isHiddenPage(href) && (href !== '/profile/billing' || showBillingLink(account))),
  );
  if (!showTeamLink(account)) return items;
  const at = items.findIndex(({ href }) => href === '/profile/branding');
  return [...items.slice(0, at + 1), TEAM_ITEM, ...items.slice(at + 1)];
}

interface ProfileLayoutProps {
  children: ReactNode;
}

export function ProfileLayout({ children }: ProfileLayoutProps) {
  const [location] = useLocation();
  const logout = useLogout();
  const { data: usage } = useUsage();
  const { isAuthenticated, account } = useAuth();
  const navItems = navItemsFor(account);
  const upgradeNudgeEnabled = useUpgradeNudgeEnabled();
  const showUpgrade = shouldShowUpgradeNudge({
    upgradeNudgeEnabled,
    isAuthenticated,
    plan: usage?.plan,
  });

  return (
    <div className="max-w-5xl mx-auto px-4 py-8 flex-1 w-full">
      <h1 className="text-2xl font-bold text-slate-900 mb-6" data-testid="text-profile-title">
        Profile Settings
      </h1>

      <CloudOnly>
        {showUpgrade && (
          <p className="-mt-4 mb-6 text-sm text-slate-500" data-testid="profile-upgrade-badge">
            Free plan ·{' '}
            <Link href="/pricing" className="font-medium text-blue-600 hover:text-blue-700">
              Upgrade →
            </Link>
          </p>
        )}
      </CloudOnly>

      {/* Mobile horizontal tabs */}
      <div className="flex gap-1 overflow-x-auto pb-4 md:hidden">
        {navItems.map(({ href, label, icon: Icon }) => {
          const isActive = location === href;
          return (
            <CloudPageLink key={href} href={href}>
              <button
                className={cn(
                  'flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium whitespace-nowrap transition-colors',
                  isActive
                    ? 'bg-slate-900 text-white'
                    : 'bg-white text-slate-600 hover:bg-slate-100 border border-slate-200',
                )}
              >
                <Icon className="h-4 w-4" />
                {label}
              </button>
            </CloudPageLink>
          );
        })}
        <button
          onClick={() => logout.mutate()}
          disabled={logout.isPending}
          className="flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium whitespace-nowrap transition-colors bg-white text-slate-600 hover:bg-slate-100 border border-slate-200"
          data-testid="button-profile-logout-mobile"
        >
          <LogOut className="h-4 w-4" />
          Log out
        </button>
      </div>

      <div className="flex gap-6">
        {/* Desktop sidebar */}
        <nav className="hidden md:flex flex-col w-48 shrink-0 space-y-1">
          {navItems.map(({ href, label, icon: Icon }) => {
            const isActive = location === href;
            return (
              <CloudPageLink key={href} href={href}>
                <button
                  className={cn(
                    'w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-colors text-left',
                    isActive ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100',
                  )}
                >
                  <Icon className="h-4 w-4" />
                  {label}
                </button>
              </CloudPageLink>
            );
          })}
          <div className="my-2 border-t border-slate-200" />
          <button
            onClick={() => logout.mutate()}
            disabled={logout.isPending}
            className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-colors text-left text-slate-600 hover:bg-slate-100"
            data-testid="button-profile-logout"
          >
            <LogOut className="h-4 w-4" />
            Log out
          </button>
        </nav>

        {/* Content area */}
        <div className="flex-1 min-w-0">{children}</div>
      </div>
    </div>
  );
}
