import { useState } from 'react';
import { useAuth } from '@/hooks/use-auth';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation } from '@tanstack/react-query';
import { apiRequest } from '@/lib/queryClient';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import { InlineMessage } from '@/components/ui/inline-message';
import { Loader2, Check } from 'lucide-react';
import { SiGoogle as GoogleIcon } from 'react-icons/si';

const passwordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Current password is required'),
    newPassword: z
      .string()
      .min(8, 'Password must be at least 8 characters')
      .regex(/[A-Z]/, 'Password must contain an uppercase letter')
      .regex(/[a-z]/, 'Password must contain a lowercase letter')
      .regex(/[0-9]/, 'Password must contain a number')
      .regex(/[^A-Za-z0-9]/, 'Password must contain a special character'),
    confirmPassword: z.string().min(1, 'Please confirm your password'),
  })
  .refine((data) => data.newPassword === data.confirmPassword, {
    message: "Passwords don't match",
    path: ['confirmPassword'],
  });

type PasswordFormValues = z.infer<typeof passwordSchema>;

export default function ProfilePassword() {
  const { user } = useAuth();
  const [passwordChangeStatus, setPasswordChangeStatus] = useState<{
    variant: 'success' | 'error';
    message: string;
  } | null>(null);

  const isGoogleUser = !!user?.googleId && !user?.hasPassword;
  const hasPassword = !!user?.hasPassword;

  const form = useForm<PasswordFormValues>({
    resolver: zodResolver(passwordSchema),
    defaultValues: {
      currentPassword: '',
      newPassword: '',
      confirmPassword: '',
    },
  });

  const changePasswordMutation = useMutation({
    mutationFn: async (data: { currentPassword: string; newPassword: string }) => {
      const res = await apiRequest('/api/profile/change-password', 'POST', data);
      return res.json();
    },
    onSuccess: () => {
      form.reset();
      setPasswordChangeStatus({
        variant: 'success',
        message:
          'Your password has been updated. Other devices are signed out, and your API keys and MCP connections were revoked. Create a new API key if you use one.',
      });
    },
    onError: (error: Error) => {
      setPasswordChangeStatus({
        variant: 'error',
        message: error.message.includes(':') ? error.message.split(':')[1].trim() : error.message,
      });
    },
  });

  const onPasswordSubmit = (values: PasswordFormValues) => {
    changePasswordMutation.mutate({
      currentPassword: values.currentPassword,
      newPassword: values.newPassword,
    });
  };

  if (isGoogleUser) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Password</CardTitle>
          <CardDescription>Password settings for your account</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex items-center gap-3 p-4 bg-slate-50 rounded-lg">
            <GoogleIcon className="h-5 w-5 text-slate-600" />
            <div>
              <p className="font-medium text-slate-900">Signed in with Google</p>
              <p className="text-sm text-slate-500">
                You signed up using Google, so you don't have a password for this account.
              </p>
            </div>
          </div>
        </CardContent>
      </Card>
    );
  }

  if (!hasPassword) return null;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Change Password</CardTitle>
        <CardDescription>
          Update your password to keep your account secure. This signs out your other devices and
          revokes your API keys and MCP connections.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onPasswordSubmit)} className="space-y-4">
            <FormField
              control={form.control}
              name="currentPassword"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Current Password</FormLabel>
                  <FormControl>
                    <Input
                      type="password"
                      placeholder="Enter your current password"
                      data-testid="input-current-password"
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="newPassword"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>New Password</FormLabel>
                  <FormControl>
                    <Input
                      type="password"
                      placeholder="Enter your new password"
                      data-testid="input-new-password"
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                  <p className="text-xs text-slate-500">
                    Must be at least 8 characters with uppercase, lowercase, number, and special
                    character
                  </p>
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="confirmPassword"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Confirm New Password</FormLabel>
                  <FormControl>
                    <Input
                      type="password"
                      placeholder="Confirm your new password"
                      data-testid="input-confirm-password"
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <Button
              type="submit"
              disabled={changePasswordMutation.isPending}
              data-testid="button-change-password"
            >
              {changePasswordMutation.isPending ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Changing Password...
                </>
              ) : (
                <>
                  <Check className="mr-2 h-4 w-4" />
                  Change Password
                </>
              )}
            </Button>

            {passwordChangeStatus && (
              <InlineMessage
                variant={passwordChangeStatus.variant}
                message={passwordChangeStatus.message}
                onDismiss={() => setPasswordChangeStatus(null)}
              />
            )}
          </form>
        </Form>
      </CardContent>
    </Card>
  );
}
