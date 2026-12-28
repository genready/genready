import { useId, useRef } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/hooks/use-auth';
import { useAvatarUpload } from '@/hooks/use-avatar-upload';
import { useCanEmail } from '@/hooks/use-can-email';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import { Switch } from '@/components/ui/switch';
import { useToast } from '@/hooks/use-toast';
import { apiRequest } from '@/lib/queryClient';
import { hasFeature } from '@shared/plans';
import { Camera, Mail, User, Shield, Key, Loader2, LucideIcon } from 'lucide-react';
import { SiGoogle as GoogleIcon } from 'react-icons/si';
import { DeleteAccountSection } from '@/components/delete-account-section';
import { CloudOnly } from '@/components/cloud-only';
import { selfHost } from '@/lib/self-host';
import { CLOUD_CONTACT } from '@shared/selfHost';

interface ProfileFieldProps {
  icon: LucideIcon;
  label: string;
  value: string;
  testId: string;
}

function ProfileField({ icon: Icon, label, value, testId }: ProfileFieldProps) {
  const id = useId();
  return (
    <div className="space-y-2">
      <Label htmlFor={id} className="flex items-center gap-2 text-slate-600">
        <Icon className="h-4 w-4" />
        {label}
      </Label>
      <Input id={id} value={value} disabled className="bg-slate-50" data-testid={testId} />
    </div>
  );
}

/**
 * Marketing email choice. Reads the saved value from the user query. While a
 * save runs, the switch shows the value being saved; if the save fails, the
 * mutation clears and the switch falls back to the saved value.
 */
function MarketingConsentSwitch({ consent }: { consent: boolean }) {
  const id = useId();
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const mutation = useMutation({
    mutationFn: async (next: boolean) => {
      const response = await apiRequest('/api/profile/marketing-consent', 'PUT', {
        consent: next,
      });
      return (await response.json()) as { consent: boolean };
    },
    onSuccess: async (result) => {
      await queryClient.invalidateQueries({ queryKey: ['/api/auth/user'] });
      toast({
        title: result.consent ? 'Subscribed' : 'Unsubscribed',
        description: result.consent
          ? 'You will get product news and offers by email.'
          : 'We removed your marketing consent record. You will get no marketing email.',
      });
    },
    onError: () => {
      toast({
        title: 'Could not save your choice',
        description: 'Your setting did not change. Try again.',
        variant: 'destructive',
      });
    },
  });

  const checked = mutation.isPending ? !!mutation.variables : consent;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">Email preferences</CardTitle>
        <CardDescription>
          We send marketing email only if you agree. You can change this at any time.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="flex items-center justify-between gap-4">
          <Label htmlFor={id} className="cursor-pointer text-slate-700">
            Product news and offers
          </Label>
          <Switch
            id={id}
            checked={checked}
            disabled={mutation.isPending}
            onCheckedChange={(next) => mutation.mutate(next)}
            data-testid="switch-marketing-consent"
          />
        </div>
      </CardContent>
    </Card>
  );
}

/**
 * Regression alert email choice. Same pattern as the marketing switch: the
 * switch shows the value being saved while the save runs, and falls back to the
 * saved value if the save fails.
 */
function RegressionEmailsSwitch({ enabled }: { enabled: boolean }) {
  const id = useId();
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const mutation = useMutation({
    mutationFn: async (next: boolean) => {
      const response = await apiRequest('/api/profile/regression-emails', 'PUT', {
        enabled: next,
      });
      return (await response.json()) as { enabled: boolean };
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['/api/auth/user'] }),
    onError: () => {
      toast({
        title: 'Could not save your choice',
        description: 'Your setting did not change. Try again.',
        variant: 'destructive',
      });
    },
  });

  const checked = mutation.isPending ? !!mutation.variables : enabled;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">Regression alerts</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <Label htmlFor={id} className="cursor-pointer text-slate-700">
              Email me when a fix stops working
            </Label>
            <p className="text-sm text-slate-500">
              GenReady emails you when a serious problem that was gone comes back on a scheduled
              scan or a weekly site check.
            </p>
          </div>
          <Switch
            id={id}
            checked={checked}
            disabled={mutation.isPending}
            onCheckedChange={(next) => mutation.mutate(next)}
            data-testid="switch-regression-emails"
          />
        </div>
      </CardContent>
    </Card>
  );
}

/** In a self-hosted copy: the features that it does not have, and who to ask about them. */
function CloudFeatures() {
  return (
    <p className="text-sm text-slate-600">
      Teams, clients and white-label reports are available in GenReady Cloud. Contact{' '}
      <a href={`mailto:${CLOUD_CONTACT}`} className="font-medium text-blue-700 hover:underline">
        {CLOUD_CONTACT}
      </a>
      .
    </p>
  );
}

export default function ProfileAccount() {
  const { user } = useAuth();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const uploadAvatarMutation = useAvatarUpload();
  const canEmail = useCanEmail();

  const isGoogleUser = !!user?.googleId && !user?.hasPassword;
  // Only the owner can delete an account (the server answers 403 OWNER_ONLY).
  const inTeamOfOwner = !!user?.account && user.account.role !== 'owner';
  const accountType = user?.googleId ? 'Google Account' : 'Email & Password';

  const handleAvatarClick = () => {
    fileInputRef.current?.click();
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      uploadAvatarMutation.mutate(file);
    }
  };

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Your details</CardTitle>
          <CardDescription>Your account details and profile picture</CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="flex items-center gap-6">
            <div className="relative group">
              <Avatar className="h-24 w-24">
                <AvatarImage src={user?.avatar || undefined} alt={user?.name} />
                <AvatarFallback className="text-2xl">
                  {user?.name?.charAt(0)?.toUpperCase() || 'U'}
                </AvatarFallback>
              </Avatar>
              <button
                onClick={handleAvatarClick}
                aria-label="Change profile picture"
                disabled={uploadAvatarMutation.isPending}
                className="absolute inset-0 flex items-center justify-center bg-black/50 rounded-full opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                data-testid="button-change-avatar"
              >
                {uploadAvatarMutation.isPending ? (
                  <Loader2 className="h-6 w-6 text-white animate-spin" />
                ) : (
                  <Camera className="h-6 w-6 text-white" />
                )}
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handleFileChange}
                className="hidden"
                data-testid="input-avatar-file"
              />
            </div>
            <div className="flex-1">
              <p className="text-sm text-slate-500 mb-2">
                {isGoogleUser
                  ? 'Your avatar is synced from your Google account. Click to upload a custom one.'
                  : 'Click on the avatar to upload a new picture'}
              </p>
              <Badge variant="outline" className="flex items-center gap-1 w-fit">
                {user?.googleId ? (
                  <>
                    <GoogleIcon className="h-3 w-3" />
                    {accountType}
                  </>
                ) : (
                  <>
                    <Key className="h-3 w-3" />
                    {accountType}
                  </>
                )}
              </Badge>
            </div>
          </div>

          <Separator />

          <div className="grid gap-4">
            <ProfileField
              icon={User}
              label="Username"
              value={user?.username || user?.name || ''}
              testId="input-username"
            />
            <ProfileField
              icon={Mail}
              label="Email Address"
              value={user?.email || ''}
              testId="input-email"
            />
            <div className="space-y-2">
              <Label className="flex items-center gap-2 text-slate-600">
                <Shield className="h-4 w-4" />
                Role
              </Label>
              <div>
                <Badge variant={user?.role === 'admin' ? 'default' : 'secondary'}>
                  {user?.role}
                </Badge>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>
      <CloudOnly>{user && <MarketingConsentSwitch consent={!!user.marketingConsent} />}</CloudOnly>
      {user && canEmail && hasFeature(user.plan, 'monitoring.alerts') && (
        <RegressionEmailsSwitch enabled={user.regressionEmails !== false} />
      )}
      {selfHost() && <CloudFeatures />}
      {user && user.role !== 'admin' && inTeamOfOwner && (
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Delete account</CardTitle>
            <CardDescription data-testid="text-leave-team-first">
              {user.account?.role === 'client'
                ? 'Leave the client portal first, then you can delete your account.'
                : 'Leave the team first, then you can delete your account.'}
            </CardDescription>
          </CardHeader>
        </Card>
      )}
      {user && user.role !== 'admin' && !inTeamOfOwner && (
        <DeleteAccountSection email={user.email} hasPassword={!!user.hasPassword} />
      )}
    </div>
  );
}
