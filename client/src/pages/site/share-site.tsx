/**
 * "Share" on a site: its owner makes a link that anyone can open without an
 * account, copies it, and can stop it. A site is private until then.
 */
import { useEffect, useState } from 'react';
import { Check, Copy, Share2 } from 'lucide-react';
import { publicReportUrl } from '@/components/share-link-button';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useSetSiteSharing } from '@/hooks/use-domains';
import { useToast } from '@/hooks/use-toast';
import { trackEvent } from '@/lib/analytics';
import type { SiteSharing } from '@/lib/api-domains';

const COPIED_MS = 2000;

interface ShareSiteProps {
  siteId: string;
  sharing: SiteSharing;
}

export function ShareSiteButton(props: ShareSiteProps) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button
          type="button"
          variant="outline"
          aria-label="Share site health report"
          data-testid="button-share-report"
        >
          <Share2 aria-hidden />
          Share
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md" data-testid="dialog-share-site">
        <DialogHeader>
          <DialogTitle>Share this site report</DialogTitle>
          <DialogDescription>
            Anyone with the link can read the report, without an account. They see the overview, the
            issues, the pages and the agent readiness. AI visibility, Google Search and AI bot
            visits stay private.
          </DialogDescription>
        </DialogHeader>
        <ShareSiteLink {...props} />
      </DialogContent>
    </Dialog>
  );
}

function ShareSiteLink({ siteId, sharing }: ShareSiteProps) {
  const change = useSetSiteSharing(siteId);
  const { toast } = useToast();
  const setOn = (on: boolean) =>
    change.mutate(on, {
      onError: () =>
        toast({
          title: on ? 'Could not create the link' : 'Could not stop the sharing',
          description: 'Please try again in a moment.',
          variant: 'destructive',
        }),
    });

  if (!sharing.on) {
    return (
      <DialogFooter>
        <Button type="button" onClick={() => setOn(true)} disabled={change.isPending}>
          Create link
        </Button>
      </DialogFooter>
    );
  }
  return (
    <>
      <CopyLink link={publicReportUrl(window.location.href)} />
      {sharing.canStop && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4">
          <p className="min-w-0 flex-1 basis-48 text-sm text-slate-600">
            When you stop, the link opens only for you. Links to the reports of single pages stay
            open.
          </p>
          <Button
            type="button"
            variant="outline"
            onClick={() => setOn(false)}
            disabled={change.isPending}
          >
            Stop sharing
          </Button>
        </div>
      )}
    </>
  );
}

function CopyLink({ link }: { link: string }) {
  const { toast } = useToast();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      trackEvent('share_link_copied', { kind: 'site' });
      setCopied(true);
    } catch {
      toast({ title: 'Could not copy the link', description: 'Select the link and copy it.' });
    }
  }

  return (
    <div className="flex flex-wrap gap-2">
      <Input
        readOnly
        value={link}
        aria-label="Link to the report"
        onFocus={(e) => e.target.select()}
        className="min-w-0 flex-1 basis-48"
      />
      <Button type="button" onClick={() => void copy()}>
        {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
        <span aria-live="polite">{copied ? 'Link copied' : 'Copy link'}</span>
      </Button>
    </div>
  );
}
