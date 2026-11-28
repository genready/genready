/**
 * Copy-the-current-report-link button with the transient "Link copied"
 * confirmation. Shared by the single-URL report hero and the domain Site
 * Health Report hero.
 */
import { useEffect, useRef, useState } from 'react';

/**
 * The link to share: /dashboard/report/:id and /dashboard/domains/:id open
 * only after login, so recipients get the same page at its top-level path.
 */
export function publicReportUrl(href: string): string {
  const url = new URL(href);
  url.pathname = url.pathname.replace(/^\/dashboard(?=\/(report|domains)\/)/, '');
  return url.toString();
}

export function ShareLinkButton({ title = 'Share report' }: { title?: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  return (
    <div className="relative flex flex-col items-center">
      <button
        type="button"
        onClick={() => {
          navigator.clipboard.writeText(publicReportUrl(window.location.href));
          setCopied(true);
          if (timer.current) clearTimeout(timer.current);
          timer.current = setTimeout(() => setCopied(false), 2000);
        }}
        className="p-2 rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition-colors"
        title={title}
        aria-label={title}
        data-testid="button-share-report"
      >
        <svg
          className="w-[22px] h-[22px]"
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          viewBox="0 0 24 24"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M8.684 13.342C8.886 12.938 9 12.482 9 12c0-.482-.114-.938-.316-1.342m0 2.684a3 3 0 110-2.684m0 2.684l6.632 3.316m-6.632-6l6.632-3.316m0 0a3 3 0 105.367-2.684 3 3 0 00-5.367 2.684zm0 9.316a3 3 0 105.368 2.684 3 3 0 00-5.368-2.684z"
          />
        </svg>
      </button>
      {copied && (
        <span className="absolute top-full mt-1 text-sm font-medium text-emerald-700 whitespace-nowrap animate-fade-in">
          Link copied
        </span>
      )}
    </div>
  );
}
