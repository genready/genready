import { forwardRef, type ComponentPropsWithoutRef, type ReactNode } from 'react';
import { Link } from 'wouter';
import { cloudPage } from '@shared/selfHostPages';
import { selfHost } from '@/lib/self-host';

/**
 * Shows its children only in GenReady Cloud. This is the one place that decides
 * if a text about plans, prices, an upgrade or a free account shows. A
 * self-hosted copy has none of these, so every such text goes inside it.
 * cloud-texts.test.ts finds a text that does not.
 */
export function CloudOnly({ children }: { children: ReactNode }) {
  return selfHost() ? null : <>{children}</>;
}

type CloudPageLinkProps = Omit<ComponentPropsWithoutRef<'a'>, 'href'> & { href: string };

/**
 * A link to one of our pages. For a page that only the cloud has, a self-hosted
 * copy opens genready.ai in a new tab.
 */
export const CloudPageLink = forwardRef<HTMLAnchorElement, CloudPageLinkProps>(
  function CloudPageLink({ href, ...props }, ref) {
    const target = cloudPage(href);
    if (target === href) return <Link ref={ref} href={href} {...props} />;
    return <a ref={ref} href={target} target="_blank" rel="noopener noreferrer" {...props} />;
  },
);
