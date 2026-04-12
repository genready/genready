import { useState } from 'react';
import { useCreateDomain } from '../hooks/use-domains';

interface Props {
  open: boolean;
  onClose: () => void;
  onAdded: (domainId: string) => void;
}

export function AddDomainModal({ open, onClose, onAdded }: Props) {
  const [hostname, setHostname] = useState('');
  const { mutate, isPending, error } = useCreateDomain();

  if (!open) return null;

  const submit = () => {
    if (!hostname) return;
    mutate(
      { hostname },
      {
        onSuccess: (res) => {
          onAdded(res.domain.id);
          onClose();
          setHostname('');
        },
      },
    );
  };

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
      <div className="bg-white rounded-xl p-6 max-w-md w-full shadow-xl">
        <h2 className="text-xl font-semibold mb-4">Add a domain</h2>
        <input
          className="w-full border border-gray-300 rounded-lg px-3 py-2 mb-3 focus:outline-none focus:ring-2 focus:ring-blue-500"
          placeholder="example.com"
          value={hostname}
          onChange={(e) => setHostname(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && submit()}
        />
        {error && <div className="text-red-600 text-sm mb-3">{(error as Error).message}</div>}
        <div className="flex justify-end gap-2">
          <button className="px-4 py-2 text-gray-600 hover:text-gray-800" onClick={onClose}>
            Cancel
          </button>
          <button
            className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50"
            disabled={isPending || !hostname}
            onClick={submit}
          >
            {isPending ? 'Adding...' : 'Add domain'}
          </button>
        </div>
      </div>
    </div>
  );
}
