import { Link } from 'wouter';
import { useDomainsList } from '@/hooks/use-domains';

export function SidebarDomains() {
  const { data } = useDomainsList();
  const domains = data?.domains ?? [];

  if (domains.length === 0) {
    return null;
  }

  return (
    <div className="border-t border-gray-200 pt-2">
      <div className="px-3 py-1 text-xs font-medium text-gray-400 uppercase tracking-wider">
        Domains
      </div>
      {domains.map((d) => (
        <Link
          key={d.id}
          href={`/dashboard/domains/${d.id}`}
          className="block px-3 py-2 text-sm hover:bg-gray-100 transition-colors"
        >
          <div className="flex items-center justify-between">
            <span className="truncate text-gray-800">{d.hostname}</span>
            <span className={`text-xs ${
              d.verificationStatus === 'verified' ? 'text-green-600' : 'text-gray-400'
            }`}>
              {d.verificationStatus === 'verified' ? 'Verified' : 'Unverified'}
            </span>
          </div>
        </Link>
      ))}
    </div>
  );
}
