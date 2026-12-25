import { useEffect } from 'react';
import { useLocation } from 'wouter';
import { useAuth } from '@/hooks/use-auth';
import { useSignUp } from '@/hooks/use-sign-up';
import { DEFAULT_POST_LOGIN_PATH } from '@shared/post-login';
import logoImage from '@assets/genready-ai-logo-150px_1764620632963.png';

/**
 * The start page of a self-hosted copy. It opens the first page that helps: the
 * form for the first account, the sign-in, or the dashboard with the scan form.
 *
 * The server sends this page from its cache, the same for every viewer, so the
 * HTML has only the name. The browser asks who is there and moves on.
 */
export function SelfHostHome() {
  const [, setLocation] = useLocation();
  const { isAuthenticated, isLoading } = useAuth();
  const { known, first } = useSignUp();

  const target = isAuthenticated
    ? DEFAULT_POST_LOGIN_PATH
    : first
      ? '/auth/register'
      : '/auth/login';
  const ready = !isLoading && (isAuthenticated || known);

  useEffect(() => {
    if (ready) setLocation(target, { replace: true });
  }, [ready, target, setLocation]);

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-slate-50 p-4">
      <img src={logoImage} alt="" className="mb-4 h-16 w-16 object-contain" />
      <h1 className="text-2xl font-bold text-slate-900">GenReady</h1>
    </main>
  );
}
