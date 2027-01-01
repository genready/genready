import { useEffect, useLayoutEffect, useRef, useState, type JSX, type ReactNode } from 'react';
import { Link, useLocation } from 'wouter';
import {
  ArrowLeft,
  BookOpen,
  Bot,
  ChartLine,
  LogOut,
  Menu,
  MessageSquareText,
  RefreshCw,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { AppPage } from '@/components/app-page';
import { ResizableSidebar } from '@/components/app-sidebar/resizable-sidebar';
import { rowClass } from '@/components/app-sidebar/sidebar-row';
import { SelfHostFooter } from '@/components/self-host-footer';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { useAuth, useLogout } from '@/hooks/use-auth';
import { useIsMobile } from '@/hooks/use-mobile';
import { adminPath, adminSections, type AdminSectionId } from '@/lib/admin-nav';
import { selfHost } from '@/lib/self-host';
import { cn } from '@/lib/utils';

const ICONS: Record<AdminSectionId, LucideIcon> = {
  'ai-settings': Bot,
  'ai-prompts': MessageSquareText,
  articles: BookOpen,
  users: Users,
  analytics: ChartLine,
  resets: RefreshCw,
};

const iconClass = 'h-[18px] w-[18px] shrink-0';

function AdminSidebar({ section }: { section: AdminSectionId }) {
  const { user, isAdmin } = useAuth();
  const logout = useLogout();
  return (
    <nav aria-label="Admin" className="flex h-full min-h-0 flex-col bg-white px-3 pb-3 pt-2">
      <p className="flex h-11 shrink-0 items-center px-2.5 text-lg font-bold text-slate-900">
        Admin panel
      </p>
      <ul className="min-h-0 flex-1 overflow-y-auto pb-2">
        {adminSections(isAdmin).map(({ id, label }) => {
          const Icon = ICONS[id];
          return (
            <li key={id}>
              <Link
                href={adminPath(id)}
                data-button=""
                aria-current={id === section ? 'page' : undefined}
                className={rowClass}
              >
                <Icon aria-hidden="true" className={iconClass} />
                <span className="truncate">{label}</span>
              </Link>
            </li>
          );
        })}
      </ul>
      <div className="shrink-0 border-t border-slate-200 pt-2">
        <p className="truncate px-2.5 py-1 text-sm text-slate-600" title={user?.name}>
          {user?.name}, {user?.role}
        </p>
        <Link href="/dashboard" data-button="" className={rowClass}>
          <ArrowLeft aria-hidden="true" className={iconClass} />
          Back to the app
        </Link>
        <button
          type="button"
          className={cn(rowClass, 'disabled:opacity-50')}
          onClick={() => logout.mutate()}
          disabled={logout.isPending}
        >
          <LogOut aria-hidden="true" className={iconClass} />
          Sign out
        </button>
      </div>
    </nav>
  );
}

/** The sidebar of a phone: a drawer behind the Menu button, as in the app. */
function PhoneBar({ section, title }: { section: AdminSectionId; title: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex h-14 shrink-0 items-center gap-2 border-b border-slate-200 bg-white px-2">
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger asChild>
          <Button variant="ghost" className="px-3 text-base font-semibold text-slate-900">
            <Menu aria-hidden="true" />
            Menu
          </Button>
        </DialogTrigger>
        <DialogContent
          side="left"
          aria-describedby={undefined}
          onClick={(event) => {
            if ((event.target as Element).closest('a')) setOpen(false);
          }}
        >
          <DialogTitle className="sr-only">Menu</DialogTitle>
          <AdminSidebar section={section} />
        </DialogContent>
      </Dialog>
      <span className="min-w-0 truncate text-sm text-slate-600">{title}</span>
    </div>
  );
}

interface AdminLayoutProps {
  section: AdminSectionId;
  children: ReactNode;
}

/** The frame of the admin panel: the sections on the left, the open one beside them. */
export function AdminLayout({ section, children }: AdminLayoutProps): JSX.Element {
  const { isAdmin } = useAuth();
  const isMobile = useIsMobile();
  const [location] = useLocation();
  const main = useRef<HTMLElement>(null);
  const title = adminSections(isAdmin).find(({ id }) => id === section)?.label ?? '';

  // The scroll box stays from section to section.
  useLayoutEffect(() => {
    if (main.current) main.current.scrollTop = 0;
  }, [location]);

  useEffect(() => {
    const before = document.title;
    document.title = `${title} - Admin - GenReady`;
    return () => {
      document.title = before;
    };
  }, [title]);

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-gray-50 md:flex-row">
      {isMobile ? (
        <PhoneBar section={section} title={title} />
      ) : (
        <ResizableSidebar>
          <AdminSidebar section={section} />
        </ResizableSidebar>
      )}
      {/* `relative`: see layouts/dashboard-layout.tsx. */}
      <main ref={main} className="relative min-h-0 min-w-0 flex-1 overflow-y-auto">
        <div className="flex min-h-full flex-col">
          <AppPage title={title}>{children}</AppPage>
          {selfHost() && <SelfHostFooter />}
        </div>
      </main>
    </div>
  );
}
