import { Link } from 'wouter';
import logoImage from '@assets/genready-ai-logo-150px_1764620632963.png';
import { SelfHostFooter } from '@/components/self-host-footer';
import { FOOTER_GROUPS, type NavGroup } from '@/lib/public-nav';
import { selfHost } from '@/lib/self-host';

export function Footer() {
  return selfHost() ? <SelfHostFooter /> : <CloudFooter />;
}

function FooterGroup({ title, links }: NavGroup) {
  return (
    <nav aria-label={title}>
      <p className="mb-1 text-sm font-semibold text-slate-900 md:mb-3">{title}</p>
      <ul className="text-sm md:space-y-2">
        {links.map(({ href, label }) => (
          <li key={href}>
            {/* 44 px high on a phone, so a finger hits it. */}
            <Link
              href={href}
              className="flex min-h-11 items-center text-slate-600 transition-colors hover:text-slate-900 md:inline md:min-h-0"
            >
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

function CloudFooter() {
  return (
    <footer className="mt-auto border-t border-slate-200 bg-white">
      <div className="mx-auto max-w-page px-4 py-10 sm:px-6 lg:px-8">
        <div className="mb-8 grid grid-cols-2 gap-8 md:grid-cols-4 lg:grid-cols-[1.5fr_repeat(4,1fr)]">
          <div className="col-span-full lg:col-span-1">
            <Link href="/" className="mb-3 flex items-center space-x-2">
              <img src={logoImage} alt="" width={24} height={24} className="h-6 w-6" />
              <span className="font-bold text-slate-900">GenReady</span>
            </Link>
            <p className="max-w-xs text-sm leading-relaxed text-slate-500">
              Check your website's AI readiness and get cited by AI search engines.
            </p>
          </div>
          {FOOTER_GROUPS.map((group) => (
            <FooterGroup key={group.title} {...group} />
          ))}
        </div>

        {/* The clock of a browser can be in another year than the server. Without this
            mark, React then drops the whole page of the server and draws it again. */}
        <p
          className="border-t border-slate-100 pt-6 text-sm text-slate-500"
          suppressHydrationWarning
        >
          © {new Date().getFullYear()} GenReady. All rights reserved.
        </p>
      </div>
    </footer>
  );
}
