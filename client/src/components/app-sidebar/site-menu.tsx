import { useRef } from 'react';
import { Link } from 'wouter';
import { Check, ChevronDown, Globe, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu';
import type { AppMenu } from '@/hooks/use-app-menu';
import { openSitePart } from '@/lib/app-nav';
import { sitePath, SITES_PATH } from '@/lib/app-paths';
import { getScoreColor } from '@/lib/score-color';
import { cn } from '@/lib/utils';
import { menuItemClass, SidebarMenu } from './sidebar-row';

function Score({ value }: { value: number | null | undefined }) {
  const badge = 'min-w-8 shrink-0 rounded-md px-1.5 text-center text-xs font-semibold tabular-nums';
  if (value == null) {
    return (
      <span className={cn(badge, 'bg-slate-100 text-slate-600')}>
        <span className="sr-only">No score</span>
        <span aria-hidden="true">-</span>
      </span>
    );
  }
  return <span className={cn(badge, getScoreColor(value))}>{value}</span>;
}

interface SiteMenuProps {
  menu: AppMenu;
  onAddSite: () => void;
}

/** The open site, and the way to the same part of another site. */
export function SiteMenu({ menu, onAddSite }: SiteMenuProps) {
  const { location, sites, site, hiddenParts } = menu;
  const part = openSitePart(location, hiddenParts);
  const wantsNewSite = useRef(false);

  function afterClose() {
    if (!wantsNewSite.current) return;
    wantsNewSite.current = false;
    onAddSite();
  }

  return (
    <SidebarMenu
      side="bottom"
      onClosed={afterClose}
      trigger={
        <Button
          variant="outline"
          className="mb-2 h-11 w-full shrink-0 justify-start bg-white px-2.5 text-[15px] font-semibold text-slate-900 md:h-10"
          aria-busy={!sites}
          data-testid="site-picker"
        >
          <Globe aria-hidden="true" />
          <span className="sr-only">Site: </span>
          <span className="truncate">{site?.hostname ?? (sites ? 'Choose a site' : '')}</span>
          <ChevronDown aria-hidden="true" className="ml-auto" />
        </Button>
      }
    >
      {/* Only the sites scroll: the two actions stay in view with 50 sites too. */}
      <div className="min-h-0 overflow-y-auto">
        {sites?.map(({ id, hostname, latestScore }) => (
          <DropdownMenuItem key={id} asChild className={menuItemClass}>
            <Link href={sitePath(id, part)} data-button="">
              <Score value={latestScore} /> <span className="min-w-0 break-words">{hostname}</span>
              {id === site?.id && (
                <Check aria-hidden="true" className="ml-auto h-4 w-4 shrink-0 text-link" />
              )}
            </Link>
          </DropdownMenuItem>
        ))}
      </div>
      <DropdownMenuSeparator />
      <DropdownMenuItem asChild className={cn(menuItemClass, 'shrink-0')}>
        <Link href={SITES_PATH} data-button="">
          <Globe aria-hidden="true" className="h-4 w-4 shrink-0" />
          All sites
        </Link>
      </DropdownMenuItem>
      <DropdownMenuItem
        className={cn(menuItemClass, 'shrink-0')}
        onSelect={() => {
          // The dialog opens when the menu is gone. This entry could not take the focus back.
          wantsNewSite.current = true;
        }}
      >
        <Plus aria-hidden="true" className="h-4 w-4 shrink-0" />
        Add a site
      </DropdownMenuItem>
    </SidebarMenu>
  );
}
