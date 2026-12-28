import { Link } from 'wouter';
import { AppPage } from '@/components/app-page';
import { Button } from '@/components/ui/button';
import { SITES_PATH } from '@/lib/app-paths';

interface DomainNotFoundProps {
  signedOut?: boolean;
  /** Where the sign-in comes back to. */
  returnTo?: string;
}

/**
 * Shown when a site can't be loaded. Signed out, the owner is asked to sign in
 * and brought back here, rather than told the site does not exist. Otherwise
 * the site was deleted or belongs to another account.
 */
export function DomainNotFound({ signedOut = false, returnTo = '/domains' }: DomainNotFoundProps) {
  if (signedOut) {
    return (
      <AppPage
        title="Sign in to see this site"
        intro="This report is private. Its owner can share it with a link."
      >
        <Button asChild>
          <a
            href={`/auth/login?returnTo=${encodeURIComponent(returnTo)}`}
            data-testid="domain-sign-in"
          >
            Sign in
          </a>
        </Button>
      </AppPage>
    );
  }
  return (
    <AppPage
      title="Site not found"
      intro="This site may have been deleted, or it belongs to a different account."
    >
      <Button asChild variant="outline">
        <Link href={SITES_PATH} data-testid="domain-not-found">
          Back to your sites
        </Link>
      </Button>
    </AppPage>
  );
}

/** The request failed, so nobody knows whether the site is there. */
export function SiteLoadError({ onRetry }: { onRetry: () => void }) {
  return (
    <AppPage
      title="Could not load this site"
      intro="The server did not answer, or the connection was lost."
    >
      <Button onClick={onRetry}>Try again</Button>
    </AppPage>
  );
}
