import { API_SCOPES } from '@shared/apiScopes';

const LABELS = new Map(API_SCOPES.map((s) => [s.id, s.label]));

/**
 * What an existing key may do, read-only. Shown when a key is revealed and on
 * each key row, so a user can check a key's reach before pasting it into a
 * tool. Leads with the plain label and keeps the scope id beside it, because
 * the id is what a 403 message names.
 */
export function ApiKeyScopeList({ scopes }: { scopes: string[] }) {
  if (scopes.length === 0) {
    return <p className="text-xs text-slate-500">No permissions</p>;
  }
  return (
    <ul aria-label="Permissions" className="flex flex-wrap gap-1.5">
      {scopes.map((id) => (
        <li
          key={id}
          className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-1.5 py-0.5 text-xs text-slate-700"
        >
          {LABELS.get(id) ?? id}
          {LABELS.has(id) && <code className="font-mono text-[11px] text-slate-500">{id}</code>}
        </li>
      ))}
    </ul>
  );
}
