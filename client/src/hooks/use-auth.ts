import { useQuery, useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { apiRequest, getQueryFn } from '@/lib/queryClient';
import { clearSessionId } from '@/lib/session';
import type { AccountView } from '@shared/ee/agency';

export interface User {
  id: string;
  username: string | null;
  googleId: string | null;
  email: string;
  name: string;
  avatar: string | null;
  role: string;
  plan?: string;
  /** End of the first trial, kept forever. null or missing: no trial yet. */
  trialEndsAt?: string | null;
  /** true once the account has had its one trial. */
  trialUsed?: boolean;
  brandName?: string | null;
  brandLogo?: string | null;
  brandColor?: string | null;
  hasPassword?: boolean;
  /** True when the user agreed to marketing email. */
  marketingConsent?: boolean;
  /** False when the user turned off the regression alert email. */
  regressionEmails?: boolean;
  createdAt: Date | null;
  updatedAt: Date | null;
  /** The role in the account and the plan that applies. Missing on an old server answer. */
  account?: AccountView;
}

export function useAuth() {
  const { data: user, isLoading } = useQuery<User | null>({
    queryKey: ['/api/auth/user'],
    queryFn: getQueryFn({ on401: 'returnNull' }),
    retry: false,
    staleTime: 5 * 60 * 1000, // Cache for 5 minutes
  });

  return {
    user,
    isLoading,
    isAuthenticated: !!user,
    account: user?.account ?? null,
    isAdmin: user?.role === 'admin',
    isEditor: user?.role === 'editor',
    hasCmsAccess: user?.role === 'admin' || user?.role === 'editor',
  };
}

/**
 * Forget everything the signed-out account left in this browser. The session
 * id keys the "my reports" list, so keeping it would hand this browser's scan
 * history to the next account that signs in here.
 */
export function finishLogout(
  queryClient: QueryClient,
  navigate: (path: string) => void = (path) => {
    window.location.href = path;
  },
): void {
  queryClient.clear();
  clearSessionId();
  // An API key typed on /api/docs (Swagger UI, same origin) before it stopped
  // saving keys (audit run-3).
  localStorage.removeItem('authorized');
  navigate('/');
}

export function useLogout() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: () => apiRequest('/auth/logout', 'POST'),
    onSuccess: () => finishLogout(queryClient),
  });
}
