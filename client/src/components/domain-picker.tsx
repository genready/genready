import { Link } from 'wouter';
import { useDomainsList } from '../hooks/use-domains';

export function DomainPicker() {
  const { data } = useDomainsList();
  const domains = data?.domains ?? [];
  if (domains.length === 0) return null;

  return (
    <Link href="/domains" className="text-sm text-gray-600 hover:text-gray-900">
      Domains ({domains.length})
    </Link>
  );
}
