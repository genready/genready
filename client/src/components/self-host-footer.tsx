import { SOURCE_CODE_URL } from '@shared/selfHost';
import { CloudPageLink } from '@/components/cloud-only';

const LINKS = [
  { href: '/docs/api', label: 'API documentation' },
  { href: '/docs/mcp', label: 'MCP guide' },
  { href: '/help', label: 'Help on genready.ai' },
];

const linkClass = 'text-slate-600 transition-colors hover:text-slate-900';

/** The footer of a self-hosted copy: the pages that it has, the help and the source code. */
export function SelfHostFooter() {
  return (
    <footer className="mt-auto border-t border-slate-200 bg-white">
      <ul className="mx-auto flex max-w-page flex-wrap gap-x-6 gap-y-2 px-4 py-6 text-sm sm:px-6 lg:px-8">
        {LINKS.map(({ href, label }) => (
          <li key={href}>
            <CloudPageLink href={href} className={linkClass}>
              {label}
            </CloudPageLink>
          </li>
        ))}
        <li>
          <a href={SOURCE_CODE_URL} target="_blank" rel="noopener noreferrer" className={linkClass}>
            Source code
          </a>
        </li>
      </ul>
    </footer>
  );
}
