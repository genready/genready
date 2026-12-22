import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, useLocation, useParams } from 'wouter';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { ErrorNote } from '../components/error-note';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { MarketingConsentCheckbox } from '@/components/marketing-consent-checkbox';
import { useAuth, useLogout } from '@/hooks/use-auth';
import { ApiError } from '@/lib/queryClient';
import { resetCacheAfterSignIn } from '@/lib/auth-session';
import { homeFor, inviteApi, type InviteInfo } from '../lib/api-team';

const messageOf = (err: unknown, fallback: string) =>
  err instanceof Error ? err.message : fallback;

function useJoined() {
  const queryClient = useQueryClient();
  const [, navigate] = useLocation();
  return (role: 'member' | 'client') => {
    // The cached answer for GET /api/auth/user is the signed-out one.
    void resetCacheAfterSignIn(queryClient);
    navigate(homeFor(role));
  };
}

function SignUpForm({ token }: { token: string }) {
  const joined = useJoined();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [marketingConsent, setMarketingConsent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const signUp = useMutation({
    mutationFn: () =>
      inviteApi.signUp(token, { username: username.trim(), password, marketingConsent }),
    onSuccess: ({ role }) => joined(role),
    onError: (err: unknown) =>
      setError(messageOf(err, 'We could not create the account. Try again.')),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password) {
      setError('Enter a username and a password.');
      return;
    }
    setError(null);
    signUp.mutate();
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor="invite-username">Username</Label>
        <Input
          id="invite-username"
          autoComplete="username"
          value={username}
          disabled={signUp.isPending}
          onChange={(e) => setUsername(e.target.value)}
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="invite-password">Password</Label>
        <Input
          id="invite-password"
          type="password"
          autoComplete="new-password"
          value={password}
          disabled={signUp.isPending}
          onChange={(e) => setPassword(e.target.value)}
        />
      </div>
      <MarketingConsentCheckbox
        id="invite-marketing-consent"
        checked={marketingConsent}
        onCheckedChange={setMarketingConsent}
        disabled={signUp.isPending}
      />
      {error && <ErrorNote>{error}</ErrorNote>}
      <Button type="submit" className="w-full" disabled={signUp.isPending}>
        {signUp.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />}
        Create account and join
      </Button>
    </form>
  );
}

function AcceptInvite({ token, invite }: { token: string; invite: InviteInfo }) {
  const joined = useJoined();
  const logout = useLogout();
  const accept = useMutation({
    mutationFn: () => inviteApi.accept(token),
    onSuccess: ({ role }) => joined(role),
  });
  const mismatch =
    accept.error instanceof ApiError && accept.error.body.code === 'INVITE_EMAIL_MISMATCH';

  return (
    <div className="space-y-4">
      {accept.isError && (
        <ErrorNote>
          {messageOf(accept.error, 'We could not accept the invite. Try again.')}
        </ErrorNote>
      )}
      <div className="flex flex-col gap-2 sm:flex-row">
        <Button className="sm:flex-1" disabled={accept.isPending} onClick={() => accept.mutate()}>
          {accept.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />}
          Accept
        </Button>
        {mismatch && (
          <Button
            variant="outline"
            className="sm:flex-1"
            disabled={logout.isPending}
            onClick={() => logout.mutate()}
          >
            Sign out
          </Button>
        )}
      </div>
    </div>
  );
}

function Frame({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children?: ReactNode;
}) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 p-4">
      <div className="w-full max-w-md">
        <div className="mb-6 text-center">
          <img
            src="/attached_assets/uploads/Genready-ai-logo2_1765299151603_12b00670e51c76b7.png"
            alt="Gen Ready AI"
            className="mx-auto mb-3 h-14 w-14 object-contain"
          />
        </div>
        <Card>
          <CardHeader>
            <CardTitle className="text-xl">{title}</CardTitle>
            {description && <CardDescription>{description}</CardDescription>}
          </CardHeader>
          {children && <CardContent>{children}</CardContent>}
        </Card>
      </div>
    </main>
  );
}

export default function InvitePage() {
  const { token = '' } = useParams<{ token: string }>();
  const { user, isLoading: authLoading } = useAuth();
  const {
    data: invite,
    error,
    isLoading,
  } = useQuery({
    queryKey: ['/api/ee/invites', token],
    queryFn: () => inviteApi.read(token),
    retry: false,
    staleTime: 0,
  });

  if (isLoading || authLoading) {
    return (
      <Frame title="Checking your invite">
        <Loader2 className="mx-auto h-6 w-6 animate-spin text-slate-400" aria-label="Loading" />
      </Frame>
    );
  }
  if (error || !invite) {
    return (
      <Frame title="This invite does not work">
        <p className="text-sm text-slate-600">
          {messageOf(error, 'We could not load this invite. Try again in a moment.')}
        </p>
        <Button asChild variant="outline" className="mt-4">
          <Link href="/">Go to GenReady</Link>
        </Button>
      </Frame>
    );
  }

  const title =
    invite.role === 'client'
      ? `${invite.agencyName} invited you to view the reports of ${invite.clientName ?? 'a client'}`
      : `${invite.agencyName} invited you to join their team`;

  return (
    <Frame title={title} description={`This invite is for ${invite.email}.`}>
      {user ? (
        <AcceptInvite token={token} invite={invite} />
      ) : invite.userExists ? (
        <div className="space-y-4">
          <p className="text-sm text-slate-600">
            An account with this email address exists already. Sign in to accept the invite.
          </p>
          <Button asChild className="w-full">
            <Link href={`/auth/login?returnTo=/invite/${token}`}>Sign in to accept</Link>
          </Button>
        </div>
      ) : (
        <SignUpForm token={token} />
      )}
    </Frame>
  );
}
