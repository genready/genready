import { useEffect, useRef, type ReactNode } from 'react';
import { Route, Switch, useParams } from 'wouter';
import { useQueryClient } from '@tanstack/react-query';
import { AppPage } from '@/components/app-page';
import { DeleteAccountSection } from '@/components/delete-account-section';
import { useAuth } from '@/hooks/use-auth';
import { useToast } from '@/hooks/use-toast';
import { useUsage } from '@/hooks/use-usage';
import { syncPlanWithPolar, refreshPlanQueries } from '@/lib/planSync';
import { ownText } from '@shared/planSentences';
import ProfileDashboard from './profile/dashboard';
import ProfileAccount from './profile/account';
import ProfileBilling from './profile/billing';
import ProfileBranding from './profile/branding';
import ProfilePassword from './profile/password';

/** The pages under /profile. Billing and Branding have an entry of their own in the sidebar. */
export default function Profile() {
  useCheckoutReturn();
  return (
    <Switch>
      <Route path="/profile/billing">
        <AppPage narrow title="Billing">
          <ProfileBilling />
        </AppPage>
      </Route>
      <Route path="/profile/branding">
        <AppPage narrow title="Branding">
          <ProfileBranding />
        </AppPage>
      </Route>
      <Route path="/profile/:part?" component={ProfilePage} />
    </Switch>
  );
}

/** The plan, the account and the password. /profile/account and /profile/password go to their part. */
function ProfilePage() {
  const { part } = useParams<{ part?: string }>();
  const { user } = useAuth();
  const { isLoading } = useUsage();
  // The usage stands above the other parts and pushes them down when it arrives.
  usePartInView(part, !!user && !isLoading);

  return (
    <AppPage narrow title="Profile">
      <div className="space-y-10">
        <ProfilePart id="plan" title={ownText('Plan and usage', 'Usage')}>
          <ProfileDashboard />
        </ProfilePart>
        <ProfilePart id="account" title="Account">
          <ProfileAccount />
        </ProfilePart>
        {(user?.hasPassword || user?.googleId) && (
          <ProfilePart id="password" title="Password">
            <ProfilePassword />
          </ProfilePart>
        )}
        <DeleteAccountSection />
      </div>
    </AppPage>
  );
}

const headingId = (part: string) => `profile-${part}`;

/** Scrolls to the part in the address and puts the focus on its heading. */
function usePartInView(part: string | undefined, isReady: boolean) {
  useEffect(() => {
    const heading = part && isReady ? document.getElementById(headingId(part)) : null;
    heading?.scrollIntoView({ block: 'start' });
    heading?.focus({ preventScroll: true });
  }, [part, isReady]);
}

interface ProfilePartProps {
  id: string;
  title: string;
  children: ReactNode;
}

function ProfilePart({ id, title, children }: ProfilePartProps) {
  return (
    <section aria-labelledby={headingId(id)}>
      <h2
        id={headingId(id)}
        tabIndex={-1}
        className="mb-3 scroll-mt-6 text-lg font-semibold text-slate-900 focus:outline-none"
      >
        {title}
      </h2>
      {children}
    </section>
  );
}

/**
 * Polar sends customers here after payment. Without this they land on a page
 * that looks unchanged - the plan is applied by webhook a moment later, so a
 * stale cached user still reads "free" and it looks like the payment did
 * nothing. Confirm the purchase and refetch the user so the new plan shows.
 */
function useCheckoutReturn() {
  const { isAuthenticated } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const checkoutHandledRef = useRef(false);

  useEffect(() => {
    if (checkoutHandledRef.current || !isAuthenticated) return;

    const params = new URLSearchParams(window.location.search);
    if (params.get('checkout') !== 'success') return;

    checkoutHandledRef.current = true;
    params.delete('checkout');
    const query = params.toString();
    window.history.replaceState({}, '', `${window.location.pathname}${query ? `?${query}` : ''}`);

    toast({
      title: 'Payment received',
      description: 'Your plan is being activated. This can take a few seconds.',
    });

    // Reconcile against Polar rather than just refetching. The upgrade usually
    // arrives by webhook before this redirect, but if that webhook was missed
    // the refetch alone would keep showing the old plan forever - the sync asks
    // Polar directly and fixes it.
    const refresh = async () => {
      await syncPlanWithPolar();
      await refreshPlanQueries(queryClient);
    };

    void refresh();

    // One delayed retry covers the webhook landing just after the redirect,
    // without polling forever.
    const retry = window.setTimeout(() => void refresh(), 5000);

    return () => window.clearTimeout(retry);
  }, [isAuthenticated, toast, queryClient]);
}
