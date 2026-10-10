import { useState } from 'react';
import { useCreateDomain } from '../hooks/use-domains';
import { domainsApi } from '../lib/api-domains';
import { getDomainLimits } from '@shared/plans';
import { describeAddDomainError } from '../lib/add-domain-errors';
import { useAuth } from '@/hooks/use-auth';

interface Props {
  open: boolean;
  onClose: () => void;
  onAdded: (domainId: string, siteAnalysisId: string | null) => void;
}

export function AddDomainModal({ open, onClose, onAdded }: Props) {
  const [hostname, setHostname] = useState('');
  const { mutate: createDomain, isPending: creating, error: createError } = useCreateDomain();
  const [startingAnalysis, setStartingAnalysis] = useState(false);
  const [runtimeError, setRuntimeError] = useState<string | null>(null);
  const { user } = useAuth();

  if (!open) return null;

  const busy = creating || startingAnalysis;

  const submit = () => {
    if (!hostname) return;
    setRuntimeError(null);
    createDomain(
      { hostname },
      {
        onSuccess: async (res) => {
          const domainId = res.domain.id;
          // Free accounts keep the site but get no site analysis. Do not start
          // one: the server would refuse it and the error would hide the new site.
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
            setRuntimeError((err as Error)?.message ?? 'Could not start analysis');
            // Domain is registered; the user can retry from the dashboard.
            onAdded(domainId, null);
          } finally {
            setStartingAnalysis(false);
            setHostname('');
          }
        },
      },
    );
  };

  const rawError = (createError ? (createError as Error).message : null) ?? runtimeError;
  const error = rawError ? describeAddDomainError(rawError, user?.plan) : null;

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
      {/* Announced as a dialog, and Escape closes it, like the other dialogs. */}
      <div
        className="bg-white rounded-xl p-6 max-w-md w-full shadow-xl"
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-domain-title"
        onKeyDown={(e) => e.key === 'Escape' && !busy && onClose()}
      >
        <h2 id="add-domain-title" className="text-xl font-semibold mb-1">
          Analyze a full site
        </h2>
        <p className="text-sm text-gray-500 mb-4">
          We'll find your site's pages right away, then you choose which ones to analyze. You can
          verify that you own the site later.
        </p>
        <input
          className="w-full border border-gray-300 rounded-lg px-3 py-2 mb-3 focus:outline-none focus:ring-2 focus:ring-blue-500"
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
              // A plain anchor: this dialog renders inside the /dashboard nested
              // router, where a wouter Link to /pricing would resolve to /dashboard/pricing.
              <a
                href="/pricing"
                className="mt-2 inline-block rounded-md bg-blue-600 px-3 py-1.5 text-white font-medium hover:bg-blue-700"
              >
                See plans
              </a>
            )}
          </div>
        )}
        <div className="flex justify-end gap-2">
          <button
            className="px-4 py-2 text-gray-600 hover:text-gray-800 disabled:opacity-50"
            onClick={onClose}
            disabled={busy}
          >
            Cancel
          </button>
          <button
            className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50"
            disabled={busy || !hostname}
            onClick={submit}
          >
            {creating ? 'Adding site…' : startingAnalysis ? 'Starting analysis…' : 'Analyze site'}
          </button>
        </div>
      </div>
    </div>
  );
}
