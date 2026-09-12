import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiRequest, getQueryFn } from '@/lib/queryClient';

export interface User {
  id: string;
  username: string | null;
  googleId: string | null;
  email: string;
  name: string;
  avatar: string | null;
  role: string;
  plan?: string;
  brandName?: string | null;
  brandLogo?: string | null;
  brandColor?: string | null;
  hasPassword?: boolean;
  createdAt: Date | null;
  updatedAt: Date | null;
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
    isAdmin: user?.role === 'admin',
    isEditor: user?.role === 'editor',
    hasCmsAccess: user?.role === 'admin' || user?.role === 'editor',
  };
}

export function useLogout() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: () => apiRequest('/auth/logout', 'POST'),
    onSuccess: () => {
      // Clear all cached data
      queryClient.clear();
      // Redirect to home
      window.location.href = '/';
    },
  });
}
