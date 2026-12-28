import { selfHost } from '@/lib/self-host';
import { isHiddenPage } from '@shared/selfHostPages';

/** The links of the public pages. The header, the phone menu and the footer read these lists. */
export interface NavLink {
  href: string;
  label: string;
}

export const PRODUCT_LINKS: readonly NavLink[] = [
  { href: '/site-scans', label: 'Page and site scans' },
  { href: '/ai-visibility', label: 'AI visibility' },
  { href: '/ai-bot-visits', label: 'AI bot visits' },
  { href: '/js-rendering', label: 'JavaScript rendering check' },
  { href: '/wordpress', label: 'WordPress plugin' },
  { href: '/how-the-score-works', label: 'How the score works' },
];

const AGENCIES: NavLink = { href: '/for-agencies', label: 'For agencies' };
const PRICING: NavLink = { href: '/pricing', label: 'Pricing' };
const BLOG: NavLink = { href: '/blog', label: 'Blog' };

export const MAIN_LINKS: readonly NavLink[] = [AGENCIES, PRICING, BLOG];

const CLOUD_DOCS: NavLink = { href: '/help', label: 'Docs and help' };
const COPY_DOCS: NavLink = { href: '/docs/api', label: 'Docs' };

export interface NavGroup {
  title: string;
  links: readonly NavLink[];
}

/** The footer of the cloud. A self-hosted copy has its own footer. */
export const FOOTER_GROUPS: readonly NavGroup[] = [
  { title: 'Product', links: [...PRODUCT_LINKS, AGENCIES, PRICING] },
  {
    title: 'Learn',
    links: [
      BLOG,
      { href: '/help', label: 'Help center' },
      { href: '/docs/api', label: 'API guide' },
      { href: '/docs/mcp', label: 'MCP guide' },
    ],
  },
  {
    title: 'Company',
    links: [
      { href: '/support', label: 'Contact support' },
      { href: '/bot', label: 'GenReadyBot' },
    ],
  },
  {
    title: 'Legal',
    links: [
      { href: '/privacy', label: 'Privacy policy' },
      { href: '/terms', label: 'Terms of service' },
      { href: '/refund', label: 'Refund policy' },
    ],
  },
];

/** The help pages link the guides. A self-hosted copy has the guides only. */
export function docsLink(): NavLink {
  return selfHost() ? COPY_DOCS : CLOUD_DOCS;
}

/** The links to pages that this copy has. */
export function shownLinks(links: readonly NavLink[]): NavLink[] {
  return links.filter(({ href }) => !isHiddenPage(href));
}

const isAtOrBelow = (page: string, location: string): boolean =>
  location === page || location.startsWith(`${page}/`);

/** True on the page of the link and on the pages below it. */
export function isCurrent({ href }: NavLink, location: string): boolean {
  const pages = href === docsLink().href ? ['/help', '/docs', '/support'] : [href];
  return pages.some((page) => isAtOrBelow(page, location));
}
