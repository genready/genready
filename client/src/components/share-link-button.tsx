/**
 * Copy-the-link button with the transient "Link copied" confirmation: an icon
 * in the head of a page report, a button with a text in the head of a site.
 */
import { useEffect, useRef, useState } from 'react';
import { Share2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { trackEvent } from '@/lib/analytics';
import { siteIdIn } from '@/lib/app-paths';

/**
 * The link to share. The addresses of the app open only after login, so people
 * get the public page of the same thing. A site has one, for all its parts.
 */
export function publicReportUrl(href: string): string {
  const url = new URL(href);
  const siteId = siteIdIn(url.pathname);
  if (siteId) return `${url.origin}/domains/${siteId}`;
  url.pathname = url.pathname.replace(/^\/dashboard(?=\/report\/)/, '');
  return url.toString();
}

interface ShareLinkButtonProps {
  title?: string;
  /** The text on the button. Without it, the button is an icon. */
  label?: string;
}

export function ShareLinkButton({ title = 'Share report', label }: ShareLinkButtonProps) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  return (
    <div className="relative flex flex-col items-center">
      <Button
        type="button"
        variant={label ? 'outline' : 'ghost'}
        size={label ? 'default' : 'icon'}
        className={label ? undefined : 'text-slate-600 [&_svg]:size-[22px]'}
        onClick={() => {
          navigator.clipboard.writeText(publicReportUrl(window.location.href));
          trackEvent('share_link_copied', { kind: 'page' });
          setCopied(true);
          if (timer.current) clearTimeout(timer.current);
          timer.current = setTimeout(() => setCopied(false), 2000);
        }}
        title={title}
        aria-label={title}
        data-testid="button-share-report"
      >
        <Share2 aria-hidden />
        {label}
      </Button>
      {copied && (
        <span className="absolute top-full z-10 mt-1 text-sm font-medium text-emerald-700 whitespace-nowrap animate-fade-in">
          Link copied
        </span>
      )}
    </div>
  );
}
