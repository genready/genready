import { useId, useRef } from 'react';
import { useAuth } from '@/hooks/use-auth';
import { useAvatarUpload } from '@/hooks/use-avatar-upload';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import { Camera, Mail, User, Shield, Key, Loader2, LucideIcon } from 'lucide-react';
import { SiGoogle as GoogleIcon } from 'react-icons/si';
import { DeleteAccountSection } from '@/components/delete-account-section';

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

export default function ProfileAccount() {
  const { user } = useAuth();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const uploadAvatarMutation = useAvatarUpload();

  const isGoogleUser = !!user?.googleId && !user?.hasPassword;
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
          <CardTitle>Profile Information</CardTitle>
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
      {user && user.role !== 'admin' && (
        <DeleteAccountSection email={user.email} hasPassword={!!user.hasPassword} />
      )}
    </div>
  );
}
