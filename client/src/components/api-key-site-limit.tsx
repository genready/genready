import type { ReactNode } from 'react';

export interface SiteOption {
  id: string;
  hostname: string;
}

/**
 * "Limit to one site" for the create-key dialog. Picking a site replaces the
 * scope checkboxes (`children`) with a plain statement of what the key can do,
 * because the server then fixes the scopes to the WordPress set.
 */
export function ApiKeySiteLimit({
  sites,
  siteId,
  onSiteChange,
  children,
}: {
  sites: SiteOption[];
  siteId: string;
  onSiteChange: (id: string) => void;
  children: ReactNode;
}) {
  const site = sites.find((s) => s.id === siteId);
  return (
    <>
      {sites.length > 0 && (
        <div>
          <label htmlFor="key-site" className="text-sm font-medium">
            Limit to one site
          </label>
          <select
            id="key-site"
            value={siteId}
            onChange={(e) => onSiteChange(e.target.value)}
            className="mt-1.5 block w-full rounded-md border border-slate-200 bg-white px-3 py-2 max-md:min-h-11 text-sm"
          >
            <option value="">All sites (choose permissions below)</option>
            {sites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.hostname}
              </option>
            ))}
          </select>
        </div>
      )}
      {site ? (
        <p className="rounded-md border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700">
          {`This key can only read and change ${site.hostname}. Use it in the GenReady WordPress plugin.`}
        </p>
      ) : (
        children
      )}
    </>
  );
}
