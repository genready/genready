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
import { DomainPicker } from '@/components/domain-picker';
import { SignupPromptDialog } from '@/components/signup-prompt-dialog';
import {
  User,
  LogOut,
  Shield,
  Menu,
  BookOpen,
  PanelLeftOpen,
  Clock,
  ArrowUp,
} from 'lucide-react';
import { useUsage } from '@/hooks/use-usage';
import { getScanCounterState } from '@/lib/scan-counter-text';
import { NextScanCountdown } from '@/components/next-scan-countdown';
import { useState } from 'react';
import { PLANS } from '@shared/plans';
import { useUpgradeNudgeEnabled } from '@/hooks/use-upgrade-nudge';
import { shouldShowUpgradeNudge } from '@/lib/upgrade-nudge';
import logoImage from '@assets/genready-ai-logo-150px_1764620632963.png';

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
  const { user, isAuthenticated, isAdmin, hasCmsAccess } = useAuth();
  const logout = useLogout();
  const { data: usage } = useUsage();
  const upgradeNudgeEnabled = useUpgradeNudgeEnabled();
  const showUpgrade = shouldShowUpgradeNudge({
    upgradeNudgeEnabled,
    isAuthenticated,
    plan: usage?.plan,
  });
  const [showSignupPrompt, setShowSignupPrompt] = useState(false);
  const freeScansQuota = PLANS.free.reportsPerMonth ?? 5;

  const handleLogout = () => {
    logout.mutate();
  };

  return (
    <header>
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-16 relative">
          {/* Mobile: sidebar toggle on the left */}
          <div className="flex md:hidden items-center">
            {showMobileMenuButton ? (
              <Button
                variant="ghost"
                onClick={onMobileMenuClick}
                className="shrink-0 p-1 h-auto w-auto"
                data-testid="mobile-menu-button"
              >
                <PanelLeftOpen className="!h-8 !w-8" />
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
                <h1 className="text-xl font-bold text-slate-900">Gen Ready</h1>
              </Link>
            )}

            {/* Main Navigation */}
            <nav className="hidden md:flex items-center space-x-6">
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
                  location === '/pricing' ? 'text-blue-600' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Pricing
              </Link>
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
              {isAuthenticated && <DomainPicker />}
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
            {usage &&
              usage.plan !== 'anonymous' &&
              !usage.isUnlimited &&
              location.startsWith('/report/') &&
              (() => {
                const state = getScanCounterState(usage);
                if (state.kind === 'free-daily-used') {
                  return (
                    <Link
                      href="/pricing"
                      className="text-sm font-medium text-amber-600 hover:text-amber-700 transition-colors"
                      data-testid="scans-left-indicator"
                    >
                      <NextScanCountdown resetAt={usage.nextResetAt} />
                    </Link>
                  );
                }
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
              location.startsWith('/report/') && (
                <button
                  type="button"
                  onClick={() => setShowSignupPrompt(true)}
                  className="text-sm font-medium text-blue-600 hover:text-blue-700 transition-colors"
                  data-testid="scans-left-indicator-anon"
                >
                  Get {freeScansQuota} more free scans
                </button>
              )}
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
            {isAuthenticated ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" className="relative h-8 w-8 rounded-full">
                    <Avatar className="h-8 w-8">
                      <AvatarImage src={user?.avatar || undefined} alt={user?.name} />
                      <AvatarFallback>{user?.name?.charAt(0)?.toUpperCase() || 'U'}</AvatarFallback>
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
                      <Badge variant="outline" className="w-fit">
                        {user?.role}
                      </Badge>
                    </div>
                  </div>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onClick={() => (window.location.href = '/profile')}
                    data-testid="dropdown-profile"
                  >
                    <User className="mr-2 h-4 w-4" />
                    <span>Profile</span>
                  </DropdownMenuItem>
                  {hasCmsAccess && (
                    <DropdownMenuItem
                      onClick={() => (window.location.href = '/admin')}
                      data-testid="dropdown-admin"
                    >
                      <Shield className="mr-2 h-4 w-4" />
                      <span>{isAdmin ? 'Admin Panel' : 'Content Management'}</span>
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem onClick={() => (window.location.href = '/scheduled-scans')}>
                    <Clock className="mr-2 h-4 w-4" />
                    <span>Scheduled scans</span>
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onClick={handleLogout}
                    disabled={logout.isPending}
                    data-testid="dropdown-logout"
                  >
                    <LogOut className="mr-2 h-4 w-4" />
                    <span>Sign out</span>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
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
                {showUpgrade && (
                  <>
                    <DropdownMenuItem onClick={() => (window.location.href = '/pricing')}>
                      <span className="flex items-center gap-1 text-sm font-semibold text-blue-600">
                        <ArrowUp className="h-4 w-4" />
                        Upgrade
                      </span>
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
                        <DropdownMenuItem onClick={() => (window.location.href = '/pricing')}>
                          <span
                            className={`text-sm font-medium ${
                              state.kind === 'free-daily-used'
                                ? 'text-amber-600'
                                : state.warning
                                  ? 'text-red-600'
                                  : 'text-slate-600'
                            }`}
                          >
                            {state.kind === 'free-daily-used' ? (
                              <NextScanCountdown resetAt={usage.nextResetAt} />
                            ) : (
                              state.label
                            )}
                          </span>
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                      </>
                    );
                  })()}
                {usage &&
                  usage.plan === 'anonymous' &&
                  usage.used > 0 &&
                  location.startsWith('/report/') && (
                    <>
                      <DropdownMenuItem onClick={() => setShowSignupPrompt(true)}>
                        <span className="text-sm font-medium text-blue-600">
                          Get {freeScansQuota} more free scans
                        </span>
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                    </>
                  )}

                {/* Nav links */}
                <DropdownMenuItem onClick={() => (window.location.href = '/blog')}>
                  Blog
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => (window.location.href = '/pricing')}>
                  Pricing
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => (window.location.href = '/docs/api')}>
                  Docs
                </DropdownMenuItem>
                {isAuthenticated && (
                  <DropdownMenuItem onClick={() => (window.location.href = '/domains')}>
                    Domains
                  </DropdownMenuItem>
                )}
                {hasCmsAccess && (
                  <DropdownMenuItem onClick={() => (window.location.href = '/admin')}>
                    {isAdmin ? 'Admin' : 'Content'}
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
                    <DropdownMenuItem onClick={() => (window.location.href = '/profile')}>
                      Profile
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => (window.location.href = '/scheduled-scans')}>
                      Scheduled scans
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={handleLogout} disabled={logout.isPending}>
                      Sign out
                    </DropdownMenuItem>
                  </>
                ) : (
                  <DropdownMenuItem
                    onClick={() => (window.location.href = '/auth/login')}
                    className="text-blue-600 font-semibold focus:text-blue-600"
                  >
                    Sign in
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </div>
      <SignupPromptDialog open={showSignupPrompt} onOpenChange={setShowSignupPrompt} />
    </header>
  );
}
