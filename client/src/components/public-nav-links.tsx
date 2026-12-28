import { forwardRef } from 'react';
import { ChevronDown } from 'lucide-react';
import { Link } from 'wouter';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  docsLink,
  isCurrent,
  MAIN_LINKS,
  PRODUCT_LINKS,
  shownLinks,
  type NavLink,
} from '@/lib/public-nav';
import { cn } from '@/lib/utils';

const OPEN = 'text-primary';
const CLOSED = 'text-slate-600 hover:text-slate-900';

interface PublicNavLinkProps {
  link: NavLink;
  location: string;
  className?: string;
}

/**
 * One link of the desktop row or of a menu. The open page has the blue of a link.
 * A menu needs the ref to move the focus with the arrow keys.
 */
export const PublicNavLink = forwardRef<HTMLAnchorElement, PublicNavLinkProps>(
  ({ link, location, className, ...props }, ref) => {
    const current = isCurrent(link, location);
    return (
      <Link
        {...props}
        ref={ref}
        href={link.href}
        aria-current={current ? 'page' : undefined}
        className={cn(
          'whitespace-nowrap font-medium transition-colors',
          current ? OPEN : CLOSED,
          className,
        )}
      >
        {link.label}
      </Link>
    );
  },
);
PublicNavLink.displayName = 'PublicNavLink';

function ProductMenu({ links, location }: { links: NavLink[]; location: string }) {
  const current = links.some((link) => isCurrent(link, location));
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          className={cn('-mx-3 gap-1 px-3 text-base', current ? OPEN : CLOSED)}
          data-testid="product-menu-button"
        >
          Product
          <ChevronDown aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-64" align="start">
        {links.map((link) => (
          <DropdownMenuItem key={link.href} asChild className="cursor-pointer">
            <PublicNavLink link={link} location={location} className="min-h-10" />
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The links of the public header on a wide screen. */
export function PublicNavLinks({ location }: { location: string }) {
  const product = shownLinks(PRODUCT_LINKS);
  return (
    <>
      {product.length > 0 && <ProductMenu links={product} location={location} />}
      {[...shownLinks(MAIN_LINKS), docsLink()].map((link) => (
        <PublicNavLink key={link.href} link={link} location={location} />
      ))}
    </>
  );
}
