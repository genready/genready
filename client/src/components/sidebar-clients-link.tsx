import { Briefcase } from 'lucide-react';
import { Link } from 'wouter';
import type { AccountView } from '@shared/ee/agency';
import { showTeamLink } from '@/ee/lib/account-nav';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

interface SidebarClientsLinkProps {
  account: AccountView | null | undefined;
  /** `icon` for the collapsed sidebar (needs a TooltipProvider), `row` for the open one. */
  variant: 'icon' | 'row';
  onNavigate?: () => void;
}

/**
 * "Clients" in the sidebar. The `~/` prefix escapes the /dashboard nest base: inside it a
 * plain /clients would open /dashboard/clients, which has no page.
 *
 * Shown for the roles and plans that see Team in the account menu.
 */
export function SidebarClientsLink({ account, variant, onNavigate }: SidebarClientsLinkProps) {
  if (!showTeamLink(account)) return null;

  if (variant === 'row') {
    return (
      <div className="p-3 border-b border-slate-200">
        <Link
          href="~/clients"
          onClick={onNavigate}
          className="flex items-center gap-2 h-9 px-2 rounded-md text-sm font-medium text-slate-700 hover:text-slate-900 hover:bg-slate-50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-300"
          data-testid="sidebar-clients"
        >
          <Briefcase className="h-4 w-4 text-slate-500" />
          Clients
        </Link>
      </div>
    );
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Link href="~/clients" aria-label="Clients">
          <div
            className="p-2 rounded-lg cursor-pointer transition-colors hover:bg-slate-100"
            data-testid="sidebar-clients-collapsed"
          >
            <Briefcase className="h-5 w-5 text-slate-600" />
          </div>
        </Link>
      </TooltipTrigger>
      <TooltipContent side="right">
        <p>Clients</p>
      </TooltipContent>
    </Tooltip>
  );
}
