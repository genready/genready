import { useRef } from 'react';
import { ChevronDown } from 'lucide-react';
import { Link } from 'wouter';
import { HELP_CATEGORIES, type HelpCategoryId } from '@shared/helpCategories';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { FOCUS_RING } from '@/components/public/styles';
import { docsLink, shownLinks, type NavLink } from '@/lib/public-nav';

/** The open help article: its topic shows its articles in the index. */
export interface OpenArticle {
  slug: string;
  topic: HelpCategoryId | null;
  /** The articles of the topic, in the order of the help page. */
  siblings: readonly { slug: string; title: string }[];
}

export interface DocsIndexProps {
  /** The address of the open page. */
  current: string;
  article?: OpenArticle;
  /** Runs before the browser goes to a topic. The help page closes its search then. */
  onTopic?: () => void;
}

interface IndexLink extends NavLink {
  topic?: HelpCategoryId;
}

const GROUPS: readonly { title?: string; links: readonly IndexLink[] }[] = [
  { links: [{ href: '/help', label: 'All help' }] },
  {
    title: 'Help topics',
    links: HELP_CATEGORIES.map(({ id, title }) => ({
      href: `/help#${id}`,
      label: title,
      topic: id,
    })),
  },
  {
    title: 'Developers',
    links: [
      { href: '/docs/api', label: 'API guide' },
      { href: '/docs/mcp', label: 'MCP guide' },
    ],
  },
  { links: [{ href: '/support', label: 'Contact support' }] },
];

const shownGroups = () =>
  GROUPS.map(({ title, links }) => ({ title, links: shownLinks(links) as IndexLink[] })).filter(
    ({ links }) => links.length > 0,
  );

/** An article without a topic is not in the index, so "All help" is the open page. */
const openPage = ({ current, article }: DocsIndexProps) =>
  article && !article.topic ? '/help' : current;

const LINK = `block rounded-md px-3 py-1.5 text-sm leading-snug transition-colors ${FOCUS_RING}`;
const OPEN = 'bg-blue-50 font-medium text-blue-700';
const CLOSED = 'text-slate-600 hover:bg-slate-100 hover:text-slate-900';

/** The router does not scroll to a part of a page, so a topic is a plain link. */
function IndexAnchor({
  href,
  open,
  children,
  onTopic,
}: {
  href: string;
  open: boolean;
  children: string;
  onTopic?: () => void;
}) {
  const props = {
    href,
    'aria-current': open ? ('page' as const) : undefined,
    className: `${LINK} ${open ? OPEN : CLOSED}`,
  };
  return href.includes('#') ? (
    <a {...props} onClick={onTopic}>
      {children}
    </a>
  ) : (
    <Link {...props}>{children}</Link>
  );
}

/** The list on the left, from 1024 px. */
export function DocsIndex(props: DocsIndexProps) {
  const { article, onTopic } = props;
  const open = openPage(props);
  return (
    <nav aria-label={docsLink().label} className="space-y-6">
      {shownGroups().map(({ title, links }) => (
        <div key={title ?? links[0].href}>
          {title && <p className="mb-1.5 px-3 text-sm font-semibold text-slate-900">{title}</p>}
          <ul className="space-y-0.5">
            {links.map(({ href, label, topic }) => (
              <li key={href} data-topic={topic}>
                <IndexAnchor href={href} open={href === open} onTopic={onTopic}>
                  {label}
                </IndexAnchor>
                {article && topic && topic === article.topic && (
                  <ul className="my-1 ml-3 space-y-0.5 border-l border-slate-200 pl-2">
                    {article.siblings.map(({ slug, title: name }) => (
                      <li key={slug}>
                        <IndexAnchor href={`/help/${slug}`} open={`/help/${slug}` === open}>
                          {name}
                        </IndexAnchor>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

/** The same links in a closed menu, below 1024 px. */
export function DocsMenu(props: DocsIndexProps) {
  const open = openPage(props);
  const goesToTopic = useRef(false);
  const openTopic = () => {
    goesToTopic.current = true;
    props.onTopic?.();
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={`flex min-h-11 w-full items-center justify-between rounded-lg border border-slate-300 bg-white px-4 font-medium text-slate-900 ${FOCUS_RING}`}
      >
        {docsLink().label}
        <ChevronDown aria-hidden className="h-4 w-4 text-slate-500" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        // The menu gives the focus back to its button, and that scrolls away from the topic.
        onCloseAutoFocus={(event) => {
          if (goesToTopic.current) event.preventDefault();
          goesToTopic.current = false;
        }}
        className="max-h-[70vh] w-[var(--radix-dropdown-menu-trigger-width)] overflow-y-auto"
      >
        {shownGroups().map(({ title, links }) => (
          <div key={title ?? links[0].href} className="py-1">
            {title && <DropdownMenuLabel>{title}</DropdownMenuLabel>}
            {links.map(({ href, label, topic }) => (
              <DropdownMenuItem key={href} asChild className="min-h-11 cursor-pointer text-base">
                {topic ? (
                  <a href={href} onClick={openTopic}>
                    {label}
                  </a>
                ) : (
                  <Link href={href} aria-current={href === open ? 'page' : undefined}>
                    {label}
                  </Link>
                )}
              </DropdownMenuItem>
            ))}
          </div>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
