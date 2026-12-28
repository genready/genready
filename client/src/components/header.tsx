import { Link, useLocation } from 'wouter';
import { useAuth, useLogout } from '@/hooks/use-auth';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { PublicNavLink, PublicNavLinks } from '@/components/public-nav-links';
import { LoginButtons } from '@/components/login-buttons';
import { SignupPromptDialog } from '@/components/signup-prompt-dialog';
import {
  User,
  LogOut,
  Shield,
  Menu,
  PanelLeftOpen,
  Clock,
  ArrowUp,
  LayoutDashboard,
  CreditCard,
  KeyRound,
  Users,
  Briefcase,
  type LucideIcon,
} from 'lucide-react';
import { useUsage, type UsageData } from '@/hooks/use-usage';
import { getScanCounterState, type ScanCounterState } from '@/lib/scan-counter-text';
import { docsLink, MAIN_LINKS, PRODUCT_LINKS, shownLinks } from '@/lib/public-nav';
import { Fragment, useRef, useState } from 'react';
import { useUpgradeNudgeEnabled } from '@/hooks/use-upgrade-nudge';
import { shouldShowUpgradeNudge } from '@/lib/upgrade-nudge';
import { getPlanLabel } from '@shared/plans';
import type { AccountView } from '@shared/ee/agency';
import { showBillingLink, showTeamLink } from '@/ee/lib/account-nav';
import logoImage from '@assets/genready-ai-logo-150px_1764620632963.png';
import { cn } from '@/lib/utils';
import { CloudOnly } from '@/components/cloud-only';
import { isHiddenPage } from '@shared/selfHostPages';

interface AccountLink {
  href: string;
  label: string;
  icon: LucideIcon;
  testId?: string;
}

/** Account menu destinations, shared by the desktop avatar menu and the mobile menu. */
const ACCOUNT_LINKS: AccountLink[] = [
  { href: '/dashboard', label: 'Open app', icon: LayoutDashboard, testId: 'dropdown-dashboard' },
  { href: '/profile/account', label: 'Account', icon: User, testId: 'dropdown-profile' },
  { href: '/profile/billing', label: 'Billing', icon: CreditCard, testId: 'dropdown-billing' },
  { href: '/scheduled-scans', label: 'Scheduled scans', icon: Clock },
  { href: '/api-keys', label: 'API keys', icon: KeyRound },
];

const TEAM_LINK: AccountLink = { href: '/settings/team', label: 'Team', icon: Users };
/** A client user has the portal only: no app page, no plan, no billing. */
const PORTAL_LINK: AccountLink = {
  href: '/client',
  label: 'Portal',
  icon: LayoutDashboard,
  testId: 'dropdown-portal',
};
const CLIENTS_LINK: AccountLink = { href: '/clients', label: 'Clients', icon: Briefcase };

/** The account menu for a role: no Billing for a member, Team on an Agency plan. */
function accountLinksFor(account: AccountView | null): AccountLink[] {
  if (account?.role === 'client') return [PORTAL_LINK];
  const links = ACCOUNT_LINKS.filter(
    ({ href }) => !isHiddenPage(href) && (href !== '/profile/billing' || showBillingLink(account)),
  );
  if (!showTeamLink(account)) return links;
  const at = links.findIndex(({ href }) => href === '/scheduled-scans');
  return [...links.slice(0, at), TEAM_LINK, CLIENTS_LINK, ...links.slice(at)];
}

interface HeaderProps {
  hideLogo?: boolean;
  showMobileMenuButton?: boolean;
  onMobileMenuClick?: () => void;
}

interface ScanCounter extends ScanCounterState {
  /** A visitor without an account gets the sign-up prompt, not the prices. */
  isAnonymous: boolean;
}

/** The scans that are left today. Only a report page shows it. */
function scanCounterFor(usage: UsageData | undefined, location: string): ScanCounter | null {
  if (!usage || !location.startsWith('/report/')) return null;
  const isAnonymous = usage.plan === 'anonymous';
  if (isAnonymous ? usage.used === 0 : usage.isUnlimited) return null;
  return { ...getScanCounterState(usage), isAnonymous };
}

type HeaderUser = ReturnType<typeof useAuth>['user'];

interface AccountMenuItemsProps {
  user: HeaderUser;
  plan?: string;
  links: AccountLink[];
  onLogout: () => void;
  isLoggingOut: boolean;
  itemClassName?: string;
}

/** Who is signed in, the account pages and Sign out: the avatar menu and the end of the phone menu. */
function AccountMenuItems({
  user,
  plan,
  links,
  onLogout,
  isLoggingOut,
  itemClassName,
}: AccountMenuItemsProps) {
  return (
    <>
      <div className="flex flex-col space-y-1 p-2 leading-none">
        <p className="font-medium">{user?.name}</p>
        <p className="w-[200px] truncate text-sm text-muted-foreground">{user?.email}</p>
        <CloudOnly>
          {plan && (
            <Badge variant="outline" className="w-fit" data-testid="account-menu-plan">
              {getPlanLabel(plan)}
            </Badge>
          )}
        </CloudOnly>
      </div>
      <DropdownMenuSeparator />
      {links.map(({ href, label, icon: Icon, testId }) => (
        <DropdownMenuItem key={href} asChild className={cn('cursor-pointer', itemClassName)}>
          <Link href={href} data-testid={testId} className="text-slate-700">
            <Icon className="mr-2 h-4 w-4" aria-hidden="true" />
            <span>{label}</span>
          </Link>
        </DropdownMenuItem>
      ))}
      <DropdownMenuSeparator />
      <DropdownMenuItem
        onClick={onLogout}
        disabled={isLoggingOut}
        className={itemClassName}
        data-testid="dropdown-logout"
      >
        <LogOut className="mr-2 h-4 w-4" aria-hidden="true" />
        <span>Sign out</span>
      </DropdownMenuItem>
    </>
  );
}

/** From which width the row of links shows. Beside the sidebar of a report it fits later. */
const ROW = {
  page: { shown: 'hidden lg:flex', menu: 'flex lg:hidden' },
  besideSidebar: { shown: 'hidden xl:flex', menu: 'flex xl:hidden' },
};

/** A row of the phone menu: 44 px high, so a finger hits it. The row sets its own color. */
const PHONE_ITEM = 'min-h-11 cursor-pointer text-base aria-[current=page]:font-semibold';

export function Header({
  hideLogo = false,
  showMobileMenuButton = false,
  onMobileMenuClick,
}: HeaderProps) {
  const [location] = useLocation();
  const { user, isLoading, isAuthenticated, isAdmin, hasCmsAccess, account } = useAuth();
  const isClient = account?.role === 'client';
  const adminLink: AccountLink = {
    href: '/admin',
    label: isAdmin ? 'Admin' : 'Content',
    icon: Shield,
    testId: 'dropdown-admin',
  };
  const accountLinks = [...accountLinksFor(account ?? null), ...(hasCmsAccess ? [adminLink] : [])];
  /** The first link: the app, or the portal for a client user. */
  const home = isClient ? PORTAL_LINK : ACCOUNT_LINKS[0];
  const logout = useLogout();
  // A client user has no plan and no scans of their own: no counter, plan or upgrade,
  // and no usage request (it would answer 403). The request waits for the
  // account probe, so a client user's first render sends none either.
  const { data: usageData } = useUsage({ enabled: !isLoading && !isClient });
  const usage = isClient ? undefined : usageData;
  const counter = scanCounterFor(usage, location);
  const upgradeNudgeEnabled = useUpgradeNudgeEnabled();
  const showUpgrade = shouldShowUpgradeNudge({
    upgradeNudgeEnabled,
    isAuthenticated,
    plan: usage?.plan,
  });
  const [showSignupPrompt, setShowSignupPrompt] = useState(false);
  // An open menu locks the page. A prompt that opens before the menu is gone
  // keeps that lock for ever, so the menu opens it after it has closed.
  const promptAfterMenu = useRef(false);
  const accountItems = {
    user,
    plan: usage?.plan,
    onLogout: () => logout.mutate(),
    isLoggingOut: logout.isPending,
  };
  const productLinks = shownLinks(PRODUCT_LINKS);
  const row = hideLogo ? ROW.besideSidebar : ROW.page;

  return (
    <header>
      <div className="mx-auto max-w-page px-4 sm:px-6 lg:px-8">
        <div className="flex h-16 items-center justify-between gap-4">
          <div className="flex items-center gap-3 lg:gap-6">
            {showMobileMenuButton && (
              <Button
                variant="ghost"
                onClick={onMobileMenuClick}
                className="-ml-2 h-11 w-11 shrink-0 p-0 md:hidden"
                aria-label="Open the list of reports"
                data-testid="mobile-menu-button"
              >
                <PanelLeftOpen className="!h-6 !w-6" aria-hidden="true" />
              </Button>
            )}
            {!hideLogo && (
              <Link
                href="/"
                data-button=""
                className="flex items-center gap-3 transition-opacity hover:opacity-80"
              >
                <img
                  src={logoImage}
                  alt=""
                  width={40}
                  height={40}
                  className="h-10 w-10 object-contain"
                  data-testid="img-logo"
                />
                <span className="text-xl font-bold text-slate-900">GenReady</span>
              </Link>
            )}
            <nav aria-label="Main" className={cn('items-center gap-6', row.shown)}>
              <PublicNavLinks location={location} />
            </nav>
          </div>

          <div className="flex items-center gap-3">
            {/* From a tablet up, the counter has room beside the Menu button too. */}
            <CloudOnly>
              {counter &&
                (counter.isAnonymous ? (
                  <button
                    type="button"
                    onClick={() => setShowSignupPrompt(true)}
                    className={`hidden whitespace-nowrap text-sm font-medium transition-colors md:block ${
                      counter.warning
                        ? 'text-red-600 hover:text-red-700'
                        : 'text-blue-600 hover:text-blue-700'
                    }`}
                    data-testid="scans-left-indicator-anon"
                  >
                    {counter.label}
                  </button>
                ) : (
                  <Link
                    href="/pricing"
                    className={`hidden whitespace-nowrap text-sm font-medium transition-colors md:block ${
                      counter.warning
                        ? 'text-red-600 hover:text-red-700'
                        : 'text-slate-500 hover:text-slate-700'
                    }`}
                    data-testid="scans-left-indicator"
                  >
                    {counter.label}
                  </Link>
                ))}
            </CloudOnly>

            {/* A wide screen: Upgrade and the account */}
            <div className={cn('items-center gap-3', row.shown)}>
              <CloudOnly>
                {showUpgrade && (
                  <Button asChild size="sm" data-testid="header-upgrade-pill">
                    <Link href="/pricing">
                      <ArrowUp aria-hidden="true" />
                      Upgrade
                    </Link>
                  </Button>
                )}
              </CloudOnly>
              {isAuthenticated ? (
                <>
                  <Button
                    asChild
                    variant="outline"
                    size="sm"
                    data-testid={isClient ? 'header-portal-button' : 'header-dashboard-button'}
                  >
                    <Link href={home.href}>{home.label}</Link>
                  </Button>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="ghost"
                        className="relative h-10 w-10 rounded-full p-0"
                        aria-label="Open account menu"
                        data-testid="account-menu-button"
                      >
                        <Avatar className="h-8 w-8">
                          <AvatarImage src={user?.avatar || undefined} alt={user?.name} />
                          <AvatarFallback>
                            {user?.name?.charAt(0)?.toUpperCase() || 'U'}
                          </AvatarFallback>
                        </Avatar>
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent className="w-56" align="end" forceMount>
                      <AccountMenuItems {...accountItems} links={accountLinks} />
                    </DropdownMenuContent>
                  </DropdownMenu>
                </>
              ) : (
                <>
                  <LoginButtons />
                  <CloudOnly>
                    <Button asChild variant="outline" size="sm" data-testid="header-scan-button">
                      <a href="/#scan">Scan a page</a>
                    </Button>
                  </CloudOnly>
                </>
              )}
            </div>

            {/* A phone or a tablet: the same links behind one button */}
            <div className={row.menu}>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="outline"
                    className="h-11 text-base"
                    data-testid="public-menu-button"
                  >
                    <Menu aria-hidden="true" />
                    Menu
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  className="max-h-[var(--radix-dropdown-menu-content-available-height)] w-72 overflow-y-auto"
                  align="end"
                  forceMount
                  onCloseAutoFocus={() => {
                    if (!promptAfterMenu.current) return;
                    promptAfterMenu.current = false;
                    setShowSignupPrompt(true);
                  }}
                >
                  {isAuthenticated && (
                    <DropdownMenuItem asChild className={cn(PHONE_ITEM, 'font-semibold')}>
                      <Link href={home.href}>{home.label}</Link>
                    </DropdownMenuItem>
                  )}
                  <CloudOnly>
                    {showUpgrade && (
                      <DropdownMenuItem asChild className={cn(PHONE_ITEM, 'font-semibold')}>
                        <Link href="/pricing">Upgrade</Link>
                      </DropdownMenuItem>
                    )}
                    {counter &&
                      (counter.isAnonymous ? (
                        <DropdownMenuItem
                          className={cn(
                            PHONE_ITEM,
                            'md:hidden',
                            counter.warning ? 'text-red-600' : 'text-link',
                          )}
                          onClick={() => {
                            promptAfterMenu.current = true;
                          }}
                        >
                          {counter.label}
                        </DropdownMenuItem>
                      ) : (
                        <DropdownMenuItem asChild className={cn(PHONE_ITEM, 'md:hidden')}>
                          <Link href="/pricing" className={counter.warning ? 'text-red-600' : ''}>
                            {counter.label}
                          </Link>
                        </DropdownMenuItem>
                      ))}
                  </CloudOnly>
                  {(isAuthenticated || counter) && (
                    <DropdownMenuSeparator className={isAuthenticated ? undefined : 'md:hidden'} />
                  )}

                  {productLinks.length > 0 && (
                    <DropdownMenuLabel className="text-slate-500">Product</DropdownMenuLabel>
                  )}
                  {[...productLinks, ...shownLinks(MAIN_LINKS), docsLink()].map((link, i) => (
                    <Fragment key={link.href}>
                      {i > 0 && i === productLinks.length && <DropdownMenuSeparator />}
                      <DropdownMenuItem asChild className={PHONE_ITEM}>
                        <PublicNavLink link={link} location={location} />
                      </DropdownMenuItem>
                    </Fragment>
                  ))}
                  <DropdownMenuSeparator />

                  {isAuthenticated ? (
                    <AccountMenuItems
                      {...accountItems}
                      // The app (or the portal) already leads the menu.
                      links={accountLinks.filter(({ href }) => href !== home.href)}
                      itemClassName={PHONE_ITEM}
                    />
                  ) : (
                    <>
                      <DropdownMenuItem asChild className={PHONE_ITEM}>
                        <Link href="/auth/login" className="text-slate-700">
                          Sign in
                        </Link>
                      </DropdownMenuItem>
                      <CloudOnly>
                        <DropdownMenuItem asChild className={cn(PHONE_ITEM, 'font-semibold')}>
                          <a href="/#scan">Scan a page</a>
                        </DropdownMenuItem>
                      </CloudOnly>
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>
        </div>
      </div>
      <SignupPromptDialog
        open={showSignupPrompt}
        onOpenChange={setShowSignupPrompt}
        reason="header_signup"
      />
    </header>
  );
}
