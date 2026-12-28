import { Link } from 'wouter';
import { Button } from '@/components/ui/button';

export function LoginButtons() {
  return (
    <Button variant="ghost" size="sm" data-testid="button-signin" asChild>
      <Link href="/auth/login">Sign in</Link>
    </Button>
  );
}
