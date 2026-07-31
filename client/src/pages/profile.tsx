import { useEffect, useRef } from 'react';
import { useLocation, Switch, Route } from 'wouter';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/hooks/use-auth';
import { useToast } from '@/hooks/use-toast';
import { syncPlanWithPolar } from '@/lib/planSync';
import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { ProfileLayout } from '@/components/profile-layout';
import { Loader2 } from 'lucide-react';
import ProfileDashboard from './profile/dashboard';
import ProfileAccount from './profile/account';
import ProfileBilling from './profile/billing';
import ProfileBranding from './profile/branding';
import ProfilePassword from './profile/password';

export default function Profile() {
  const [, setLocation] = useLocation();
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const checkoutHandledRef = useRef(false);

  useEffect(() => {
    if (!authLoading && !isAuthenticated) {
      setLocation('/auth/login');
    }
  }, [authLoading, isAuthenticated, setLocation]);

  // Polar sends customers here after payment. Without this they land on a page
  // that looks unchanged - the plan is applied by webhook a moment later, so a
  // stale cached user still reads "free" and it looks like the payment did
  // nothing. Confirm the purchase and refetch the user so the new plan shows.
  useEffect(() => {
    if (checkoutHandledRef.current || authLoading || !isAuthenticated) return;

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
      await queryClient.invalidateQueries({ queryKey: ['/api/auth/user'] });
    };

    void refresh();

    // One delayed retry covers the webhook landing just after the redirect,
    // without polling forever.
    const retry = window.setTimeout(() => void refresh(), 5000);

    return () => window.clearTimeout(retry);
  }, [authLoading, isAuthenticated, toast, queryClient]);

  if (authLoading) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col">
        <Header />
        <div className="flex items-center justify-center flex-1">
          <Loader2 className="h-8 w-8 animate-spin text-slate-400" />
        </div>
        <Footer />
      </div>
    );
  }

  if (!isAuthenticated) {
    return null;
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <Header />
      <main>
        <ProfileLayout>
          <Switch>
            <Route path="/profile" component={ProfileDashboard} />
            <Route path="/profile/account" component={ProfileAccount} />
            <Route path="/profile/billing" component={ProfileBilling} />
            <Route path="/profile/branding" component={ProfileBranding} />
            <Route path="/profile/password" component={ProfilePassword} />
          </Switch>
        </ProfileLayout>
      </main>
      <Footer />
    </div>
  );
}
