import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useLocation } from 'wouter';
import { Loader2 } from 'lucide-react';
import { apiRequest } from '@/lib/queryClient';
import {
  canSubmitDeletion,
  describeDeletionError,
  type DeletionErrorView,
} from '@/lib/delete-account';
import { useAuth } from '@/hooks/use-auth';
import { useToast } from '@/hooks/use-toast';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { CloudOnly } from '@/components/cloud-only';

/**
 * The last card of the profile. Terms, Privacy and Refund promise that people
 * can delete their account from settings; this is where they do it. Only the
 * owner can delete an account (the server answers 403 OWNER_ONLY).
 */
export function DeleteAccountSection() {
  const { user } = useAuth();
  if (!user || user.role === 'admin') return null;
  if (!user.account || user.account.role === 'owner') {
    return <DeleteAccountCard email={user.email} hasPassword={!!user.hasPassword} />;
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">Delete account</CardTitle>
        <CardDescription data-testid="text-leave-team-first">
          {user.account.role === 'client'
            ? 'Leave the client portal first, then you can delete your account.'
            : 'Leave the team first, then you can delete your account.'}
        </CardDescription>
      </CardHeader>
    </Card>
  );
}

interface DeleteAccountCardProps {
  email: string;
  hasPassword: boolean;
}

function DeleteAccountCard({ email, hasPassword }: DeleteAccountCardProps) {
  const [open, setOpen] = useState(false);
  const [typedEmail, setTypedEmail] = useState('');
  const [password, setPassword] = useState('');
  const [failure, setFailure] = useState<DeletionErrorView | null>(null);
  const queryClient = useQueryClient();
  const [, navigate] = useLocation();
  const { toast } = useToast();

  const deleteMutation = useMutation({
    mutationFn: () =>
      apiRequest('/api/account', 'DELETE', {
        confirmEmail: typedEmail,
        ...(hasPassword ? { password } : {}),
      }),
    onSuccess: () => {
      queryClient.clear();
      navigate('/');
      toast({
        title: 'Account deleted',
        description: 'Your account and everything in it have been permanently deleted.',
      });
    },
    onError: (error) => setFailure(describeDeletionError(error)),
  });

  const ready = canSubmitDeletion({
    typedEmail,
    accountEmail: email,
    needsPassword: hasPassword,
    password,
  });

  function handleOpenChange(next: boolean) {
    if (deleteMutation.isPending) return;
    setOpen(next);
    if (!next) {
      setTypedEmail('');
      setPassword('');
      setFailure(null);
    }
  }

  return (
    <Card className="border-red-200">
      <CardHeader>
        <CardTitle className="text-lg text-red-700">Delete account</CardTitle>
        <CardDescription>
          Permanently deletes your profile, every page and site report, monitored sites and their
          history, scheduled scans, API keys, webhooks and connected apps. This can't be undone.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <CloudOnly>
          <p className="text-sm text-slate-600">
            On a paid plan? Cancel your subscription under{' '}
            <Link href="/profile/billing" className="text-blue-700 underline underline-offset-2">
              Billing
            </Link>{' '}
            first. You can delete your account once it's set to end.
          </p>
        </CloudOnly>
        <AlertDialog open={open} onOpenChange={handleOpenChange}>
          <AlertDialogTrigger asChild>
            <Button
              variant="outline"
              className="border-red-300 text-red-700 hover:bg-red-50 hover:text-red-800"
              data-testid="button-delete-account"
            >
              Delete account
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                if (ready && !deleteMutation.isPending) {
                  setFailure(null);
                  deleteMutation.mutate();
                }
              }}
            >
              <AlertDialogHeader>
                <AlertDialogTitle>Delete your account for good?</AlertDialogTitle>
                <AlertDialogDescription>
                  Everything in your account is deleted right away, and shared report links stop
                  working. We can't restore it afterwards.
                </AlertDialogDescription>
              </AlertDialogHeader>

              <div className="space-y-2">
                <Label htmlFor="delete-confirm-email">
                  Type <span className="font-medium text-slate-900">{email}</span> to confirm
                </Label>
                <Input
                  id="delete-confirm-email"
                  type="email"
                  autoComplete="off"
                  value={typedEmail}
                  onChange={(e) => setTypedEmail(e.target.value)}
                  data-testid="input-delete-confirm-email"
                />
              </div>

              {hasPassword && (
                <div className="space-y-2">
                  <Label htmlFor="delete-confirm-password">Your password</Label>
                  <Input
                    id="delete-confirm-password"
                    type="password"
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    data-testid="input-delete-confirm-password"
                  />
                </div>
              )}

              {failure && (
                <p role="alert" className="text-sm text-red-700">
                  {failure.message}{' '}
                  {failure.showBillingLink && (
                    <CloudOnly>
                      <Link href="/profile/billing" className="underline underline-offset-2">
                        Go to Billing
                      </Link>
                    </CloudOnly>
                  )}
                </p>
              )}

              <AlertDialogFooter>
                <AlertDialogCancel type="button" disabled={deleteMutation.isPending}>
                  Keep my account
                </AlertDialogCancel>
                <Button
                  type="submit"
                  disabled={!ready || deleteMutation.isPending}
                  className={buttonVariants({ variant: 'destructive' })}
                  data-testid="button-confirm-delete-account"
                >
                  {deleteMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  Delete my account
                </Button>
              </AlertDialogFooter>
            </form>
          </AlertDialogContent>
        </AlertDialog>
      </CardContent>
    </Card>
  );
}
