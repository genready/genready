import { useEffect, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useRoute } from 'wouter';
import {
  Globe,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Settings,
  User as UserIcon,
  UserPlus,
  X,
} from 'lucide-react';
import logoImage from '@assets/genready-ai-logo-150px_1764620632963.png';
import { CloudOnly } from '@/components/cloud-only';
import { ReportList } from '@/components/report-list';
import { SidebarDomainsSection } from '@/components/sidebar-domains-section';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { useAddSite } from '@/hooks/use-add-site';
import { useAuth, type User } from '@/hooks/use-auth';
import { getAnalysisReport } from '@/lib/api';
import { reportPathFor, SCANS_PATH, SITES_PATH } from '@/lib/app-paths';
import { hostnameOf } from '@/lib/sidebar-domains';
import { cn } from '@/lib/utils';

interface AnalysisSidebarProps {
  isCollapsed: boolean;
  onToggle: () => void;
  isMobile?: boolean;
  isOpen?: boolean;
  onClose?: () => void;
}

/** The menu beside a public report. The app has its own sidebar (components/app-sidebar). */
export function AnalysisSidebar({
  isCollapsed,
  onToggle,
  isMobile = false,
  isOpen = false,
  onClose,
}: AnalysisSidebarProps) {
  const isDrawer = isMobile && isOpen;
  useEffect(() => {
    if (!isDrawer) return;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = '';
    };
  }, [isDrawer]);

  if (isMobile) {
    if (!isOpen) return null;
    return (
      <>
        <div
          className="fixed inset-0 z-40 bg-black/50 transition-opacity"
          onClick={onClose}
          data-testid="sidebar-backdrop"
        />
        <div
          className="fixed left-0 top-0 z-50 flex h-screen w-72 flex-col bg-white shadow-xl duration-300 animate-in slide-in-from-left"
          onClick={(event) => {
            if ((event.target as Element).closest('a')) onClose?.();
          }}
        >
          <SidebarContent logoTestId="sidebar-logo-mobile">
            <Button
              variant="ghost"
              size="icon"
              onClick={onClose}
              aria-label="Close the menu"
              data-testid="sidebar-close-button"
            >
              <X aria-hidden="true" />
            </Button>
          </SidebarContent>
        </div>
      </>
    );
  }

  return (
    <div
      className={cn(
        'sticky top-0 flex h-screen flex-col overflow-hidden border-r border-slate-200 bg-white transition-all duration-300 ease-in-out',
        isCollapsed ? 'w-14 items-center' : 'w-72 shadow-sm',
      )}
    >
      {isCollapsed ? (
        <CollapsedContent onToggle={onToggle} />
      ) : (
        <SidebarContent logoTestId="sidebar-logo-expanded">
          <Button
            variant="ghost"
            size="icon"
            onClick={onToggle}
            aria-label="Close sidebar"
            data-testid="sidebar-collapse-button"
          >
            <PanelLeftClose aria-hidden="true" className="!size-6 text-slate-600" />
          </Button>
        </SidebarContent>
      )}
    </div>
  );
}

interface SidebarContentProps {
  logoTestId: string;
  /** The button that closes the menu. */
  children: ReactNode;
}

function SidebarContent({ logoTestId, children }: SidebarContentProps) {
  const jobId = useRoute('/report/:jobId')[1]?.jobId;
  const { isAuthenticated, user } = useAuth();
  return (
    <>
      <div className="flex h-[65px] shrink-0 items-center justify-between border-b border-slate-200 px-3">
        <Link
          href="/"
          className="flex items-center space-x-3 text-lg font-bold text-slate-900 transition-opacity hover:opacity-80"
        >
          <img
            src={logoImage}
            alt=""
            className="h-10 w-10 object-contain"
            data-testid={logoTestId}
          />
          <span>GenReady</span>
        </Link>
        {children}
      </div>
      <div className="shrink-0 border-b border-slate-200 p-3">
        <Button variant="ghost" className="w-full justify-start text-link" asChild>
          <Link href={isAuthenticated ? SCANS_PATH : '/'} data-testid="sidebar-new-analysis">
            <Plus aria-hidden="true" />
            Scan a page
          </Link>
        </Button>
      </div>
      {isAuthenticated && <MySites jobId={jobId} />}
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {/* The list holds the reports of the reader: of the account, or of a visitor's session. */}
        <ReportList hrefOf={(id) => reportPathFor(id, isAuthenticated)} currentId={jobId} />
      </div>
      {user ? (
        <FooterLink
          href="/profile"
          icon={<Avatar user={user} />}
          title={user.name}
          text="Open your profile"
          end={<Settings aria-hidden="true" className="h-4 w-4 text-slate-500" />}
        />
      ) : (
        <CloudOnly>
          <FooterLink
            href="/auth"
            icon={<UserPlus aria-hidden="true" className="h-4 w-4 text-primary" />}
            title="Sign up to save"
            text="Keep reports across devices"
          />
        </CloudOnly>
      )}
    </>
  );
}

function MySites({ jobId }: { jobId: string | undefined }) {
  const { addSite, dialogs } = useAddSite();
  // The report page loads it. This only reads the same cache entry.
  const { data: report } = useQuery({
    queryKey: ['/api/report', jobId],
    queryFn: () => getAnalysisReport(jobId!),
    enabled: false,
  });
  return (
    <>
      <SidebarDomainsSection currentHostname={hostnameOf(report?.url)} onAddDomain={addSite} />
      {dialogs}
    </>
  );
}

interface FooterLinkProps {
  href: string;
  icon: ReactNode;
  title: string;
  text: string;
  end?: ReactNode;
}

function FooterLink({ href, icon, title, text, end }: FooterLinkProps) {
  return (
    <div className="shrink-0 border-t border-slate-200 p-3">
      <Link
        href={href}
        data-button=""
        className="flex items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 transition-colors hover:bg-slate-100"
      >
        <span className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-blue-50">
          {icon}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold text-slate-900">{title}</span>
          <span className="block text-xs text-slate-600">{text}</span>
        </span>
        {end}
      </Link>
    </div>
  );
}

function Avatar({ user }: { user: User }) {
  if (user.avatar) return <img src={user.avatar} alt="" className="h-full w-full object-cover" />;
  return <UserIcon aria-hidden="true" className="h-4 w-4 text-primary" />;
}

function CollapsedContent({ onToggle }: { onToggle: () => void }) {
  const { isAuthenticated } = useAuth();
  const entry =
    'flex h-10 w-10 items-center justify-center rounded-lg text-slate-600 transition-colors hover:bg-slate-100';
  return (
    <TooltipProvider delayDuration={0}>
      <div className="flex w-full flex-col items-center gap-1 py-3">
        <WithTooltip text="Open sidebar">
          <button
            type="button"
            className={cn(entry, 'group mb-2')}
            onClick={onToggle}
            aria-label="Open sidebar"
            data-testid="sidebar-expand-button"
          >
            <img
              src={logoImage}
              alt=""
              className="h-8 w-8 object-contain group-hover:hidden"
              data-testid="sidebar-logo-collapsed"
            />
            <PanelLeftOpen aria-hidden="true" className="hidden h-6 w-6 group-hover:block" />
          </button>
        </WithTooltip>
        <WithTooltip text="Scan a page">
          <Link
            href={isAuthenticated ? SCANS_PATH : '/'}
            data-button=""
            aria-label="Scan a page"
            className={entry}
          >
            <Plus aria-hidden="true" className="h-5 w-5" />
          </Link>
        </WithTooltip>
        {isAuthenticated && (
          <WithTooltip text="Sites">
            <Link href={SITES_PATH} data-button="" aria-label="Sites" className={entry}>
              <Globe aria-hidden="true" className="h-5 w-5" />
            </Link>
          </WithTooltip>
        )}
      </div>
    </TooltipProvider>
  );
}

function WithTooltip({ text, children }: { text: string; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="right">{text}</TooltipContent>
    </Tooltip>
  );
}
