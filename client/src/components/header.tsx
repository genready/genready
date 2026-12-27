import { Link, useLocation } from 'wouter';
import { useAuth, useLogout } from '@/hooks/use-auth';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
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
import { useUsage } from '@/hooks/use-usage';
import { getScanCounterState } from '@/lib/scan-counter-text';
import { useState } from 'react';
import { useUpgradeNudgeEnabled } from '@/hooks/use-upgrade-nudge';
import { shouldShowUpgradeNudge } from '@/lib/upgrade-nudge';
import { getPlanLabel } from '@shared/plans';
import type { AccountView } from '@shared/ee/agency';
import { showBillingLink, showTeamLink } from '@/ee/lib/account-nav';
import logoImage from '@assets/genready-ai-logo-150px_1764620632963.png';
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
  { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard, testId: 'dropdown-dashboard' },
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

export function Header({
  hideLogo = false,
  showMobileMenuButton = false,
  onMobileMenuClick,
}: HeaderProps) {
  const [location] = useLocation();
  const { user, isLoading, isAuthenticated, isAdmin, hasCmsAccess, account } = useAuth();
  const accountLinks = accountLinksFor(account ?? null);
  const isClient = account?.role === 'client';
  /** The first link: the dashboard, or the portal for a client user. */
  const home = isClient ? PORTAL_LINK : ACCOUNT_LINKS[0];
  const logout = useLogout();
  // A client user has no plan and no scans of their own: no counter, plan or upgrade,
  // and no usage request (it would answer 403). The request waits for the
  // account probe, so a client user's first render sends none either.
  const { data: usageData } = useUsage({ enabled: !isLoading && !isClient });
  const usage = isClient ? undefined : usageData;
  const upgradeNudgeEnabled = useUpgradeNudgeEnabled();
  const showUpgrade = shouldShowUpgradeNudge({
    upgradeNudgeEnabled,
    isAuthenticated,
    plan: usage?.plan,
  });
  const [showSignupPrompt, setShowSignupPrompt] = useState(false);

  const handleLogout = () => {
    logout.mutate();
  };

  return (
    <header>
      <div className="max-w-page mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-16 relative">
          {/* Mobile: sidebar toggle on the left */}
          <div className="flex md:hidden items-center">
            {showMobileMenuButton ? (
              <Button
                variant="ghost"
                onClick={onMobileMenuClick}
                className="shrink-0 p-1 h-auto w-auto"
                aria-label="Open navigation menu"
                data-testid="mobile-menu-button"
              >
                <PanelLeftOpen className="!h-8 !w-8" aria-hidden="true" />
              </Button>
            ) : (
              <div className="w-10" />
            )}
          </div>

          {/* Mobile: centered logo */}
          {!hideLogo && (
            <Link
              href="/"
              className="md:hidden absolute left-1/2 -translate-x-1/2 flex items-center hover:opacity-80 transition-opacity"
            >
              <img
                src={logoImage}
                alt="Gen Ready AI"
                className="h-10 w-10 object-contain"
                data-testid="img-logo-mobile"
              />
            </Link>
          )}

          {/* Desktop: Logo + Navigation grouped on the left */}
          <div className="hidden md:flex items-center space-x-6">
            {!hideLogo && (
              <Link
                href="/"
                className="flex items-center space-x-3 hover:opacity-80 transition-opacity"
              >
                <img
                  src={logoImage}
                  alt="Gen Ready AI"
                  className="h-10 w-10 object-contain"
                  data-testid="img-logo"
                />
                <span className="text-xl font-bold text-slate-900">Gen Ready</span>
              </Link>
            )}

            {/* Main Navigation */}
            <nav className="hidden md:flex items-center space-x-6">
              <CloudOnly>
                <Link
                  href="/blog"
                  className={`font-medium transition-colors ${
                    location === '/blog' || location.startsWith('/blog/')
                      ? 'text-blue-600'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Blog
                </Link>
                <Link
                  href="/pricing"
                  className={`font-medium transition-colors ${
                    location === '/pricing'
                      ? 'text-blue-600'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Pricing
                </Link>
              </CloudOnly>
              <Link
                href="/docs/api"
                className={`font-medium transition-colors ${
                  location.startsWith('/docs/')
                    ? 'text-blue-600'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Docs
              </Link>
              {hasCmsAccess && (
                <Link
                  href="/admin"
                  className={`font-medium transition-colors ${
                    location === '/admin' ? 'text-blue-600' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {isAdmin ? 'Admin' : 'Content'}
                </Link>
              )}
            </nav>
          </div>

          {/* Desktop: Usage Indicator + User Authentication */}
          <div className="hidden md:flex items-center space-x-6">
            <CloudOnly>
              {usage &&
                usage.plan !== 'anonymous' &&
                !usage.isUnlimited &&
                location.startsWith('/report/') &&
                (() => {
                  const state = getScanCounterState(usage);
                  return (
                    <Link
                      href="/pricing"
                      className={`text-sm font-medium transition-colors ${
                        state.warning
                          ? 'text-red-600 hover:text-red-700'
                          : 'text-slate-500 hover:text-slate-700'
                      }`}
                      data-testid="scans-left-indicator"
                    >
                      {state.label}
                    </Link>
                  );
                })()}
              {usage &&
                usage.plan === 'anonymous' &&
                usage.used > 0 &&
                location.startsWith('/report/') &&
                (() => {
                  const state = getScanCounterState(usage);
                  return (
                    <button
                      type="button"
                      onClick={() => setShowSignupPrompt(true)}
                      className={`text-sm font-medium transition-colors ${
                        state.warning
                          ? 'text-red-600 hover:text-red-700'
                          : 'text-blue-600 hover:text-blue-700'
                      }`}
                      data-testid="scans-left-indicator-anon"
                    >
                      {state.label}
                    </button>
                  );
                })()}
              {showUpgrade && (
                <Link
                  href="/pricing"
                  className="inline-flex items-center gap-1 rounded-full bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 transition-colors"
                  data-testid="header-upgrade-pill"
                >
                  <ArrowUp className="h-3.5 w-3.5" />
                  Upgrade
                </Link>
              )}
            </CloudOnly>
            {isAuthenticated ? (
              <div className="flex items-center gap-3">
                <Button
                  asChild
                  size="sm"
                  data-testid={isClient ? 'header-portal-button' : 'header-dashboard-button'}
                >
                  <Link href={home.href}>
                    <LayoutDashboard className="mr-2 h-4 w-4" aria-hidden="true" />
                    {home.label}
                  </Link>
                </Button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      className="relative h-8 w-8 rounded-full"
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
                    <div className="flex items-center justify-start gap-2 p-2">
                      <div className="flex flex-col space-y-1 leading-none">
                        <p className="font-medium">{user?.name}</p>
                        <p className="w-[200px] truncate text-sm text-muted-foreground">
                          {user?.email}
                        </p>
                        <CloudOnly>
                          {usage?.plan && (
                            <Badge
                              variant="outline"
                              className="w-fit"
                              data-testid="account-menu-plan"
                            >
                              {getPlanLabel(usage.plan)}
                            </Badge>
                          )}
                        </CloudOnly>
                      </div>
                    </div>
                    <DropdownMenuSeparator />
                    {accountLinks.map(({ href, label, icon: Icon, testId }) => (
                      <DropdownMenuItem key={href} asChild className="cursor-pointer">
                        <Link href={href} data-testid={testId}>
                          <Icon className="mr-2 h-4 w-4" aria-hidden="true" />
                          <span>{label}</span>
                        </Link>
                      </DropdownMenuItem>
                    ))}
                    {hasCmsAccess && (
                      <DropdownMenuItem asChild className="cursor-pointer">
                        <Link href="/admin" data-testid="dropdown-admin">
                          <Shield className="mr-2 h-4 w-4" aria-hidden="true" />
                          <span>{isAdmin ? 'Admin Panel' : 'Content Management'}</span>
                        </Link>
                      </DropdownMenuItem>
                    )}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      onClick={handleLogout}
                      disabled={logout.isPending}
                      data-testid="dropdown-logout"
                    >
                      <LogOut className="mr-2 h-4 w-4" aria-hidden="true" />
                      <span>Sign out</span>
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            ) : (
              <LoginButtons />
            )}
          </div>

          {/* Mobile: Hamburger menu */}
          <div className="flex md:hidden">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" className="p-1 h-auto w-auto" aria-label="Open menu">
                  <Menu className="!h-8 !w-8" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent className="w-56" align="end" forceMount>
                {isAuthenticated && (
                  <>
                    <DropdownMenuItem
                      asChild
                      className="cursor-pointer text-blue-600 font-semibold focus:text-blue-600"
                    >
                      <Link href={home.href}>{home.label}</Link>
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                  </>
                )}
                <CloudOnly>
                  {showUpgrade && (
                    <>
                      <DropdownMenuItem asChild className="cursor-pointer">
                        <Link
                          href="/pricing"
                          className="flex items-center gap-1 text-sm font-semibold text-blue-600"
                        >
                          <ArrowUp className="h-4 w-4" />
                          Upgrade
                        </Link>
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                    </>
                  )}
                  {/* Scan counter */}
                  {usage &&
                    usage.plan !== 'anonymous' &&
                    !usage.isUnlimited &&
                    location.startsWith('/report/') &&
                    (() => {
                      const state = getScanCounterState(usage);
                      return (
                        <>
                          <DropdownMenuItem asChild className="cursor-pointer">
                            <Link
                              href="/pricing"
                              className={`text-sm font-medium ${
                                state.warning ? 'text-red-600' : 'text-slate-600'
                              }`}
                            >
                              {state.label}
                            </Link>
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                        </>
                      );
                    })()}
                  {usage &&
                    usage.plan === 'anonymous' &&
                    usage.used > 0 &&
                    location.startsWith('/report/') &&
                    (() => {
                      const state = getScanCounterState(usage);
                      return (
                        <>
                          <DropdownMenuItem onClick={() => setShowSignupPrompt(true)}>
                            <span
                              className={`text-sm font-medium ${
                                state.warning ? 'text-red-600' : 'text-blue-600'
                              }`}
                            >
                              {state.label}
                            </span>
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                        </>
                      );
                    })()}
                </CloudOnly>

                {/* Nav links */}
                <CloudOnly>
                  <DropdownMenuItem asChild className="cursor-pointer">
                    <Link href="/blog">Blog</Link>
                  </DropdownMenuItem>
                  <DropdownMenuItem asChild className="cursor-pointer">
                    <Link href="/pricing">Pricing</Link>
                  </DropdownMenuItem>
                </CloudOnly>
                <DropdownMenuItem asChild className="cursor-pointer">
                  <Link href="/docs/api">Docs</Link>
                </DropdownMenuItem>
                {hasCmsAccess && (
                  <DropdownMenuItem asChild className="cursor-pointer">
                    <Link href="/admin">{isAdmin ? 'Admin' : 'Content'}</Link>
                  </DropdownMenuItem>
                )}

                <DropdownMenuSeparator />

                {/* Auth section */}
                {isAuthenticated ? (
                  <>
                    <div className="flex items-center gap-2 p-2">
                      <Avatar className="h-8 w-8">
                        <AvatarImage src={user?.avatar || undefined} alt={user?.name} />
                        <AvatarFallback>
                          {user?.name?.charAt(0)?.toUpperCase() || 'U'}
                        </AvatarFallback>
                      </Avatar>
                      <div className="flex flex-col leading-none">
                        <p className="text-sm font-medium">{user?.name}</p>
                        <p className="text-xs text-muted-foreground truncate max-w-[180px]">
                          {user?.email}
                        </p>
                      </div>
                    </div>
                    <DropdownMenuSeparator />
                    {/* The dashboard (or the portal) already leads the menu. */}
                    {accountLinks
                      .filter(({ href }) => href !== home.href)
                      .map(({ href, label }) => (
                        <DropdownMenuItem key={href} asChild className="cursor-pointer">
                          <Link href={href}>{label}</Link>
                        </DropdownMenuItem>
                      ))}
                    <DropdownMenuItem onClick={handleLogout} disabled={logout.isPending}>
                      Sign out
                    </DropdownMenuItem>
                  </>
                ) : (
                  <DropdownMenuItem
                    asChild
                    className="cursor-pointer text-blue-600 font-semibold focus:text-blue-600"
                  >
                    <Link href="/auth/login">Sign in</Link>
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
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
