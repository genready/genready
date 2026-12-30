import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { Link } from 'wouter';
import { DocsIndex, DocsMenu, type DocsIndexProps } from '@/components/docs-index';
import { Footer } from '@/components/footer';
import { Header } from '@/components/header';
import { FOCUS_RING, WRAP } from '@/components/public/styles';
import { shownLinks, type NavLink } from '@/lib/public-nav';

export interface PagePart {
  id: string;
  label: string;
  /** 3 for a part inside the part above it. */
  level?: number;
}

/** A part is open when its top is above this share of the window. A link puts it at 96 px. */
const READING_LINE = 0.2;

/** The part that the reader sees now. A jump can pass many headings at once, so this measures. */
function useOpenPart(parts: readonly PagePart[]): string {
  const ids = parts.map(({ id }) => id).join(' ');
  const [open, setOpen] = useState('');
  useEffect(() => {
    let frame = 0;
    const measure = () => {
      frame = 0;
      const line = Math.max(window.innerHeight * READING_LINE, 100);
      const above = ids.split(' ').filter((id) => {
        const part = document.getElementById(id);
        return part !== null && part.getBoundingClientRect().top <= line;
      });
      setOpen(above[above.length - 1] ?? '');
    };
    const onScroll = () => {
      frame ||= requestAnimationFrame(measure);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      cancelAnimationFrame(frame);
    };
  }, [ids]);
  return open;
}

function OnThisPage({ parts }: { parts: readonly PagePart[] }) {
  const open = useOpenPart(parts);
  return (
    <nav aria-label="On this page">
      <p className="mb-2 text-sm font-semibold text-slate-900">On this page</p>
      <ul className="space-y-0.5 border-l border-slate-200">
        {parts.map(({ id, label, level }) => (
          <li key={id}>
            <a
              href={`#${id}`}
              aria-current={open === id ? 'true' : undefined}
              className={`-ml-px block border-l py-1 text-sm leading-snug transition-colors ${level === 3 ? 'pl-6' : 'pl-3'} ${FOCUS_RING} ${
                open === id
                  ? 'border-blue-600 font-medium text-blue-700'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              {label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** The same links in a closed menu, where the window has no room for the third column. */
function OnThisPageMenu({ parts }: { parts: readonly PagePart[] }) {
  const menu = useRef<HTMLDetailsElement>(null);
  // Closed first: the browser then measures the place of the part without the open list.
  const close = () => {
    if (menu.current) menu.current.open = false;
  };
  return (
    <details
      ref={menu}
      className="group mb-8 rounded-lg border border-slate-300 bg-white xl:hidden"
    >
      <summary
        className={`flex min-h-11 cursor-pointer list-none items-center justify-between rounded-lg px-4 font-medium text-slate-900 [&::-webkit-details-marker]:hidden ${FOCUS_RING}`}
      >
        On this page
        <ChevronDown
          aria-hidden
          className="h-4 w-4 text-slate-500 transition-transform group-open:rotate-180"
        />
      </summary>
      <ul className="border-t border-slate-200 py-2">
        {parts.map(({ id, label, level }) => (
          <li key={id}>
            <a
              href={`#${id}`}
              onClick={close}
              className={`flex min-h-11 items-center pr-4 text-sm text-slate-700 hover:bg-slate-50 hover:text-slate-900 ${level === 3 ? 'pl-8' : 'pl-4'} ${FOCUS_RING}`}
            >
              {label}
            </a>
          </li>
        ))}
      </ul>
    </details>
  );
}

/** Shows the open page in the list. An open topic can be longer than the window. */
function useOpenPageInView(current: string) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = list.current;
    const open = box?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!box || !open) return;
    if (open.offsetTop > box.clientHeight * 0.8) {
      box.scrollTop = open.offsetTop - box.clientHeight / 2;
    }
  }, [current]);
  return list;
}

const STICKY = 'sticky top-6 max-h-[calc(100vh-3rem)] overflow-y-auto pb-6';

interface DocsShellProps extends DocsIndexProps {
  onThisPage?: readonly PagePart[];
  children: ReactNode;
}

/** The frame of the help, the guides and the support: one index on the left for all of them. */
export function DocsShell({ onThisPage = [], children, ...index }: DocsShellProps) {
  const hasParts = onThisPage.length > 1;
  const list = useOpenPageInView(index.current);
  return (
    <div className="flex min-h-screen flex-col bg-slate-50">
      <Header />
      <div
        className={`${WRAP} w-full flex-1 py-6 lg:grid lg:grid-cols-[13.5rem_minmax(0,1fr)] lg:gap-10 lg:py-10 ${
          hasParts ? 'xl:grid-cols-[13.5rem_minmax(0,1fr)_11rem]' : ''
        }`}
      >
        <div className="mb-6 lg:hidden">
          <DocsMenu {...index} />
        </div>
        <div className="hidden lg:block">
          <div ref={list} className={STICKY}>
            <DocsIndex {...index} />
          </div>
        </div>
        {/* Outside <main>: an AI agent gets the Markdown of <main>, and needs no menu. */}
        <div className="min-w-0">
          {hasParts && <OnThisPageMenu parts={onThisPage} />}
          <main>{children}</main>
        </div>
        {hasParts && (
          <div className="hidden xl:block">
            <div className={STICKY}>
              <OnThisPage parts={onThisPage} />
            </div>
          </div>
        )}
      </div>
      <Footer />
    </div>
  );
}

const HOME: NavLink = { href: '/', label: 'Home' };
export const DOCS: NavLink = { href: '/help', label: 'Docs and help' };

/** "Home > Docs and help > API guide". The help is not in a self-hosted copy. */
export function DocsPath({ links = [DOCS], here }: { links?: readonly NavLink[]; here: string }) {
  return (
    <nav
      aria-label="Breadcrumb"
      className="mb-4 flex min-w-0 items-center gap-1.5 text-sm text-slate-500"
    >
      {shownLinks([HOME, ...links]).map(({ href, label }) => {
        const className = 'whitespace-nowrap transition-colors hover:text-slate-700 max-md:py-3';
        return (
          <span key={href} className="flex items-center gap-1.5">
            {href.includes('#') ? (
              <a href={href} className={className}>
                {label}
              </a>
            ) : (
              <Link href={href} className={className}>
                {label}
              </Link>
            )}
            <ChevronRight aria-hidden className="h-3.5 w-3.5 text-slate-300" />
          </span>
        );
      })}
      <span aria-current="page" className="min-w-0 truncate font-medium text-slate-800">
        {here}
      </span>
    </nav>
  );
}

interface DocsTitleProps {
  title: string;
  lead: ReactNode;
  /** A small label beside the title. */
  badge?: ReactNode;
  children?: ReactNode;
}

export function DocsTitle({ title, lead, badge, children }: DocsTitleProps) {
  return (
    <div className="mb-10">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">{title}</h1>
        {badge}
      </div>
      <p className="mt-3 max-w-2xl text-lg leading-relaxed text-slate-600">{lead}</p>
      {children && <div className="mt-6">{children}</div>}
    </div>
  );
}
