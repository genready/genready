import { useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'wouter';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, Lock, Mail, UserMinus } from 'lucide-react';
import { isAgencyPlan } from '@shared/ee/agency';
import { AuthGuard } from '@/components/auth-guard';
import { Footer } from '@/components/footer';
import { Header } from '@/components/header';
import { ProfileLayout } from '@/components/profile-layout';
import { Alert } from '@/components/ui/alert';
import { ErrorNote } from '../components/error-note';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuth } from '@/hooks/use-auth';
import { useToast } from '@/hooks/use-toast';
import { formatBillingDate } from '@/lib/api-billing';
import { ChooseSeatsDialog } from '../components/choose-seats-dialog';
import {
  TEAM_KEY,
  teamApi,
  type TeamInvite,
  type TeamMember,
  type TeamView,
} from '../lib/api-team';

const messageOf = (err: unknown, fallback: string) =>
  err instanceof Error ? err.message : fallback;

/** One square for each seat of the plan: filled when the seat is taken. */
function SeatPips({ seats, used }: { seats: number; used: number }) {
  return (
    <span className="flex flex-wrap gap-1" aria-hidden>
      {Array.from({ length: seats }, (_, i) => (
        <span
          key={i}
          className={`h-2.5 w-5 rounded-sm ${i < used ? 'bg-slate-900' : 'bg-slate-200'}`}
        />
      ))}
    </span>
  );
}

function Pill({ children }: { children: string }) {
  return (
    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs font-medium text-slate-600">
      {children}
    </span>
  );
}

function Person({
  name,
  email,
  tag,
  children,
}: {
  name: string;
  email: string;
  tag?: string;
  children?: ReactNode;
}) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3">
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <span className="break-all font-medium text-slate-900">{name}</span>
          {tag && <Pill>{tag}</Pill>}
        </div>
        <div className="break-words text-sm text-slate-500">{email}</div>
      </div>
      {children && <div className="flex items-center gap-2">{children}</div>}
    </li>
  );
}

function UpgradeCard() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Team</CardTitle>
        <CardDescription>Share one account with the people who work on your sites</CardDescription>
      </CardHeader>
      <CardContent>
        <div className="flex flex-col items-center py-8 text-center">
          <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-slate-100">
            <Lock className="h-5 w-5 text-slate-500" aria-hidden />
          </div>
          <p className="font-semibold text-slate-900">Teams are part of the Agency plans</p>
          <p className="mt-1 max-w-sm text-sm text-slate-500">
            Invite colleagues to work in your account. Each of them gets a seat, and all of you see
            the same sites and reports.
          </p>
          <Button asChild className="mt-4">
            <Link href="/pricing" data-testid="button-team-upgrade">
              See plans
            </Link>
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function InviteForm({ full }: { full: boolean }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const invite = useMutation({
    mutationFn: teamApi.invite,
    onSuccess: ({ emailSent }, sent) => {
      setEmail('');
      setError(null);
      toast(
        emailSent
          ? { title: 'Invite sent', description: `We sent an email to ${sent}.` }
          : {
              title: 'Invite saved, email not sent',
              description: 'Use Resend in the list to try again.',
            },
      );
    },
    onError: (err: unknown) => setError(messageOf(err, 'We could not send the invite. Try again.')),
    onSettled: () => queryClient.invalidateQueries({ queryKey: TEAM_KEY }),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (email.trim()) invite.mutate(email.trim());
  };

  return (
    <form onSubmit={submit} className="space-y-2">
      <Label htmlFor="team-invite-email" className="text-slate-600">
        Email address
      </Label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          id="team-invite-email"
          type="email"
          autoComplete="off"
          placeholder="colleague@company.com"
          value={email}
          disabled={full || invite.isPending}
          aria-describedby={full ? 'team-full' : undefined}
          onChange={(e) => setEmail(e.target.value)}
          className="sm:max-w-sm"
        />
        <Button type="submit" disabled={full || invite.isPending || !email.trim()}>
          {invite.isPending ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />
          ) : (
            <Mail className="mr-2 h-4 w-4" aria-hidden />
          )}
          Send invite
        </Button>
      </div>
      {full && (
        <p id="team-full" className="text-sm text-amber-700">
          All seats are in use.
        </p>
      )}
      {error && <ErrorNote>{error}</ErrorNote>}
    </form>
  );
}

function InviteRow({ invite, canManage }: { invite: TeamInvite; canManage: boolean }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const refresh = () => queryClient.invalidateQueries({ queryKey: TEAM_KEY });
  const fail = (err: unknown) =>
    toast({
      title: 'This did not work',
      description: messageOf(err, 'Try again in a moment.'),
      variant: 'destructive',
    });
  const resend = useMutation({
    mutationFn: () => teamApi.resend(invite.id),
    onSuccess: ({ emailSent }) =>
      toast(
        emailSent
          ? { title: 'Invite sent', description: `We sent an email to ${invite.email}.` }
          : { title: 'Email not sent', description: 'The invite is still open. Try again later.' },
      ),
    onError: fail,
    onSettled: refresh,
  });
  const cancel = useMutation({
    mutationFn: () => teamApi.cancel(invite.id),
    onSuccess: () => toast({ title: 'Invite cancelled' }),
    onError: fail,
    onSettled: refresh,
  });
  const busy = resend.isPending || cancel.isPending;

  return (
    <Person
      name={invite.email}
      email={
        invite.expired
          ? 'Expired. Resend it to open it again.'
          : `Invited. Open until ${formatBillingDate(invite.expiresAt)}.`
      }
      tag={invite.expired ? 'Expired' : 'Invited'}
    >
      {canManage && (
        <>
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            aria-label={`Resend invite to ${invite.email}`}
            onClick={() => resend.mutate()}
          >
            Resend
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={busy}
            aria-label={`Cancel invite to ${invite.email}`}
            onClick={() => cancel.mutate()}
          >
            Cancel
          </Button>
        </>
      )}
    </Person>
  );
}

function RemoveMemberDialog({
  member,
  onClose,
}: {
  member: TeamMember | null;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const remove = useMutation({
    mutationFn: (userId: string) => teamApi.remove(userId),
    onSuccess: () => toast({ title: 'Member removed' }),
    onError: (err: unknown) =>
      toast({
        title: 'We could not remove the member',
        description: messageOf(err, 'Nothing changed. Try again in a moment.'),
        variant: 'destructive',
      }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: TEAM_KEY }),
  });

  return (
    <AlertDialog open={member !== null} onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Remove {member?.name} from the team?</AlertDialogTitle>
          <AlertDialogDescription>
            {member?.name} loses access to this account now. Their API keys and app connections stop
            working. They keep a free account of their own.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => {
              if (member) remove.mutate(member.userId);
            }}
          >
            Remove member
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function pausedNotice(count: number, seats: number): string {
  const who = count === 1 ? '1 member is paused.' : `${count} members are paused.`;
  return `${who} The plan has ${seats} seats, and the owner takes 1.`;
}

function TeamBody({ team, agency }: { team: TeamView; agency: boolean }) {
  const [removing, setRemoving] = useState<TeamMember | null>(null);
  const { canManage } = team;
  const full = team.used >= team.seats;
  const paused = team.members.filter((m) => m.suspended);
  // Off the Agency plan every member is paused: the list is what is left to manage.
  const members = agency ? team.members : paused;
  const invites = agency ? team.invites : [];

  return (
    <div className="space-y-6">
      {agency ? (
        <Card>
          <CardHeader>
            <CardTitle>Team</CardTitle>
            <CardDescription>
              {canManage
                ? 'Invite colleagues. They work in your account and see your sites and reports.'
                : 'The people who work in this account.'}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm font-medium text-slate-900" data-testid="team-seats">
                {team.used} of {team.seats} seats in use
              </p>
              <SeatPips seats={team.seats} used={team.used} />
            </div>
            {canManage && paused.length > 0 && (
              <Alert
                variant="warning"
                className="flex flex-wrap items-center justify-between gap-3"
              >
                <p className="text-sm">{pausedNotice(paused.length, team.seats)}</p>
                <ChooseSeatsDialog members={team.members} limit={Math.max(team.seats - 1, 0)} />
              </Alert>
            )}
            {canManage && <InviteForm full={full} />}
          </CardContent>
        </Card>
      ) : (
        canManage && <UpgradeCard />
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{agency ? 'People' : 'Paused members'}</CardTitle>
        </CardHeader>
        <CardContent>
          <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
            {agency && <Person name={team.owner.name} email={team.owner.email} tag="Owner" />}
            {members.map((m) => (
              <Person
                key={m.userId}
                name={m.name}
                email={m.email}
                tag={m.suspended ? 'Paused' : undefined}
              >
                {canManage && (
                  <Button
                    variant="outline"
                    size="sm"
                    aria-label={`Remove ${m.name}`}
                    onClick={() => setRemoving(m)}
                  >
                    <UserMinus className="mr-1.5 h-3.5 w-3.5" aria-hidden />
                    Remove
                  </Button>
                )}
              </Person>
            ))}
            {invites.map((i) => (
              <InviteRow key={i.id} invite={i} canManage={canManage} />
            ))}
          </ul>
          {members.length === 0 && invites.length === 0 && (
            <p className="mt-3 text-sm text-slate-500">
              {agency ? 'Nobody else is in this team yet.' : 'No member is paused.'}
            </p>
          )}
        </CardContent>
      </Card>

      <RemoveMemberDialog member={removing} onClose={() => setRemoving(null)} />
    </div>
  );
}

/** The content of the page, without the site header. The page below wraps it. */
export function TeamContent() {
  const { account } = useAuth();
  const { data, error, isLoading } = useQuery({
    queryKey: TEAM_KEY,
    queryFn: teamApi.get,
    retry: false,
  });

  if (isLoading) {
    return (
      <div className="flex justify-center py-12">
        <Loader2 className="h-6 w-6 animate-spin text-slate-400" aria-label="Loading the team" />
      </div>
    );
  }
  if (error || !data) {
    return (
      <ErrorNote>
        {messageOf(error, 'We could not load the team. Try again in a moment.')}
      </ErrorNote>
    );
  }
  return <TeamBody team={data} agency={isAgencyPlan(account?.plan)} />;
}

export default function TeamPage() {
  return (
    <AuthGuard>
      <div className="flex min-h-screen flex-col bg-slate-50">
        <Header />
        <main>
          <ProfileLayout>
            <TeamContent />
          </ProfileLayout>
        </main>
        <Footer />
      </div>
    </AuthGuard>
  );
}
