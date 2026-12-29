import { Link } from 'wouter';
import { ChevronUp, CircleHelp, KeyRound, LifeBuoy, Plug } from 'lucide-react';
import { CloudOnly, CloudPageLink } from '@/components/cloud-only';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { useAuth } from '@/hooks/use-auth';
import { useUpgradeNudgeEnabled } from '@/hooks/use-upgrade-nudge';
import { useUsage } from '@/hooks/use-usage';
import { shouldShowUpgradeNudge } from '@/lib/upgrade-nudge';
import { selfHost } from '@/lib/self-host';
import { cn } from '@/lib/utils';
import { getPlanLabel, getPlanLimits } from '@shared/plans';
import { menuItemClass, rowClass, SidebarMenu } from './sidebar-row';

const HELP_LINKS = [
  { href: '/help', label: 'Help', icon: CircleHelp },
  { href: '/docs/api', label: 'API guide', icon: KeyRound },
  { href: '/docs/mcp', label: 'MCP guide', icon: Plug },
  { href: '/support', label: 'Contact support', icon: LifeBuoy },
];

/** The scans of today, for a plan with a daily limit, and the way to a larger plan. */
function UsageLine() {
  const { data: usage } = useUsage();
  const { user, isAuthenticated } = useAuth();
  const upgradeNudgeEnabled = useUpgradeNudgeEnabled();
  const showUpgrade = shouldShowUpgradeNudge({
    upgradeNudgeEnabled,
    isAuthenticated,
    plan: usage?.plan,
  });
  // Until the numbers arrive, the plan of the account tells if the line needs its place.
  const hasLimit = usage
    ? usage.dailyCap !== null
    : !!user?.plan && getPlanLimits(user.plan).scansPerDayPerUser !== null;
  if (!hasLimit) return null;
  return (
    <div className="flex min-h-11 flex-wrap items-center gap-x-3 px-2.5 text-[13px] text-slate-600 md:min-h-[52px] md:content-start">
      {usage && (
        <span className="whitespace-nowrap tabular-nums">
          {`${usage.scansToday} of ${usage.dailyCap} scans used today`}
        </span>
      )}
      <CloudOnly>
        {showUpgrade && (
          <Link
            href="/pricing"
            className="inline-flex min-h-11 items-center font-semibold md:min-h-7"
            data-testid="sidebar-upgrade"
          >
            Upgrade
          </Link>
        )}
      </CloudOnly>
    </div>
  );
}

function HelpMenu() {
  return (
    <SidebarMenu
      side="top"
      trigger={
        <button type="button" className={rowClass}>
          <CircleHelp aria-hidden="true" className="h-[18px] w-[18px] shrink-0" />
          Help and docs
          <ChevronUp aria-hidden="true" className="ml-auto h-4 w-4 shrink-0" />
        </button>
      }
    >
      <div className="overflow-y-auto">
        {HELP_LINKS.map(({ href, label, icon: Icon }) => (
          <DropdownMenuItem key={href} asChild className={menuItemClass}>
            <CloudPageLink href={href} data-button="">
              <Icon aria-hidden="true" className="h-4 w-4 shrink-0" />
              {label}
            </CloudPageLink>
          </DropdownMenuItem>
        ))}
      </div>
    </SidebarMenu>
  );
}

/** The part of the sidebar that never scrolls away. It says who is signed in. */
export function SidebarFooter({ inAccount }: { inAccount: boolean }) {
  const { user } = useAuth();
  const name = user?.username || user?.name;
  // A self-hosted copy has no plans.
  const plan = user && !selfHost() ? getPlanLabel(user.account?.plan ?? user.plan) : null;
  return (
    <div className="shrink-0 border-t border-slate-200 pt-2">
      <UsageLine />
      <HelpMenu />
      <Link
        href="/profile"
        data-button=""
        className={cn(rowClass, 'h-14 md:h-14', inAccount && 'bg-slate-100')}
        data-testid="sidebar-user-profile"
      >
        <Avatar className="-ml-1 h-7 w-7">
          <AvatarImage src={user?.avatar || undefined} alt="" />
          <AvatarFallback className="bg-brand text-sm font-semibold text-white" aria-hidden="true">
            {name?.charAt(0).toUpperCase() || 'U'}
          </AvatarFallback>
        </Avatar>{' '}
        {user ? (
          <span className="min-w-0 flex-1 leading-tight" title={user.email}>
            <span className="sr-only">Account: </span>
            <span className="flex items-baseline gap-1.5">
              <span className="truncate font-semibold text-slate-900">{name}</span>{' '}
              {plan && <span className="shrink-0 text-[13px] text-slate-600">{plan}</span>}
            </span>{' '}
            <span className="block truncate text-[13px] text-slate-600">{user.email}</span>
          </span>
        ) : (
          'Account'
        )}
      </Link>
    </div>
  );
}
