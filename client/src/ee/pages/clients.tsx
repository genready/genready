import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'wouter';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, Lock, Mail, Pencil, Trash2, UserMinus } from 'lucide-react';
import { isAgencyPlan } from '@shared/ee/agency';
import { planFamilyLabel } from '@shared/plans';
import { AuthGuard } from '@/components/auth-guard';
import { Footer } from '@/components/footer';
import { Header } from '@/components/header';
import { Alert } from '@/components/ui/alert';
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuth } from '@/hooks/use-auth';
import { cn } from '@/lib/utils';
import { useDomainsList } from '@/hooks/use-domains';
import { useToast } from '@/hooks/use-toast';
import { formatBillingDate } from '@/lib/api-billing';
import type { Domain } from '@/lib/api-domains';
import { plural } from '@/lib/search-console';
import { ClientReportButton } from '../components/client-report-button';
import { ErrorNote } from '../components/error-note';
import {
  CLIENTS_KEY,
  clientReportPath,
  clientsApi,
  messageOf,
  refreshClientData,
  type ClientInvite,
  type ClientRow,
  type ClientUser,
} from '../lib/api-clients';

function Pill({ children }: { children: string }) {
  return (
    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs font-medium text-slate-600">
      {children}
    </span>
  );
}

function UpgradeCard() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Clients</CardTitle>
        <CardDescription>Give each client a login to read their reports</CardDescription>
      </CardHeader>
      <CardContent>
        <div className="flex flex-col items-center py-8 text-center">
          <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-slate-100">
            <Lock className="h-5 w-5 text-slate-500" aria-hidden />
          </div>
          <p className="font-semibold text-slate-900">
            Clients are part of the {planFamilyLabel('agency')} plans
          </p>
          <p className="mt-1 max-w-sm text-sm text-slate-500">
            Group your sites by client and invite client users. They see the results of their sites
            under your name and your colors, and they cannot change anything.
          </p>
          <Button asChild className="mt-4">
            <Link href="/pricing" data-testid="button-clients-upgrade">
              See plans
            </Link>
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

const refreshAll = refreshClientData;

function AddClientForm() {
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const create = useMutation({
    mutationFn: clientsApi.create,
    onSuccess: () => {
      setName('');
      setError(null);
    },
    onError: (err: unknown) => setError(messageOf(err, 'We could not add the client.')),
    onSettled: () => queryClient.invalidateQueries({ queryKey: CLIENTS_KEY }),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (name.trim()) create.mutate(name.trim());
  };

  return (
    <form onSubmit={submit} className="space-y-2">
      <Label htmlFor="client-name" className="text-slate-600">
        Client name
      </Label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          id="client-name"
          autoComplete="off"
          placeholder="Northwind Ltd"
          maxLength={120}
          value={name}
          disabled={create.isPending}
          onChange={(e) => setName(e.target.value)}
          className="sm:max-w-sm"
        />
        <Button type="submit" disabled={create.isPending || !name.trim()}>
          {create.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />}
          Add client
        </Button>
      </div>
      {error && <ErrorNote>{error}</ErrorNote>}
    </form>
  );
}

/** The sites that have an old client name and no client. */
const hasLooseName = (d: Domain) => !!d.clientName?.trim() && !d.client;

function FromNames() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const make = useMutation({
    mutationFn: clientsApi.fromNames,
    onSuccess: ({ created, sitesAdded }) =>
      toast(
        created === 0 && sitesAdded === 0
          ? { title: 'No new client', description: 'Every client name already has a client.' }
          : {
              title: `${plural(created, 'client', 'clients')} created, ${plural(sitesAdded, 'site', 'sites')} added`,
            },
      ),
    onError: (err: unknown) =>
      toast({
        title: 'We could not create the clients',
        description: messageOf(err, 'Nothing changed. Try again in a moment.'),
        variant: 'destructive',
      }),
    onSettled: () => refreshAll(queryClient),
  });

  return (
    <Alert className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm">
        Some of your sites have a client name from the PDF report, but no client yet.
      </p>
      <Button
        variant="outline"
        size="sm"
        className="h-auto whitespace-normal text-left"
        disabled={make.isPending}
        onClick={() => make.mutate()}
      >
        {make.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />}
        Create clients from your existing client names
      </Button>
    </Alert>
  );
}

function RenameForm({ client, onDone }: { client: ClientRow; onDone: () => void }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(client.name);
  const [error, setError] = useState<string | null>(null);
  const rename = useMutation({
    mutationFn: (next: string) => clientsApi.rename(client.id, next),
    onSuccess: onDone,
    onError: (err: unknown) => setError(messageOf(err, 'We could not rename the client.')),
    onSettled: () => refreshAll(queryClient),
  });
  const id = `rename-${client.id}`;

  return (
    <form
      className="w-full space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        if (name.trim() && name.trim() !== client.name) rename.mutate(name.trim());
        else if (name.trim() === client.name) onDone();
      }}
    >
      <Label htmlFor={id} className="sr-only">
        New name of {client.name}
      </Label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          id={id}
          autoComplete="off"
          maxLength={120}
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="sm:max-w-sm"
        />
        <Button type="submit" size="sm" disabled={rename.isPending || !name.trim()}>
          Save name
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
      {error && <ErrorNote>{error}</ErrorNote>}
    </form>
  );
}

function DeleteClientDialog({
  client,
  onClose,
}: {
  client: ClientRow | null;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const remove = useMutation({
    mutationFn: (id: string) => clientsApi.remove(id),
    onSuccess: () => toast({ title: 'Client deleted' }),
    onError: (err: unknown) =>
      toast({
        title: 'We could not delete the client',
        description: messageOf(err, 'Nothing changed. Try again in a moment.'),
        variant: 'destructive',
      }),
    onSettled: () => refreshAll(queryClient),
  });
  const users = client?.users ?? [];

  return (
    <AlertDialog open={client !== null} onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete {client?.name}?</AlertDialogTitle>
          <AlertDialogDescription>
            {users.length > 0
              ? `These client users lose access now: ${users.map((u) => `${u.name} (${u.email})`).join(', ')}. `
              : 'No client user loses access. '}
            Open invites are cancelled. Your sites and their reports stay in your account.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => {
              if (client) remove.mutate(client.id);
            }}
          >
            Delete client
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** Tick the sites of the client. A site of another client moves here on save. */
function SitePicker({
  client,
  domains,
  onClose,
}: {
  client: ClientRow;
  domains: Domain[];
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [picked, setPicked] = useState(() => new Set(client.domainIds));
  const [error, setError] = useState<string | null>(null);
  const save = useMutation({
    // Exactly the picked ids: a saved site that the list does not hold stays, and an empty
    // list is only what the owner chose.
    mutationFn: () => clientsApi.setSites(client.id, [...picked]),
    onSuccess: async () => {
      await refreshAll(queryClient);
      onClose();
    },
    onError: (err: unknown) => setError(messageOf(err, 'We could not save the sites.')),
  });
  const toggle = (id: string, on: boolean) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Sites of {client.name}</DialogTitle>
          <DialogDescription>
            This client sees the sites that you tick. A site belongs to one client. A paused site
            stays hidden from the client until you unpause it.
          </DialogDescription>
        </DialogHeader>
        {domains.length === 0 ? (
          <p className="text-sm text-slate-500">You have no site yet.</p>
        ) : (
          <ul className="max-h-72 list-none space-y-1 overflow-y-auto p-0">
            {domains.map((d) => (
              <li key={d.id}>
                <label className="flex cursor-pointer items-center gap-3 rounded-lg px-2 py-2 hover:bg-slate-50">
                  <input
                    type="checkbox"
                    value={d.id}
                    checked={picked.has(d.id)}
                    onChange={(e) => toggle(d.id, e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300"
                  />
                  <span className="min-w-0 flex-1 break-all text-sm text-slate-900">
                    {d.hostname}
                  </span>
                  {d.pausedAt && <Pill>Paused</Pill>}
                  {d.client && d.client.id !== client.id && <Pill>{`In ${d.client.name}`}</Pill>}
                </label>
              </li>
            ))}
          </ul>
        )}
        {error && <ErrorNote>{error}</ErrorNote>}
        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={save.isPending} onClick={() => save.mutate()}>
            {save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />}
            Save sites
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Person({
  name,
  note,
  tag,
  children,
}: {
  name: string;
  note: string;
  tag?: string;
  children: React.ReactNode;
}) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3">
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <span className="break-all font-medium text-slate-900">{name}</span>
          {tag && <Pill>{tag}</Pill>}
        </div>
        <div className="break-words text-sm text-slate-500">{note}</div>
      </div>
      <div className="flex items-center gap-2">{children}</div>
    </li>
  );
}

function UserRow({ client, user }: { client: ClientRow; user: ClientUser }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [confirming, setConfirming] = useState(false);
  const remove = useMutation({
    mutationFn: () => clientsApi.removeUser(client.id, user.userId),
    onSuccess: () => toast({ title: 'Client user removed' }),
    onError: (err: unknown) =>
      toast({
        title: 'We could not remove the client user',
        description: messageOf(err, 'Nothing changed. Try again in a moment.'),
        variant: 'destructive',
      }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: CLIENTS_KEY }),
  });
  return (
    <Person name={user.name} note={user.email} tag={user.suspended ? 'Off' : undefined}>
      <Button
        variant="outline"
        size="sm"
        disabled={remove.isPending}
        aria-label={`Remove ${user.name}`}
        onClick={() => setConfirming(true)}
      >
        <UserMinus className="mr-1.5 h-3.5 w-3.5" aria-hidden />
        Remove
      </Button>
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {user.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              {user.name} loses access to the reports of {client.name}. You can invite them again.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => remove.mutate()}>
              Remove client user
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Person>
  );
}

function InviteRow({ client, invite }: { client: ClientRow; invite: ClientInvite }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const refresh = () => queryClient.invalidateQueries({ queryKey: CLIENTS_KEY });
  const fail = (err: unknown) =>
    toast({
      title: 'This did not work',
      description: messageOf(err, 'Try again in a moment.'),
      variant: 'destructive',
    });
  const resend = useMutation({
    mutationFn: () => clientsApi.resend(client.id, invite.id),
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
    mutationFn: () => clientsApi.cancel(client.id, invite.id),
    onSuccess: () => toast({ title: 'Invite cancelled' }),
    onError: fail,
    onSettled: refresh,
  });
  const busy = resend.isPending || cancel.isPending;

  return (
    <Person
      name={invite.email}
      note={
        invite.expired
          ? 'Expired. Resend it to open it again.'
          : `Invited. Open until ${formatBillingDate(invite.expiresAt)}.`
      }
      tag={invite.expired ? 'Expired' : 'Invited'}
    >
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
    </Person>
  );
}

function InviteForm({ client }: { client: ClientRow }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const invite = useMutation({
    mutationFn: (to: string) => clientsApi.invite(client.id, to),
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
    onSettled: () => queryClient.invalidateQueries({ queryKey: CLIENTS_KEY }),
  });
  const id = `invite-${client.id}`;

  return (
    <form
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        if (email.trim()) invite.mutate(email.trim());
      }}
    >
      <Label htmlFor={id} className="text-slate-600">
        Invite a client user to {client.name}
      </Label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          id={id}
          type="email"
          autoComplete="off"
          placeholder="name@client.com"
          value={email}
          disabled={invite.isPending}
          onChange={(e) => setEmail(e.target.value)}
          className="sm:max-w-sm"
        />
        <Button
          type="submit"
          aria-label={`Send invite to ${client.name}`}
          disabled={invite.isPending || !email.trim()}
        >
          {invite.isPending ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />
          ) : (
            <Mail className="mr-2 h-4 w-4" aria-hidden />
          )}
          Send invite
        </Button>
      </div>
      {error && <ErrorNote>{error}</ErrorNote>}
    </form>
  );
}

interface ClientCardProps {
  client: ClientRow;
  /** The site list, or null while it loads or when it failed. The picker needs it. */
  domains: Domain[] | null;
  onDelete: (client: ClientRow) => void;
  /** True for 2 s after a link to this card (`#client-<id>`) scrolled to it. */
  marked?: boolean;
}

function ClientCard({ client, domains, onDelete, marked = false }: ClientCardProps) {
  const [renaming, setRenaming] = useState(false);
  const [picking, setPicking] = useState(false);
  const sites = (domains ?? []).filter((d) => client.domainIds.includes(d.id));

  return (
    <Card
      id={`client-${client.id}`}
      data-testid="client-card"
      data-marked={marked ? 'true' : undefined}
      className={cn(
        'scroll-mt-24 transition-shadow',
        marked && 'ring-2 ring-blue-400 bg-blue-50/40',
      )}
    >
      <CardHeader className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          {renaming ? (
            <RenameForm client={client} onDone={() => setRenaming(false)} />
          ) : (
            <>
              <CardTitle className="break-words text-lg">{client.name}</CardTitle>
              <div className="flex flex-wrap gap-2">
                <ClientReportButton
                  path={clientReportPath(client.id)}
                  label="Download report"
                  ariaLabel={`Download report for ${client.name}`}
                  disabled={client.domainIds.length === 0}
                />
                <Button
                  variant="outline"
                  size="sm"
                  aria-label={`Rename ${client.name}`}
                  onClick={() => setRenaming(true)}
                >
                  <Pencil className="mr-1.5 h-3.5 w-3.5" aria-hidden />
                  Rename
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  aria-label={`Delete ${client.name}`}
                  onClick={() => onDelete(client)}
                >
                  <Trash2 className="mr-1.5 h-3.5 w-3.5" aria-hidden />
                  Delete
                </Button>
              </div>
            </>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-medium text-slate-900">
              {plural(client.domainIds.length, 'site', 'sites')}
            </p>
            <p className="break-words text-sm text-slate-500">
              {client.domainIds.length === 0
                ? 'This client sees no site yet.'
                : domains
                  ? sites.map((s) => s.hostname).join(', ')
                  : ''}
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            aria-label={`Choose sites for ${client.name}`}
            disabled={domains === null}
            onClick={() => setPicking(true)}
          >
            Choose sites
          </Button>
        </div>

        <div>
          <p className="mb-2 text-sm font-medium text-slate-900">Client users</p>
          {client.users.length + client.invites.length > 0 ? (
            <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
              {client.users.map((u) => (
                <UserRow key={u.userId} client={client} user={u} />
              ))}
              {client.invites.map((i) => (
                <InviteRow key={i.id} client={client} invite={i} />
              ))}
            </ul>
          ) : (
            <p className="text-sm text-slate-500">No client user yet.</p>
          )}
        </div>

        <InviteForm client={client} />
      </CardContent>
      {picking && domains && (
        <SitePicker client={client} domains={domains} onClose={() => setPicking(false)} />
      )}
    </Card>
  );
}

const MARK_MS = 2000;

/**
 * The client that a `#client-<id>` link points to: once the list has loaded,
 * scroll to its card and mark it for 2 s. It runs once per load, not on each
 * refetch: after a rename or an invite the hash is still in the URL, and the
 * page must not jump back. It runs in an effect, so the server render never
 * reads `window`.
 */
function useHashMark(clients: ClientRow[] | undefined): string | null {
  const [marked, setMarked] = useState<string | null>(null);
  const latest = useRef(clients);
  // Declared before the effect below, so the effect reads the list of this render.
  useEffect(() => {
    latest.current = clients;
  });
  const loaded = clients !== undefined;
  useEffect(() => {
    if (!loaded) return;
    const id = /^#client-(.+)$/.exec(window.location.hash)?.[1];
    const target = id ? latest.current?.find((c) => c.id === id) : undefined;
    const el = target ? document.getElementById(`client-${target.id}`) : null;
    if (!target || !el) return;
    const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView(calm ? { block: 'start' } : { block: 'start', behavior: 'smooth' });
    setMarked(target.id);
    const timer = setTimeout(() => setMarked(null), MARK_MS);
    return () => clearTimeout(timer);
  }, [loaded]);
  return marked;
}

/** The content of the page, without the site header. The page below wraps it. */
export function ClientsContent() {
  const { user, account } = useAuth();
  const agency = isAgencyPlan(account?.plan);
  const [deleting, setDeleting] = useState<ClientRow | null>(null);
  const clients = useQuery({
    queryKey: CLIENTS_KEY,
    queryFn: clientsApi.list,
    enabled: agency,
    retry: false,
  });
  const sites = useDomainsList(agency);
  const marked = useHashMark(clients.data);

  if (!agency) return <UpgradeCard />;
  if (clients.isLoading) {
    return (
      <div className="flex justify-center py-12">
        <Loader2 className="h-6 w-6 animate-spin text-slate-400" aria-label="Loading the clients" />
      </div>
    );
  }
  if (clients.error || !clients.data) {
    return (
      <ErrorNote>
        {messageOf(clients.error, 'We could not load the clients. Try again in a moment.')}
      </ErrorNote>
    );
  }
  // The brand name of the account owner. Without it a client report has no agency name.
  const showBrandHint =
    (account?.role === 'owner' || account?.role === 'member') && !user?.brandName?.trim();
  // Null until the site list has loaded: no card sends a site list that it does not hold.
  const domains = sites.isSuccess ? sites.data.domains : null;

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Add a client</CardTitle>
          <CardDescription>
            A client groups your sites. Client users read the results of their sites, and they
            cannot change anything.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <AddClientForm />
        </CardContent>
      </Card>

      {sites.isPending && <p className="text-sm text-slate-500">Loading your sites...</p>}
      {sites.isError && (
        <ErrorNote>
          {messageOf(sites.error, 'We could not load your sites. Reload the page to try again.')}
        </ErrorNote>
      )}
      {domains?.some(hasLooseName) && <FromNames />}

      {showBrandHint && clients.data.length > 0 && (
        <p className="text-sm text-slate-500">
          Add your brand name in{' '}
          <Link href="/profile/branding" className="underline underline-offset-2">
            Settings
          </Link>{' '}
          to show it on client reports.
        </p>
      )}

      {clients.data.length === 0 ? (
        <p className="text-sm text-slate-500">No client yet.</p>
      ) : (
        clients.data.map((client) => (
          <ClientCard
            key={client.id}
            client={client}
            domains={domains}
            onDelete={setDeleting}
            marked={client.id === marked}
          />
        ))
      )}

      <DeleteClientDialog client={deleting} onClose={() => setDeleting(null)} />
    </div>
  );
}

export default function ClientsPage() {
  return (
    <AuthGuard>
      <div className="flex min-h-screen flex-col bg-slate-50">
        <Header />
        <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-8">
          <h1 className="mb-6 text-2xl font-bold text-slate-900">Clients</h1>
          <ClientsContent />
        </main>
        <Footer />
      </div>
    </AuthGuard>
  );
}
