import { useState, useCallback, useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Copy, Check, Play, Loader2 } from 'lucide-react';
import { BASE_URL } from '@shared/pageMeta';

type Scope = 'full' | 'content' | 'crawlability';

const API_PATH = '/api/v1';

export function ApiPlayground() {
  // Starts empty and fills in after mount rather than reading storage during
  // render. The server renders this component and has no localStorage, so a
  // render-time read throws; and even guarded, a server-rendered empty field
  // against a browser-rendered stored key is a hydration mismatch.
  const [apiKey, setApiKey] = useState('');

  useEffect(() => {
    const stored = localStorage.getItem('genready_playground_key');
    if (stored) setApiKey(stored);
  }, []);
  const [url, setUrl] = useState('');
  const [scope, setScope] = useState<Scope>('full');
  const [response, setResponse] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [curlCopied, setCurlCopied] = useState(false);
  const [responseCopied, setResponseCopied] = useState(false);

  const handleApiKeyChange = useCallback((value: string) => {
    setApiKey(value);
    if (value) {
      localStorage.setItem('genready_playground_key', value);
    } else {
      localStorage.removeItem('genready_playground_key');
    }
  }, []);

  const curlCommand = `curl -X POST ${BASE_URL}${API_PATH}/analyze \\
  -H "Authorization: Bearer ${apiKey || 'YOUR_API_KEY'}" \\
  -H "Content-Type: application/json" \\
  -d '${JSON.stringify({ url: url || 'https://example.com', scope, options: { waitForCompletion: true } })}'`;

  const handleSend = async () => {
    if (!apiKey || !url) return;
    setLoading(true);
    setError(null);
    setResponse(null);

    try {
      // Relative: a self-hosted copy opens at localhost and at 127.0.0.1.
      const resp = await fetch(`${API_PATH}/analyze`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ url, scope, options: { waitForCompletion: true } }),
      });

      const data = await resp.json();
      setResponse(JSON.stringify(data, null, 2));
      if (!resp.ok) {
        setError(`HTTP ${resp.status}: ${data?.error?.message || resp.statusText}`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Request failed');
    } finally {
      setLoading(false);
    }
  };

  const handleCopyCurl = async () => {
    await navigator.clipboard.writeText(curlCommand);
    setCurlCopied(true);
    setTimeout(() => setCurlCopied(false), 2000);
  };

  const handleCopyResponse = async () => {
    if (!response) return;
    await navigator.clipboard.writeText(response);
    setResponseCopied(true);
    setTimeout(() => setResponseCopied(false), 2000);
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
      <div>
        <h3 className="text-lg font-semibold text-slate-900 mb-1">Try the API</h3>
        <p className="text-sm text-slate-500">
          Test the analyze endpoint directly from your browser.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <Label htmlFor="pg-key">API Key</Label>
          <Input
            id="pg-key"
            type="password"
            placeholder="gr_live_..."
            value={apiKey}
            onChange={(e) => handleApiKeyChange(e.target.value)}
            className="font-mono text-sm"
          />
          <p className="text-xs text-slate-500 mt-1">
            Stored in localStorage only - never sent to our server.
          </p>
        </div>
        <div>
          <Label htmlFor="pg-url">URL to analyze</Label>
          <Input
            id="pg-url"
            placeholder="https://example.com/page"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-4">
        <div>
          <Label>Scope</Label>
          <div className="flex gap-2 mt-1">
            {(['full', 'content', 'crawlability'] as Scope[]).map((s) => (
              <button
                key={s}
                onClick={() => setScope(s)}
                className={`px-3 py-1.5 max-md:min-h-11 text-sm rounded-md border transition-colors ${
                  scope === s
                    ? 'bg-blue-50 border-blue-300 text-blue-700 font-medium'
                    : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                }`}
              >
                {s}
              </button>
            ))}
          </div>
        </div>

        <div className="ml-auto pt-5">
          <Button onClick={handleSend} disabled={!apiKey || !url || loading} className="gap-2">
            {loading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Analyzing...
              </>
            ) : (
              <>
                <Play className="h-4 w-4" />
                Send Request
              </>
            )}
          </Button>
        </div>
      </div>

      {/* cURL command */}
      <div>
        <div className="flex items-center justify-between mb-1">
          <Label className="text-slate-500">cURL equivalent</Label>
          <button
            onClick={handleCopyCurl}
            className="flex items-center gap-1 max-md:min-h-11 text-xs text-slate-500 hover:text-slate-700"
          >
            {curlCopied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
            {curlCopied ? 'Copied' : 'Copy'}
          </button>
        </div>
        <pre
          className="bg-slate-900 text-slate-300 rounded-lg p-3 text-xs overflow-x-auto font-mono"
          tabIndex={0}
          aria-label="cURL command"
        >
          {curlCommand}
        </pre>
      </div>

      {/* Response */}
      {(response || error) && (
        <div>
          <div className="flex items-center justify-between mb-1">
            <Label className={error && !response ? 'text-red-500' : 'text-slate-500'}>
              {error ? 'Error' : 'Response'}
            </Label>
            {response && (
              <button
                onClick={handleCopyResponse}
                className="flex items-center gap-1 max-md:min-h-11 text-xs text-slate-500 hover:text-slate-700"
              >
                {responseCopied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                {responseCopied ? 'Copied' : 'Copy'}
              </button>
            )}
          </div>
          {error && !response && (
            <div className="bg-red-50 border border-red-200 rounded-lg p-3 text-sm text-red-700">
              {error}
            </div>
          )}
          {response && (
            <pre
              tabIndex={0}
              aria-label="API response"
              className={`rounded-lg p-3 text-xs overflow-x-auto font-mono max-h-96 overflow-y-auto ${
                error ? 'bg-red-950 text-red-200' : 'bg-slate-900 text-green-300'
              }`}
            >
              {response}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}
