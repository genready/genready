import { useRef } from 'react';
import { Link } from 'wouter';
import { Check, ChevronDown, Globe, Plus } from 'lucide-react';
import { ScoreBadge } from '@/components/score-badge';
import { Button } from '@/components/ui/button';
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu';
import type { AppMenu } from '@/hooks/use-app-menu';
import { openSitePart } from '@/lib/app-nav';
import { sitePath, SITES_PATH } from '@/lib/app-paths';
import { cn } from '@/lib/utils';
import { menuItemClass, SidebarMenu } from './sidebar-row';

interface SiteMenuProps {
  menu: AppMenu;
  onAddSite: () => void;
}

/** The open site, and the way to the same part of another site. */
export function SiteMenu({ menu, onAddSite }: SiteMenuProps) {
  const { location, sites, sitesFailed, site, hiddenParts } = menu;
  const isLoading = !sites && !sitesFailed;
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
          aria-busy={isLoading}
          data-testid="site-picker"
        >
          <Globe aria-hidden="true" />
          <span className="sr-only">Site: </span>
          <span className="truncate">{site?.hostname ?? (isLoading ? '' : 'Choose a site')}</span>
          <ChevronDown aria-hidden="true" className="ml-auto" />
        </Button>
      }
    >
      {/* Only the sites scroll: the two actions stay in view with 50 sites too. */}
      <div className="min-h-0 overflow-y-auto">
        {sites?.map(({ id, hostname, latestScore }) => (
          <DropdownMenuItem key={id} asChild className={menuItemClass}>
            <Link
              href={sitePath(id, part)}
              data-button=""
              aria-current={id === site?.id ? 'true' : undefined}
            >
              <ScoreBadge value={latestScore} />{' '}
              <span className="min-w-0 break-words">{hostname}</span>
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
