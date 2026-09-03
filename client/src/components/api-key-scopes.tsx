import { API_SCOPES } from '@shared/apiScopes';

interface Props {
  /** Scope ids the key will carry beyond the defaults. */
  selected: string[];
  onToggle: (scopeId: string, next: boolean) => void;
}

/**
 * Opt-in scopes for a new API key.
 *
 * Only non-default scopes appear. The default four are on every key, so a
 * checkbox for them would be a control that does nothing. Each row leads with
 * what the scope lets a caller do and carries the literal scope id, because
 * that is the string an integrator has to match against a 403 message.
 */
export function ApiKeyScopes({ selected, onToggle }: Props) {
  const optional = API_SCOPES.filter((s) => !s.default);
  if (optional.length === 0) return null;

  return (
    <fieldset className="border-t border-slate-200 pt-4">
      <legend className="sr-only">Optional permissions</legend>
      <p className="text-sm font-medium text-slate-800">Optional permissions</p>
      <p className="text-xs text-slate-600 mt-0.5 mb-3">
        Every key can analyze URLs and read its own reports. These grant more.
      </p>
      <div className="space-y-2">
        {optional.map((scope) => {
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
                </span>
                <span className="block text-xs text-slate-600 mt-1">{scope.description}</span>
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
