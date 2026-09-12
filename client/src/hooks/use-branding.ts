import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useToast } from '@/hooks/use-toast';
import { apiRequest } from '@/lib/queryClient';

const MAX_LOGO_SIZE = 2 * 1024 * 1024; // 2MB

/** Save the white-label company/brand name and accent colour. Empty string clears either. */
export function useBrandNameSave() {
  const queryClient = useQueryClient();
  const { toast } = useToast();

  return useMutation({
    mutationFn: async ({ brandName, brandColor }: { brandName: string; brandColor: string }) => {
      const res = await apiRequest('/api/profile/branding', 'POST', { brandName, brandColor });
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/auth/user'] });
      toast({ title: 'Branding saved', description: 'Your brand name has been updated.' });
    },
    onError: (error: Error) => {
      toast({ title: 'Save failed', description: error.message, variant: 'destructive' });
    },
  });
}

/** Upload a brand logo (multipart, CSRF-protected, mirrors avatar upload). */
export function useBrandLogoUpload() {
  const queryClient = useQueryClient();
  const { toast } = useToast();

  return useMutation({
    mutationFn: async (file: File) => {
      if (file.size > MAX_LOGO_SIZE) {
        throw new Error('Please select an image smaller than 2MB.');
      }
      const formData = new FormData();
      formData.append('image', file);

      const csrfRes = await fetch('/api/csrf-token', { credentials: 'include' });
      const { csrfToken } = await csrfRes.json();

      const res = await fetch('/api/profile/brand-logo', {
        method: 'POST',
        headers: { 'X-CSRF-Token': csrfToken },
        body: formData,
        credentials: 'include',
      });
      if (!res.ok) {
        const error = await res.json().catch(() => ({}));
        throw new Error(error.message || 'Failed to upload logo');
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/auth/user'] });
      toast({ title: 'Logo uploaded', description: 'Your brand logo has been updated.' });
    },
    onError: (error: Error) => {
      toast({ title: 'Upload failed', description: error.message, variant: 'destructive' });
    },
  });
}

/** Remove the brand logo. */
export function useBrandLogoRemove() {
  const queryClient = useQueryClient();
  const { toast } = useToast();

  return useMutation({
    mutationFn: async () => {
      const res = await apiRequest('/api/profile/brand-logo', 'DELETE');
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/auth/user'] });
      toast({ title: 'Logo removed' });
    },
    onError: (error: Error) => {
      toast({ title: 'Remove failed', description: error.message, variant: 'destructive' });
    },
  });
}
