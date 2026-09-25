/**
 * The client a domain's reports are prepared for, shown on white-label PDF
 * exports. There is no dedicated domain settings page yet, so this renders
 * as a single compact row at the bottom of the domain dashboard: it is set
 * once per client and should not compete with the report above the fold.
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
    <form
      className="mt-10 pt-4 border-t border-slate-200 flex flex-wrap items-center gap-x-3 gap-y-1.5"
      onSubmit={(e) => {
        e.preventDefault();
        if (changed) update.mutate(value.trim());
      }}
      data-testid="domain-client-name-field"
    >
      <label htmlFor="client-name" className="text-xs font-medium text-slate-500">
        PDF client name
      </label>
      <input
        id="client-name"
        type="text"
        value={value}
        maxLength={120}
        placeholder="Northwind Ltd"
        onChange={(e) => setValue(e.target.value)}
        aria-describedby="client-name-hint"
        className="w-56 max-w-full rounded-md border border-slate-200 bg-white px-2 py-1 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
        data-testid="input-client-name"
      />
      {changed && (
        <button
          type="submit"
          disabled={update.isPending}
          className="px-2 py-1 text-xs font-medium text-blue-600 hover:text-blue-700 hover:bg-blue-50 rounded-md disabled:opacity-50"
          data-testid="button-save-client-name"
        >
          {update.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Save'}
        </button>
      )}
      <span id="client-name-hint" className="text-xs text-slate-400">
        Shown on the PDF cover as &quot;Prepared by ... for [client]&quot;. Leave blank to omit.
      </span>
    </form>
  );
}
