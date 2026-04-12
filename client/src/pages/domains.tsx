import { useState, useEffect } from 'react';
import { Link, useLocation } from 'wouter';
import { useDomainsList } from '../hooks/use-domains';
import { AddDomainModal } from '../components/add-domain-modal';
import { DomainVerificationModal } from '../components/domain-verification-modal';
import type { Domain } from '../lib/api-domains';
import { useDashboardContext } from '@/contexts/dashboard-context';
import { useAuth } from '@/hooks/use-auth';

export default function DomainsPage() {
  const { data, isLoading } = useDomainsList();
  const [addOpen, setAddOpen] = useState(false);
  const [verifyDomain, setVerifyDomain] = useState<Domain | null>(null);
  const { insideDashboard } = useDashboardContext();
  const { isAuthenticated } = useAuth();
  const [currentPath, navigate] = useLocation();

  useEffect(() => {
    if (isAuthenticated && currentPath === '/domains') {
      navigate('/dashboard/domains', { replace: true });
    }
  }, [isAuthenticated, currentPath, navigate]);

  if (isLoading) {
    return <div className="max-w-4xl mx-auto p-6 text-gray-500">Loading...</div>;
  }

  const domains = data?.domains ?? [];

  return (
    <div className="max-w-4xl mx-auto p-6">
      <div className="flex justify-between items-center mb-6">
        <h1 className="text-2xl font-semibold">Your domains</h1>
        <button
          className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700"
          onClick={() => setAddOpen(true)}
        >
          Add domain
        </button>
      </div>

      {domains.length === 0 && (
        <div className="border border-dashed border-gray-300 rounded-xl p-8 text-center text-gray-500">
          No domains yet. Add one to run a full site analysis.
        </div>
      )}

      <div className="grid gap-3">
        {domains.map((d) => (
          <div
            key={d.id}
            className="border border-gray-200 rounded-xl p-4 flex justify-between items-center hover:border-gray-300 transition-colors"
          >
            <div>
              <Link href={insideDashboard ? `/dashboard/domains/${d.id}` : `/domains/${d.id}`} className="font-medium text-blue-700 hover:underline">
                {d.hostname}
              </Link>
              <div className="text-sm text-gray-500 mt-0.5">
                {d.verificationStatus === 'verified'
                  ? 'Verified'
                  : d.verificationStatus === 'failed'
                    ? 'Verification failed'
                    : 'Not verified'}
              </div>
            </div>
            {d.verificationStatus !== 'verified' && (
              <button
                className="px-3 py-1.5 text-sm border border-gray-300 rounded-lg hover:border-gray-400"
                onClick={() => setVerifyDomain(d)}
              >
                Verify
              </button>
            )}
          </div>
        ))}
      </div>

      <AddDomainModal open={addOpen} onClose={() => setAddOpen(false)} onAdded={() => {}} />
      {verifyDomain && (
        <DomainVerificationModal
          domain={verifyDomain}
          open={true}
          onClose={() => setVerifyDomain(null)}
        />
      )}
    </div>
  );
}
