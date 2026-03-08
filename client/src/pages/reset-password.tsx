import { useState, useRef, useEffect } from "react";
import { useMutation } from "@tanstack/react-query";
import { useLocation, useSearch } from "wouter";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { KeyRound, Brain } from "lucide-react";
import { Turnstile, TurnstileInstance } from "@marsidev/react-turnstile";

export default function ResetPasswordPage() {
  const [, setLocation] = useLocation();
  const searchParams = useSearch();
  const { toast } = useToast();
  const [password, setPassword] = useState('');
  const turnstileSiteKey = import.meta.env.VITE_TURNSTILE_SITE_KEY || '0x4AAAAAAB8wzCT2axbaBqkA';
  const [confirmPassword, setConfirmPassword] = useState('');
  const [turnstileToken, setTurnstileToken] = useState('');
  const [token, setToken] = useState('');
  const turnstileRef = useRef<TurnstileInstance>(null);

  useEffect(() => {
    const params = new URLSearchParams(searchParams);
    const resetToken = params.get('token');
    if (resetToken) {
      setToken(resetToken);
    } else {
      toast({
        title: "Invalid reset link",
        description: "No reset token found. Please request a new password reset.",
        variant: "destructive"
      });
      setTimeout(() => {
        setLocation('/forgot-password');
      }, 2000);
    }
  }, [searchParams, setLocation, toast]);

  const resetPasswordMutation = useMutation({
    mutationFn: async (data: { token: string; password: string; turnstileToken: string }) => {
      const response = await apiRequest('/api/auth/reset-password', 'POST', data);
      return await response.json();
    },
    onSuccess: (data: any) => {
      toast({ 
        title: "Password reset successful", 
        description: data.message
      });
      
      setTimeout(() => {
        setLocation('/auth/login');
      }, 2000);
    },
    onError: (error: Error) => {
      toast({ 
        title: "Reset failed", 
        description: error.message, 
        variant: "destructive" 
      });
      turnstileRef.current?.reset();
      setTurnstileToken('');
    }
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    
    if (!password || !confirmPassword) {
      toast({ 
        title: "Please fill in all fields", 
        variant: "destructive" 
      });
      return;
    }

    if (password !== confirmPassword) {
      toast({ 
        title: "Passwords don't match", 
        description: "Please make sure both passwords are identical",
        variant: "destructive" 
      });
      return;
    }

    if (!turnstileToken) {
      toast({ 
        title: "Please complete the security verification", 
        variant: "destructive" 
      });
      return;
    }
    
    resetPasswordMutation.mutate({ token, password, turnstileToken });
  };

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
      <div className="w-full max-w-md">
        <div className="text-center mb-8">
          <div className="w-16 h-16 bg-gradient-to-br from-blue-600 to-violet-600 rounded-xl mx-auto mb-4 flex items-center justify-center">
            <Brain className="w-8 h-8 text-white" />
          </div>
          <h1 className="text-2xl font-bold text-slate-900">Gen Ready</h1>
          <p className="text-slate-600 mt-2">Create your new password</p>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-center flex items-center justify-center space-x-2">
              <KeyRound className="w-5 h-5" />
              <span>Reset Password</span>
            </CardTitle>
            <CardDescription className="text-center">
              Enter your new password below.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="password">New Password</Label>
                <Input
                  id="password"
                  type="password"
                  autoComplete="new-password"
                  placeholder="Enter new password (min 8 characters)"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  disabled={resetPasswordMutation.isPending}
                  data-testid="input-password"
                />
                <p className="text-xs text-slate-500">
                  Must contain: uppercase, lowercase, number, and special character
                </p>
              </div>

              <div className="space-y-2">
                <Label htmlFor="confirm-password">Confirm Password</Label>
                <Input
                  id="confirm-password"
                  type="password"
                  autoComplete="new-password"
                  placeholder="Confirm new password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  disabled={resetPasswordMutation.isPending}
                  data-testid="input-confirm-password"
                />
              </div>

              <div className="flex justify-center">
                <Turnstile
                  ref={turnstileRef}
                  siteKey={turnstileSiteKey}
                  onSuccess={(token) => setTurnstileToken(token)}
                  onError={() => setTurnstileToken('')}
                  onExpire={() => setTurnstileToken('')}
                />
              </div>

              <Button 
                type="submit" 
                className="w-full"
                disabled={resetPasswordMutation.isPending}
                data-testid="button-submit"
              >
                {resetPasswordMutation.isPending ? 'Resetting...' : 'Reset Password'}
              </Button>
            </form>
          </CardContent>
        </Card>

        <div className="text-center mt-6">
          <Button 
            variant="ghost" 
            onClick={() => setLocation('/')}
            className="text-slate-600"
            data-testid="button-home"
          >
            ← Back to Home
          </Button>
        </div>
      </div>
    </div>
  );
}
