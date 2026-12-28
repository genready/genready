/** Site settings: the ownership, the way to the connections, and the end of the site. */
import type { ReactNode } from 'react';
import { Link } from 'wouter';
import { CloudOnly } from '@/components/cloud-only';
import { DeleteSiteButton } from '@/components/delete-site-button';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import type { Domain } from '@/lib/api-domains';
import { SITES_PATH } from '@/lib/app-paths';

function SettingRow({ title, text, action }: { title: string; text: string; action?: ReactNode }) {
  return (
    <div
      className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-t border-slate-200 px-5 py-4 first:border-t-0"
      data-testid="setting-row"
    >
      <div className="min-w-0 flex-1 basis-60">
        <h2 className="font-semibold text-slate-900">{title}</h2>
        <p className="mt-0.5 max-w-prose text-sm text-slate-600">{text}</p>
      </div>
      {action}
    </div>
  );
}

export function SettingsPart({ domain, onVerify }: { domain: Domain; onVerify: () => void }) {
  const verified = domain.verificationStatus === 'verified';
  return (
    <>
      <Card>
        {/* A self-hosted copy verifies no site. */}
        <CloudOnly>
          <SettingRow
            title="Ownership"
            text={
              verified
                ? 'Verified. Page scans of this site join its history.'
                : 'Not verified. Show that you own this site with a DNS record, a meta tag or a file.'
            }
            action={
              !verified && (
                <Button type="button" onClick={onVerify}>
                  Verify
                </Button>
              )
            }
          />
        </CloudOnly>
        <SettingRow
          title="Connections"
          text="Google Search Console and Cloudflare. You connect them once for all your sites."
          action={
            <Button asChild variant="outline">
              <Link href={SITES_PATH}>Manage</Link>
            </Button>
          }
        />
      </Card>
      <div className="mt-6">
        <DeleteSiteButton domainId={domain.id} hostname={domain.hostname} />
      </div>
    </>
  );
}
