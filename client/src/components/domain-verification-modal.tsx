import { useState } from 'react';
import { useVerifyDomain } from '../hooks/use-domains';
import type { Domain } from '../lib/api-domains';

interface Props {
  domain: Domain;
  open: boolean;
  onClose: () => void;
}

type Method = 'dns' | 'meta' | 'file';

export function DomainVerificationModal({ domain, open, onClose }: Props) {
  const [method, setMethod] = useState<Method>('meta');
  const { mutate, isPending, data } = useVerifyDomain(domain.id);

  if (!open) return null;

  const instructions: Record<Method, { title: string; body: string }> = {
    meta: {
      title: 'HTML meta tag',
      body: `Add this inside the <head> of ${domain.hostname}:\n\n<meta name="genready-site-verification" content="${domain.verificationToken}">`,
    },
    dns: {
      title: 'DNS TXT record',
      body: `Add a TXT record on ${domain.hostname}:\n\nName: @\nValue: genready-verification=${domain.verificationToken}`,
    },
    file: {
      title: 'File upload',
      body: `Upload a file at:\nhttps://${domain.hostname}/.well-known/genready-${domain.verificationToken}.txt\n\nFile contents: ${domain.verificationToken}`,
    },
  };

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
      <div className="bg-white rounded-xl p-6 max-w-lg w-full shadow-xl">
        <h2 className="text-xl font-semibold mb-4">Verify {domain.hostname}</h2>
        <div className="flex gap-2 mb-4">
          {(['meta', 'dns', 'file'] as Method[]).map((m) => (
            <button
              key={m}
              className={`px-3 py-1.5 rounded-lg border text-sm font-medium transition-colors ${
                method === m
                  ? 'bg-blue-600 text-white border-blue-600'
                  : 'border-gray-300 hover:border-gray-400'
              }`}
              onClick={() => setMethod(m)}
            >
              {m.toUpperCase()}
            </button>
          ))}
        </div>
        <div className="bg-gray-50 rounded-lg p-4 mb-4">
          <h3 className="font-medium mb-2">{instructions[method].title}</h3>
          <pre className="text-sm whitespace-pre-wrap text-gray-700 font-mono">
            {instructions[method].body}
          </pre>
        </div>
        {data?.status === 'verified' && (
          <div className="text-green-600 font-medium mb-3">Domain verified!</div>
        )}
        {data?.status === 'failed' && (
          <div className="text-red-600 text-sm mb-3" role="alert">
            {/* What the check actually saw, so a typo, a cache and a DNS delay look different. */}
            {data.detail ?? 'Could not verify. Double-check placement and try again.'}
          </div>
        )}
        <div className="flex justify-end gap-2">
          <button className="px-4 py-2 text-gray-600" onClick={onClose}>
            Close
          </button>
          <button
            className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50"
            disabled={isPending}
            onClick={() => mutate(method)}
          >
            {isPending ? 'Checking...' : 'Verify now'}
          </button>
        </div>
      </div>
    </div>
  );
}
