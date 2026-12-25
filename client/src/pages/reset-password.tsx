import { useState, useRef, useEffect } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useLocation, useSearch } from 'wouter';
import { apiRequest } from '@/lib/queryClient';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { InlineMessage } from '@/components/ui/inline-message';
import { useTurnstileSiteKey } from '@/hooks/use-turnstile-site-key';
import { KeyRound, Brain } from 'lucide-react';
import { Turnstile, TurnstileInstance } from '@marsidev/react-turnstile';

export default function ResetPasswordPage() {
  const [, setLocation] = useLocation();
  const searchParams = useSearch();
  // The link in the email for an account the WordPress plugin made carries
  // set=1: that person never had a password, so "Reset" would confuse.
  const isFirstPassword = new URLSearchParams(searchParams).get('set') === '1';
  const [password, setPassword] = useState('');
  const turnstileSiteKey = useTurnstileSiteKey();
  const [confirmPassword, setConfirmPassword] = useState('');
  const [turnstileToken, setTurnstileToken] = useState('');
  const [token, setToken] = useState('');
  const [inlineError, setInlineError] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const turnstileRef = useRef<TurnstileInstance>(null);

  useEffect(() => {
    const params = new URLSearchParams(searchParams);
    const resetToken = params.get('token');
    if (resetToken) {
      setToken(resetToken);
    } else {
      setInlineError('No reset token found. Please request a new password reset.');
      setTimeout(() => setLocation('/forgot-password'), 3000);
    }
  }, [searchParams, setLocation]);

  const resetPasswordMutation = useMutation({
    mutationFn: async (data: { token: string; password: string; turnstileToken?: string }) => {
      const response = await apiRequest('/api/auth/reset-password', 'POST', data);
      return await response.json();
    },
    onSuccess: () => {
      setInlineError(null);
      setSuccess(true);
    },
    onError: (error: Error) => {
      setInlineError(error.message || 'Password reset failed. Please try again.');
      turnstileRef.current?.reset();
      setTurnstileToken('');
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setInlineError(null);
    setValidationError(null);

    if (!password || !confirmPassword) {
      setValidationError('Please fill in both password fields.');
      return;
    }
    if (password !== confirmPassword) {
      setValidationError("Passwords don't match. Please make sure both fields are identical.");
      return;
    }
    // null: this copy has no CAPTCHA.
    if (turnstileSiteKey !== null && !turnstileToken) {
      setValidationError('Please complete the security verification.');
      return;
    }

    resetPasswordMutation.mutate({ token, password, turnstileToken: turnstileToken || undefined });
  };

  return (
    <main className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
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
              <span>{isFirstPassword ? 'Set your password' : 'Reset Password'}</span>
            </CardTitle>
            <CardDescription className="text-center">
              Enter your new password below.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {success ? (
              <div className="space-y-4">
                <InlineMessage
                  variant="success"
                  title="Password reset successfully"
                  message="Your password has been updated. You can now sign in with your new password."
                />
                <Button
                  className="w-full"
                  onClick={() => setLocation('/auth/login')}
                  data-testid="button-go-to-login"
                >
                  Sign In
                </Button>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-4">
                {inlineError && (
                  <InlineMessage
                    variant="error"
                    title="Reset failed"
                    message={inlineError}
                    onDismiss={() => setInlineError(null)}
                  />
                )}

                <div className="space-y-2">
                  <Label htmlFor="password">New Password</Label>
                  <Input
                    id="password"
                    type="password"
                    autoComplete="new-password"
                    placeholder="Enter new password (min 8 characters)"
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      setValidationError(null);
                    }}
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
                    onChange={(e) => {
                      setConfirmPassword(e.target.value);
                      setValidationError(null);
                    }}
                    disabled={resetPasswordMutation.isPending}
                    data-testid="input-confirm-password"
                  />
                  {validationError && <p className="text-sm text-red-600">{validationError}</p>}
                </div>

                {turnstileSiteKey && (
                  <div className="flex justify-center">
                    <Turnstile
                      ref={turnstileRef}
                      siteKey={turnstileSiteKey}
                      onSuccess={(token) => setTurnstileToken(token)}
                      onError={() => setTurnstileToken('')}
                      onExpire={() => setTurnstileToken('')}
                    />
                  </div>
                )}

                <Button
                  type="submit"
                  className="w-full"
                  disabled={resetPasswordMutation.isPending}
                  data-testid="button-submit"
                >
                  {resetPasswordMutation.isPending
                    ? isFirstPassword
                      ? 'Setting...'
                      : 'Resetting...'
                    : isFirstPassword
                      ? 'Set password'
                      : 'Reset Password'}
                </Button>
              </form>
            )}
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
    </main>
  );
}
