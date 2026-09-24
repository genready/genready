import { useState } from 'react';
import { useCreateDomain } from '../hooks/use-domains';
import { domainsApi } from '../lib/api-domains';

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

  const errorMessage = (createError ? (createError as Error).message : null) ?? runtimeError;

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
      <div className="bg-white rounded-xl p-6 max-w-md w-full shadow-xl">
        <h2 className="text-xl font-semibold mb-1">Analyze a full site</h2>
        <p className="text-sm text-gray-500 mb-4">
          We'll start scanning your site's pages right away. Verify you own it later to unlock
          unlimited scans.
        </p>
        <input
          className="w-full border border-gray-300 rounded-lg px-3 py-2 mb-3 focus:outline-none focus:ring-2 focus:ring-blue-500"
          placeholder="example.com"
          value={hostname}
          onChange={(e) => setHostname(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && submit()}
          disabled={busy}
        />
        {errorMessage && <div className="text-red-600 text-sm mb-3">{errorMessage}</div>}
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
