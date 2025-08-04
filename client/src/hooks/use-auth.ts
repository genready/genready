import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";

interface User {
  id: string;
  googleId: string | null;
  email: string;
  name: string;
  avatar: string | null;
  role: string;
  createdAt: Date | null;
  updatedAt: Date | null;
}

export function useAuth() {
  const { data: user, isLoading } = useQuery<User>({
    queryKey: ['/api/auth/user'],
    retry: false,
    staleTime: 5 * 60 * 1000, // Cache for 5 minutes
  });

  return {
    user,
    isLoading,
    isAuthenticated: !!user,
    isAdmin: user?.role === 'admin'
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
    }
  });
}