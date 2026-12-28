import { Loader2 } from 'lucide-react';
import { RedirectKeepQuery } from '@/components/redirect-keep-query';
import { useDomainsList } from '@/hooks/use-domains';
import { SCANS_PATH, SITES_PATH } from '@/lib/app-paths';

/** The start of the app: the sites, or the page scans of a person who has no site. */
export default function StartPage() {
  const { data, isPending } = useDomainsList();
  if (isPending) {
    return (
      <p role="status" className="flex justify-center py-16">
        <Loader2
          aria-hidden="true"
          className="h-6 w-6 animate-spin text-slate-500 motion-reduce:animate-none"
        />
        <span className="sr-only">Loading</span>
      </p>
    );
  }
  return <RedirectKeepQuery to={data?.domains.length ? SITES_PATH : SCANS_PATH} />;
}
