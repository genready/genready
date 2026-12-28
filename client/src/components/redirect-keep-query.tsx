import { useEffect } from 'react';
import { useLocation } from 'wouter';
import { continuePageView } from './page-views';

/** Replaces the address with `to` and keeps the query and the hash. */
export function RedirectKeepQuery({ to }: { to: string }) {
  const [, navigate] = useLocation();

  useEffect(() => {
    // Not useSearch(): it decodes the query, and an encoded value would change.
    const { search, hash } = window.location;
    continuePageView();
    navigate(`${to}${search}${hash}`, { replace: true });
  }, [to, navigate]);

  return null;
}
