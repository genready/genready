import { API_SCOPES, scopeDescription } from '@shared/apiScopes';

interface Props {
  /** Every scope the key will carry. Not just the extras. */
  selected: string[];
  onToggle: (scopeId: string, next: boolean) => void;
}

/**
 * What a new API key is allowed to do.
 *
 * Every scope is listed, including the four a key used to get silently. A
 * permission you cannot see is one you cannot reason about, and "every key can
 * analyze URLs" in small print is easy to miss when the thing it grants costs
 * money. The common four start ticked, so the default is unchanged for anyone
 * who does not look, and can be turned off by anyone who does: a key that only
 * reads reports has no business spending credits.
 *
 * Each row leads with what the scope lets a caller do and carries the literal
 * scope id, because that is the string an integrator has to match against a
 * 403 message.
 */
export function ApiKeyScopes({ selected, onToggle }: Props) {
  return (
    <fieldset className="border-t border-slate-200 pt-4">
      <legend className="sr-only">Permissions</legend>
      <p className="text-sm font-medium text-slate-800">Permissions</p>
      <p className="text-xs text-slate-600 mt-0.5 mb-3">
        Untick anything this key will not need. A key cannot be widened later, so create a new one
        if its job changes.
      </p>
      <div className="space-y-2">
        {API_SCOPES.map((scope) => {
          const checked = selected.includes(scope.id);
          return (
            <label
              key={scope.id}
              className="flex gap-3 items-start rounded-lg border border-slate-200 p-3 cursor-pointer transition-colors hover:border-slate-300 hover:bg-slate-50 has-[:checked]:border-blue-300 has-[:checked]:bg-blue-50/60"
            >
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-2 focus:ring-blue-500"
                checked={checked}
                onChange={(e) => onToggle(scope.id, e.target.checked)}
              />
              <span className="min-w-0">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium text-slate-900">{scope.label}</span>
                  <code className="text-[11px] font-mono text-slate-600 bg-slate-100 rounded px-1.5 py-0.5">
                    {scope.id}
                  </code>
                  {!scope.default && (
                    <span className="text-[11px] font-medium text-amber-700 bg-amber-50 border border-amber-200 rounded px-1.5 py-0.5">
                      off by default
                    </span>
                  )}
                </span>
                <span className="block text-xs text-slate-600 mt-1">{scopeDescription(scope)}</span>
              </span>
            </label>
          );
        })}
      </div>
      {selected.length === 0 && (
        <p className="text-xs text-red-600 mt-3">
          A key with no permissions cannot do anything. Tick at least one.
        </p>
      )}
    </fieldset>
  );
}
