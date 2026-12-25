import { Link } from 'wouter';
import { Button } from '@/components/ui/button';
import { SiGoogle } from 'react-icons/si';
import { CloudOnly } from '@/components/cloud-only';

export function LoginButtons() {
  return (
    <Button
      variant="secondary"
      size="sm"
      className="text-xs sm:text-sm px-2 sm:px-4"
      data-testid="button-signin"
      asChild
    >
      <Link href="/auth/login">
        <CloudOnly>
          <SiGoogle
            className="w-3 h-3 sm:w-4 sm:h-4 mr-1 sm:mr-2"
            aria-hidden="true"
            focusable="false"
          />
        </CloudOnly>
        Sign in
      </Link>
    </Button>
  );
}
