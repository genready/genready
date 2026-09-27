import { Link } from 'wouter';
import { Button } from '@/components/ui/button';
import { SiGoogle } from 'react-icons/si';

export function LoginButtons() {
  return (
    <Link href="/auth/login">
      <Button
        variant="secondary"
        size="sm"
        className="text-xs sm:text-sm px-2 sm:px-4"
        data-testid="button-signin"
      >
        <SiGoogle
          className="w-3 h-3 sm:w-4 sm:h-4 mr-1 sm:mr-2"
          aria-hidden="true"
          focusable="false"
        />
        Sign in
      </Button>
    </Link>
  );
}
