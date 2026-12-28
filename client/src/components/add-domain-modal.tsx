import { useState } from 'react';
import { useCreateDomain } from '../hooks/use-domains';
import { domainsApi } from '../lib/api-domains';
import { getDomainLimits } from '@shared/plans';
import { describeAddDomainError } from '../lib/add-domain-errors';
import { useAuth } from '@/hooks/use-auth';
import { useToast } from '@/hooks/use-toast';
import { describeSiteRunError } from '@/lib/site-run-errors';
import { useFocusReturn } from '@/hooks/use-focus-return';
import { CloudOnly } from '@/components/cloud-only';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';

interface Props {
  open: boolean;
  onClose: () => void;
  onAdded: (domainId: string, siteAnalysisId: string | null) => void;
}

export function AddDomainModal({ open, onClose, onAdded }: Props) {
  const [hostname, setHostname] = useState('');
  const { mutate: createDomain, isPending: creating, error: createError } = useCreateDomain();
  const [startingAnalysis, setStartingAnalysis] = useState(false);
  const { user } = useAuth();
  const { toast } = useToast();
  const focusReturn = useFocusReturn();

  const busy = creating || startingAnalysis;

  const submit = () => {
    if (!hostname) return;
    createDomain(
      { hostname },
      {
        onSuccess: async (res) => {
          const domainId = res.domain.id;
          // Free accounts keep the site but get no site scan. Do not start one:
          // the server would refuse it and the error would hide the new site.
          if (getDomainLimits(user?.plan).siteAnalysesPerMonth === 0) {
            onAdded(domainId, null);
            setHostname('');
            return;
          }
          setStartingAnalysis(true);
          try {
            const runRes = await domainsApi.startSiteAnalysis(domainId);
            onAdded(domainId, runRes.siteAnalysisId);
          } catch (err) {
            // The site is added, so the caller closes this dialog and opens the
            // site. Say why there is no run in a toast, which stays visible
            // after the dialog closes. The user can start a run from the site page.
            toast({
              title: 'Site added, scan not started',
              description: describeSiteRunError(err),
            });
            onAdded(domainId, null);
          } finally {
            setStartingAnalysis(false);
            setHostname('');
          }
        },
      },
    );
  };

  const rawError = createError ? (createError as Error).message : null;
  const error = rawError
    ? describeAddDomainError(rawError, user?.plan, {
        trialEndsAt: user?.trialEndsAt,
      })
    : null;

  return (
    <Dialog open={open} onOpenChange={(isOpen) => !isOpen && !busy && onClose()}>
      <DialogContent
        className="block max-w-md bg-white"
        {...focusReturn}
        // A click beside the dialog must not throw the address away.
        onInteractOutside={(event) => event.preventDefault()}
      >
        <DialogTitle className="mb-1 pr-6 text-xl leading-7 tracking-normal">
          Add a site
        </DialogTitle>
        <DialogDescription className="mb-4 text-gray-500">
          We'll find your site's pages right away, then you choose which ones to scan. You can
          verify that you own the site later.
        </DialogDescription>
        <Input
          aria-label="Address of the site"
          autoComplete="off"
          className="mb-3 h-11 rounded-lg md:h-10"
          placeholder="example.com"
          value={hostname}
          onChange={(e) => setHostname(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && submit()}
          disabled={busy}
        />
        {error && (
          <div className="text-sm mb-3" role="alert">
            <p className={error.upgrade ? 'text-slate-700' : 'text-red-600'}>{error.text}</p>
            {error.upgrade && (
              <CloudOnly>
                <Button asChild variant="outline" size="sm" className="mt-2">
                  <a href="/pricing">See plans</a>
                </Button>
              </CloudOnly>
            )}
          </div>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button disabled={busy || !hostname} onClick={submit}>
            {creating
              ? 'Adding the site...'
              : startingAnalysis
                ? 'Starting the scan...'
                : 'Scan the site'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
