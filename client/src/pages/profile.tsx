import { useEffect } from 'react';
import { useLocation, Switch, Route } from 'wouter';
import { useAuth } from '@/hooks/use-auth';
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

  useEffect(() => {
    if (!authLoading && !isAuthenticated) {
      setLocation('/auth/login');
    }
  }, [authLoading, isAuthenticated, setLocation]);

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
