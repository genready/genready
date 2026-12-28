import { useState } from 'react';
import { Check, CheckCircle2, Copy } from 'lucide-react';
import { useVerifyDomain } from '../hooks/use-domains';
import type { Domain } from '../lib/api-domains';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';

interface Props {
  domain: Domain;
  open: boolean;
  onClose: () => void;
}

type Method = 'dns' | 'meta' | 'file';

/** How a site can be verified: the 3 tabs, the WordPress plugin, or Search Console. */
type VerifiedMethod = Method | 'wordpress' | 'search_console';

const METHOD_LABEL: Record<VerifiedMethod, string> = {
  meta: 'an HTML meta tag',
  dns: 'a DNS TXT record',
  file: 'a file in /.well-known',
  wordpress: 'the GenReady WordPress plugin',
  search_console: 'Google Search Console',
};

const KEEP_IT: Record<VerifiedMethod, string> = {
  meta: 'Keep the meta tag on the page.',
  dns: 'Keep the TXT record in your DNS.',
  file: 'Keep the file on your server.',
  wordpress: 'Keep the GenReady plugin active. It adds the meta tag to your homepage.',
  search_console: 'Keep your Google account connected and keep Owner access to the property.',
};

function CopyField({ label, value }: { label: string; value: string }) {
  const { toast } = useToast();
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast({
        title: "Couldn't copy. Select the text and copy it instead.",
        variant: 'destructive',
      });
    }
  };

  return (
    <div className="mt-3 overflow-hidden rounded-lg bg-slate-900">
      <div className="flex items-center justify-between border-b border-slate-700 py-1 pl-4 pr-1">
        <span className="text-xs text-slate-300">{label}</span>
        <button
          type="button"
          onClick={copy}
          aria-label={`Copy ${label}`}
          className="flex items-center gap-1.5 rounded-md px-3 py-1.5 max-md:min-h-11 text-xs font-medium text-slate-100 transition-colors hover:bg-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-400"
        >
          {copied ? (
            <Check className="h-3.5 w-3.5" aria-hidden />
          ) : (
            <Copy className="h-3.5 w-3.5" aria-hidden />
          )}
          <span aria-live="polite">{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      {/* break-all: the token is one long word and ran out of the box. */}
      <pre className="whitespace-pre-wrap break-all p-4 font-mono text-sm text-slate-100">
        <code>{value}</code>
      </pre>
    </div>
  );
}

export function DomainVerificationModal({ domain, open, onClose }: Props) {
  const [method, setMethod] = useState<Method>('meta');
  const { mutate, isPending, data } = useVerifyDomain(domain.id);

  // Once verified there is nothing left to do here, so the dialog says so and
  // offers Done only. It used to keep the tabs and an active "Verify now",
  // which invited a second, pointless check.
  const verifiedNow = data?.status === 'verified';
  const verifiedWith: VerifiedMethod | null = verifiedNow
    ? method
    : domain.verificationStatus === 'verified'
      ? (domain.verificationMethod ?? null)
      : null;
  const isVerified = verifiedNow || domain.verificationStatus === 'verified';

  const instructions: Record<
    Method,
    { title: string; body: string; fields: { label: string; value: string }[] }
  > = {
    meta: {
      title: 'HTML meta tag',
      body: `Add this inside the <head> of ${domain.hostname}:`,
      fields: [
        {
          label: 'Meta tag',
          value: `<meta name="genready-site-verification" content="${domain.verificationToken}">`,
        },
      ],
    },
    dns: {
      title: 'DNS TXT record',
      body: `Add a TXT record on ${domain.hostname}:`,
      fields: [
        { label: 'Name', value: '@' },
        { label: 'Value', value: `genready-verification=${domain.verificationToken}` },
      ],
    },
    file: {
      title: 'File upload',
      body: 'Upload a file at this URL, with these contents:',
      fields: [
        {
          label: 'File URL',
          value: `https://${domain.hostname}/.well-known/genready-${domain.verificationToken}.txt`,
        },
        { label: 'File contents', value: domain.verificationToken },
      ],
    },
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        {isVerified ? (
          <>
            <DialogHeader>
              <div className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-full bg-emerald-50">
                <CheckCircle2 className="h-6 w-6 text-emerald-700" aria-hidden />
              </div>
              <DialogTitle className="text-center">{domain.hostname} is verified</DialogTitle>
              <DialogDescription className="text-center">
                {verifiedWith ? `Verified with ${METHOD_LABEL[verifiedWith]}. ` : ''}
                {verifiedWith ? KEEP_IT[verifiedWith] : 'Keep your verification in place.'} We check
                it again every 7 days.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button
                className="w-full sm:w-auto"
                onClick={onClose}
                data-testid="button-verify-done"
              >
                Done
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>Verify {domain.hostname}</DialogTitle>
              <DialogDescription>Pick one method. You need only one.</DialogDescription>
            </DialogHeader>
            <div className="flex gap-2" role="group" aria-label="Verification method">
              {(['meta', 'dns', 'file'] as Method[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={method === m}
                  className={`px-3 py-1.5 max-md:min-h-11 rounded-lg border text-sm font-medium transition-colors ${
                    method === m
                      ? 'border-blue-600 bg-blue-50 text-blue-700'
                      : 'border-gray-300 hover:border-gray-400'
                  }`}
                  onClick={() => setMethod(m)}
                >
                  {m.toUpperCase()}
                </button>
              ))}
            </div>
            <div className="bg-gray-50 rounded-lg p-4 min-w-0">
              <h3 className="font-medium mb-2">{instructions[method].title}</h3>
              <p className="text-sm">{instructions[method].body}</p>
              {/* Keyed by method so "Copied" does not carry over to another tab. */}
              {instructions[method].fields.map((field) => (
                <CopyField key={`${method}-${field.label}`} {...field} />
              ))}
            </div>
            {data?.status === 'failed' && (
              <div className="text-red-600 text-sm" role="alert">
                {/* What the check actually saw, so a typo, a cache and a DNS delay look different. */}
                {data.detail ?? 'Could not verify. Double-check placement and try again.'}
              </div>
            )}
            <DialogFooter>
              <Button variant="ghost" onClick={onClose}>
                Close
              </Button>
              <Button disabled={isPending} onClick={() => mutate(method)}>
                {isPending ? 'Checking...' : 'Verify now'}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
