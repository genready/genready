import { useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useAuth } from "@/hooks/use-auth";
import { useAvatarUpload } from "@/hooks/use-avatar-upload";
import { useMutation } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { Header } from "@/components/header";
import { Footer } from "@/components/footer";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { InlineMessage } from "@/components/ui/inline-message";
import { Camera, Mail, User, Shield, Key, Loader2, Check, LucideIcon, CreditCard, ExternalLink } from "lucide-react";
import { PLANS, type PlanName } from "@shared/plans";
import { Link } from "wouter";
import { SiGoogle as GoogleIcon } from "react-icons/si";

interface ProfileFieldProps {
  icon: LucideIcon;
  label: string;
  value: string;
  testId: string;
}

function ProfileField({ icon: Icon, label, value, testId }: ProfileFieldProps) {
  return (
    <div className="space-y-2">
      <Label className="flex items-center gap-2 text-slate-600">
        <Icon className="h-4 w-4" />
        {label}
      </Label>
      <Input
        value={value}
        disabled
        className="bg-slate-50"
        data-testid={testId}
      />
    </div>
  );
}

const passwordSchema = z.object({
  currentPassword: z.string().min(1, "Current password is required"),
  newPassword: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .regex(/[A-Z]/, "Password must contain an uppercase letter")
    .regex(/[a-z]/, "Password must contain a lowercase letter")
    .regex(/[0-9]/, "Password must contain a number")
    .regex(/[^A-Za-z0-9]/, "Password must contain a special character"),
  confirmPassword: z.string().min(1, "Please confirm your password"),
}).refine((data) => data.newPassword === data.confirmPassword, {
  message: "Passwords don't match",
  path: ["confirmPassword"],
});

type PasswordFormValues = z.infer<typeof passwordSchema>;

export default function Profile() {
  const [, setLocation] = useLocation();
  const { user, isAuthenticated, isLoading: authLoading } = useAuth();
  const [passwordChangeStatus, setPasswordChangeStatus] = useState<
    { variant: 'success' | 'error'; message: string } | null
  >(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const uploadAvatarMutation = useAvatarUpload();

  const form = useForm<PasswordFormValues>({
    resolver: zodResolver(passwordSchema),
    defaultValues: {
      currentPassword: "",
      newPassword: "",
      confirmPassword: "",
    },
  });

  useEffect(() => {
    if (!authLoading && !isAuthenticated) {
      setLocation("/auth/login");
    }
  }, [authLoading, isAuthenticated, setLocation]);

  const changePasswordMutation = useMutation({
    mutationFn: async (data: { currentPassword: string; newPassword: string }) => {
      const res = await apiRequest("/api/profile/change-password", "POST", data);
      return res.json();
    },
    onSuccess: () => {
      form.reset();
      setPasswordChangeStatus({
        variant: 'success',
        message: 'Your password has been updated successfully.',
      });
    },
    onError: (error: Error) => {
      setPasswordChangeStatus({
        variant: 'error',
        message: error.message.includes(':')
          ? error.message.split(':')[1].trim()
          : error.message,
      });
    },
  });

  const handleAvatarClick = () => {
    fileInputRef.current?.click();
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      uploadAvatarMutation.mutate(file);
    }
  };

  const onPasswordSubmit = (values: PasswordFormValues) => {
    changePasswordMutation.mutate({
      currentPassword: values.currentPassword,
      newPassword: values.newPassword,
    });
  };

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

  const isGoogleUser = !!user?.googleId && !user?.hasPassword;
  const hasPassword = !!user?.hasPassword;
  const accountType = user?.googleId ? "Google Account" : "Email & Password";

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <Header />
      <main className="max-w-3xl mx-auto px-4 py-8 flex-1 w-full">
        <h1 className="text-2xl font-bold text-slate-900 mb-6" data-testid="text-profile-title">
          Profile Settings
        </h1>

        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Profile Information</CardTitle>
              <CardDescription>
                Your account details and profile picture
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="flex items-center gap-6">
                <div className="relative group">
                  <Avatar className="h-24 w-24">
                    <AvatarImage src={user?.avatar || undefined} alt={user?.name} />
                    <AvatarFallback className="text-2xl">
                      {user?.name?.charAt(0)?.toUpperCase() || "U"}
                    </AvatarFallback>
                  </Avatar>
                  <button
                    onClick={handleAvatarClick}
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
                      ? "Your avatar is synced from your Google account. Click to upload a custom one."
                      : "Click on the avatar to upload a new picture"}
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
                  value={user?.username || user?.name || ""}
                  testId="input-username"
                />
                <ProfileField
                  icon={Mail}
                  label="Email Address"
                  value={user?.email || ""}
                  testId="input-email"
                />
                <div className="space-y-2">
                  <Label className="flex items-center gap-2 text-slate-600">
                    <Shield className="h-4 w-4" />
                    Role
                  </Label>
                  <div>
                    <Badge variant={user?.role === "admin" ? "default" : "secondary"}>
                      {user?.role}
                    </Badge>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Subscription & Billing */}
          <Card>
            <CardHeader>
              <CardTitle>Subscription & Billing</CardTitle>
              <CardDescription>
                Your current plan and billing management
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center justify-between p-4 bg-slate-50 rounded-lg">
                <div className="flex items-center gap-3">
                  <CreditCard className="h-5 w-5 text-slate-600" />
                  <div>
                    <p className="font-medium text-slate-900">
                      {PLANS[(user?.plan as PlanName) || 'free']?.label || 'Free'} Plan
                    </p>
                    <p className="text-sm text-slate-500">
                      {PLANS[(user?.plan as PlanName) || 'free']?.description || ''}
                    </p>
                  </div>
                </div>
                <Badge variant={user?.plan && user.plan !== 'free' ? 'default' : 'secondary'}>
                  {user?.plan && user.plan !== 'free'
                    ? `$${PLANS[(user.plan as PlanName)]?.monthlyPrice}/mo`
                    : 'Free'}
                </Badge>
              </div>

              <div className="flex gap-3">
                {user?.plan && user.plan !== 'free' ? (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={async () => {
                      try {
                        const res = await fetch('/api/polar/portal', {
                          credentials: 'include',
                        });
                        const data = await res.json();
                        if (data.portalUrl) {
                          window.location.href = data.portalUrl;
                        } else {
                          alert(data.error || 'Could not open billing portal');
                        }
                      } catch {
                        alert('Failed to open billing portal');
                      }
                    }}
                  >
                    <ExternalLink className="mr-2 h-4 w-4" />
                    Manage Subscription
                  </Button>
                ) : (
                  <Link href="/pricing">
                    <Button variant="outline" size="sm">
                      <ExternalLink className="mr-2 h-4 w-4" />
                      View Plans
                    </Button>
                  </Link>
                )}
              </div>
            </CardContent>
          </Card>

          {hasPassword && (
            <Card>
              <CardHeader>
                <CardTitle>Change Password</CardTitle>
                <CardDescription>
                  Update your password to keep your account secure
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
                            Must be at least 8 characters with uppercase, lowercase, number, and special character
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
          )}

          {isGoogleUser && (
            <Card>
              <CardHeader>
                <CardTitle>Password</CardTitle>
                <CardDescription>
                  Password settings for your account
                </CardDescription>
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
          )}
        </div>
      </main>
      <Footer />
    </div>
  );
}
