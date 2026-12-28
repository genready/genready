import type { ReactNode } from 'react';
import { useState } from 'react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

/** One entry of the sidebar. 44 px on a phone, so a finger hits it. */
export const rowClass =
  'flex h-11 w-full shrink-0 items-center gap-3 rounded-lg px-2.5 text-left text-[15px] font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-[current=page]:bg-blue-50 aria-[current=page]:font-semibold aria-[current=page]:text-link md:h-10';

/** One entry of a menu that the sidebar opens. */
export const menuItemClass =
  'min-h-11 cursor-pointer gap-2.5 text-[15px] text-slate-700 md:min-h-10';

interface SidebarMenuProps {
  /** One button. It opens the menu. */
  trigger: ReactNode;
  side: 'top' | 'bottom';
  children: ReactNode;
  /** Called when the menu is gone, before the focus returns to the button. */
  onClosed?: () => void;
}

/**
 * A menu of the sidebar, on the page and in the drawer. The drawer is a dialog
 * with its own copy of the Radix layers, so the two do not know each other: the
 * menu stays inside the dialog (its focus trap), locks nothing (a lock could
 * stay when both close at once), and closes itself with Escape.
 */
export function SidebarMenu({ trigger, side, children, onClosed }: SidebarMenuProps) {
  const [open, setOpen] = useState(false);
  const [button, setButton] = useState<HTMLButtonElement | null>(null);
  return (
    <DropdownMenu open={open} onOpenChange={setOpen} modal={false}>
      <DropdownMenuTrigger asChild ref={setButton}>
        {trigger}
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side={side}
        align="start"
        collisionPadding={8}
        container={button?.closest<HTMLElement>('[role="dialog"]')}
        onEscapeKeyDown={() => setOpen(false)}
        onCloseAutoFocus={onClosed}
        className="flex max-h-[var(--radix-dropdown-menu-content-available-height)] w-[var(--radix-dropdown-menu-trigger-width)] min-w-[260px] flex-col p-1.5"
      >
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
