/**
 * The client a domain's reports are prepared for, shown on white-label PDF
 * exports. There is no dedicated domain settings page yet, so this renders
 * inline at the foot of the domain dashboard: it configures the export
 * rather than reporting on the site, so it sits after the analysis content
 * instead of competing with it at the top.
 *
 * Rendered outside the "analysis complete" branch on purpose - a domain
 * should be nameable before its first run has finished.
 */
import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useUpdateDomainClientName } from '../hooks/use-domains';

interface DomainClientNameFieldProps {
  domainId: string;
  clientName: string | null;
}

export function DomainClientNameField({ domainId, clientName }: DomainClientNameFieldProps) {
  const update = useUpdateDomainClientName(domainId);
  const [value, setValue] = useState(clientName ?? '');

  // Keep the field in sync when the domain record refreshes (e.g. after save).
  useEffect(() => {
    setValue(clientName ?? '');
  }, [clientName]);

  const changed = (clientName ?? '') !== value;

  return (
    <div
      className="bg-white rounded-2xl border border-slate-100 shadow-sm shadow-slate-100/50 px-5 py-3.5 mb-6"
      data-testid="domain-client-name-field"
    >
      <label htmlFor="client-name" className="block text-sm font-medium text-slate-700 mb-1.5">
        Add a client name for the PDF report
      </label>
      <div className="flex gap-2">
        <input
          id="client-name"
          type="text"
          value={value}
          maxLength={120}
          placeholder="Northwind Ltd"
          onChange={(e) => setValue(e.target.value)}
          className="flex-1 rounded-lg border border-slate-200 px-3 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
          data-testid="input-client-name"
        />
        <button
          type="button"
          onClick={() => update.mutate(value.trim())}
          disabled={!changed || update.isPending}
          className="shrink-0 px-3 py-1.5 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 text-sm font-medium whitespace-nowrap"
          data-testid="button-save-client-name"
        >
          {update.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Save'}
        </button>
      </div>
      <p className="text-xs text-slate-500 mt-1.5">
        The exported PDF opens with &quot;Prepared by your brand for this client&quot;, so you can
        hand it straight to them. Leave blank to omit the line.
      </p>
    </div>
  );
}
