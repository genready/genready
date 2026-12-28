/**
 * Asks who a site report is for, then downloads the PDF. The client name
 * prints on the PDF cover as "Prepared by ... for [client]" and is saved on
 * the domain, so the next download starts with it filled in. Most accounts
 * never see it: asksForClient says when the page opens it.
 *
 * The field lives here, not on the dashboard, because only users who export
 * a PDF need it. On the page it cluttered the report for everyone else.
 */
import { useState } from 'react';
import { Link } from 'wouter';
import { Download, Loader2 } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useToast } from '@/hooks/use-toast';
import { useUpdateDomainClientName } from '../hooks/use-domains';
import type { User } from '../hooks/use-auth';
import type { Domain } from '../lib/api-domains';
import { hasFeature } from '@shared/plans';

export const CLIENT_NAME_MAX_LENGTH = 120;

/**
 * Does the download first ask who the report is for? Only on a plan with
 * white-label reports: a cover for a client is a feature of the Agency plan.
 * A site that already has a client name or a client always asks, because this
 * dialog is the only place to change or remove the name.
 */
export function asksForClient(
  user: Pick<User, 'plan' | 'role'> | null | undefined,
  site: Pick<Domain, 'clientName' | 'client'>,
): boolean {
  if (site.clientName || site.client) return true;
  // An admin has every feature in the cloud. In a self-hosted copy every user
  // has the plan of that copy, the admin too (server/selfHost/plan.ts).
  const cloudAdmin = user?.role === 'admin' && user.plan !== 'selfhost';
  return cloudAdmin || hasFeature(user?.plan, 'report.whiteLabel');
}

/** The trimmed name to save, or null when it matches the saved one. */
export function clientNameToSave(saved: string | null, value: string): string | null {
  const next = value.trim();
  return next === (saved ?? '') ? null : next;
}

interface PdfClientNameFieldsProps {
  value: string;
  onChange: (value: string) => void;
}

/** The label, input and hint. Split out so it renders without a portal in tests. */
export function PdfClientNameFields({ value, onChange }: PdfClientNameFieldsProps) {
  return (
    <div className="space-y-1.5">
      <label htmlFor="pdf-client-name" className="block text-sm font-medium text-slate-900">
        Who is this report for? <span className="font-normal text-slate-500">(optional)</span>
      </label>
      <input
        id="pdf-client-name"
        type="text"
        value={value}
        maxLength={CLIENT_NAME_MAX_LENGTH}
        placeholder="Northwind Ltd"
        autoComplete="organization"
        onChange={(e) => onChange(e.target.value)}
        aria-describedby="pdf-client-name-hint"
        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
        data-testid="input-client-name"
      />
      <p id="pdf-client-name-hint" className="text-xs text-slate-600">
        Add your client&apos;s name. Your PDF cover then says &quot;Prepared for [client]&quot;.
        Leave it empty to show the site address instead.
      </p>
    </div>
  );
}

/** The site has a client: the cover uses its name, and it is set on the Clients page. */
export function PdfClientFixed({ name }: { name: string }) {
  return (
    <div className="space-y-1.5" data-testid="pdf-client-fixed">
      <p className="text-sm font-medium text-slate-900">This report is for {name}.</p>
      <p className="text-xs text-slate-600">
        The name comes from the client of this site. To change it, rename the client on the{' '}
        <Link href="/clients" className="font-medium text-blue-700 hover:underline">
          Clients page
        </Link>
        .
      </p>
    </div>
  );
}

interface DomainPdfDownloadDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  domainId: string;
  clientName: string | null;
  /** The client of the site (the Clients page). When set, its name shows here and cannot be edited. */
  client?: { id: string; name: string } | null;
  /** Starts the download. Called after the name is saved. */
  onDownload: () => void;
}

export function DomainPdfDownloadDialog(props: DomainPdfDownloadDialogProps) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="sm:max-w-md" data-testid="dialog-pdf-download">
        {/* DialogContent unmounts on close, so each open starts from the saved name. */}
        <PdfDownloadForm {...props} />
      </DialogContent>
    </Dialog>
  );
}

function PdfDownloadForm(props: DomainPdfDownloadDialogProps) {
  const { onOpenChange, domainId, clientName, client, onDownload } = props;
  const update = useUpdateDomainClientName(domainId);
  const { toast } = useToast();
  const [value, setValue] = useState(clientName ?? '');

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const next = client ? null : clientNameToSave(clientName, value);
    if (next !== null) {
      try {
        await update.mutateAsync(next);
      } catch {
        toast({
          title: 'Could not save the client name',
          description: 'Please try again in a moment.',
          variant: 'destructive',
        });
        return;
      }
    }
    onOpenChange(false);
    onDownload();
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      <DialogHeader>
        <DialogTitle>Download PDF report</DialogTitle>
        <DialogDescription>
          You get the report of the whole site as a PDF to share or print.
        </DialogDescription>
      </DialogHeader>

      {client ? (
        <PdfClientFixed name={client.name} />
      ) : (
        <PdfClientNameFields value={value} onChange={setValue} />
      )}

      <DialogFooter className="gap-2 sm:gap-0">
        <button
          type="button"
          onClick={() => onOpenChange(false)}
          className="px-3 py-2 text-sm font-medium text-slate-700 rounded-lg hover:bg-slate-100"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={update.isPending}
          className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-sm font-medium bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50"
          data-testid="button-confirm-pdf-download"
        >
          {update.isPending ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          ) : (
            <Download className="h-4 w-4" aria-hidden />
          )}
          Download PDF
        </button>
      </DialogFooter>
    </form>
  );
}
