import { useState } from 'react';
import { useLocation } from 'wouter';
import { analyzeUrl } from '@/lib/api';
import { useQueryClient } from '@tanstack/react-query';

export function SidebarNewScan() {
  const [url, setUrl] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [, navigate] = useLocation();
  const qc = useQueryClient();

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!url.trim()) return;

    setLoading(true);
    setError('');
    try {
      let fullUrl = url.trim();
      if (!/^https?:\/\//i.test(fullUrl)) {
        fullUrl = `https://${fullUrl}`;
      }
      const { jobId } = await analyzeUrl(fullUrl);
      qc.invalidateQueries({ queryKey: ['/api/my-reports'] });
      navigate(`/dashboard/report/${jobId}`);
      setUrl('');
    } catch (err) {
      setError((err as Error).message || 'Analysis failed');
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="px-3 py-2">
      <div className="relative">
        <input
          type="text"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="Enter URL to analyze..."
          className="w-full text-sm border border-gray-300 rounded-lg px-3 py-2 pr-16 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
          disabled={loading}
        />
        <button
          type="submit"
          disabled={loading || !url.trim()}
          className="absolute right-1 top-1 px-2.5 py-1 text-xs bg-blue-600 text-white rounded-md hover:bg-blue-700 disabled:opacity-50"
        >
          {loading ? '...' : 'Scan'}
        </button>
      </div>
      {error && <div className="text-red-500 text-xs mt-1 px-1">{error}</div>}
    </form>
  );
}
