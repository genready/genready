import { useState, useRef } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useLocation } from 'wouter';
import { apiRequest } from '@/lib/queryClient';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { InlineMessage } from '@/components/ui/inline-message';
import { ResetWithoutEmail } from '@/components/reset-without-email';
import { useCanEmail } from '@/hooks/use-can-email';
import { useTurnstileSiteKey } from '@/hooks/use-turnstile-site-key';
import { Mail, Brain, CheckCircle2 } from 'lucide-react';
import { Turnstile, TurnstileInstance } from '@marsidev/react-turnstile';

export default function ForgotPasswordPage() {
  const [, setLocation] = useLocation();
  const canEmail = useCanEmail();
  const [email, setEmail] = useState('');
  const [inlineError, setInlineError] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const turnstileSiteKey = useTurnstileSiteKey();
  const [turnstileToken, setTurnstileToken] = useState('');
  const turnstileRef = useRef<TurnstileInstance>(null);

  const requestResetMutation = useMutation({
    mutationFn: async (data: { email: string; turnstileToken?: string }) => {
      const response = await apiRequest('/api/auth/request-reset', 'POST', data);
      return await response.json();
    },
    onSuccess: () => {
      setInlineError(null);
      setSubmitted(true);
    },
    onError: (error: Error) => {
      setInlineError(error.message || 'Something went wrong. Please try again.');
      turnstileRef.current?.reset();
      setTurnstileToken('');
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setInlineError(null);
    setValidationError(null);

    if (!email) {
      setValidationError('Please enter your email address.');
      return;
    }

    // null: this copy has no CAPTCHA.
    if (turnstileSiteKey !== null && !turnstileToken) {
      setValidationError('Please complete the security verification.');
      return;
    }

    requestResetMutation.mutate({ email, turnstileToken: turnstileToken || undefined });
  };

  return (
    <main className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
      <div className="w-full max-w-md">
        <div className="text-center mb-8">
          <div className="w-16 h-16 bg-gradient-to-br from-blue-600 to-violet-600 rounded-xl mx-auto mb-4 flex items-center justify-center">
            <Brain className="w-8 h-8 text-white" />
          </div>
          <h1 className="text-2xl font-bold text-slate-900">Generative Readiness</h1>
          <p className="text-slate-600 mt-2">Reset your password</p>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-center flex items-center justify-center space-x-2">
              <Mail className="w-5 h-5" />
              <span>Forgot Password</span>
            </CardTitle>
            {canEmail && (
              <CardDescription className="text-center">
                Enter your email address and we'll send you instructions to reset your password.
              </CardDescription>
            )}
          </CardHeader>
          <CardContent>
            {canEmail === false ? (
              <ResetWithoutEmail />
            ) : canEmail === undefined ? null : submitted ? (
              <div className="space-y-4">
                <InlineMessage
                  variant="success"
                  title="Check your inbox"
                  message="If an account with that email exists, we've sent a password reset link. The link expires in 1 hour."
                />
                <Button
                  className="w-full"
                  onClick={() => setLocation('/auth/login')}
                  data-testid="button-back-to-login"
                >
                  Back to Sign In
                </Button>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="email">Email Address</Label>
                  <Input
                    id="email"
                    type="email"
                    placeholder="Enter your email"
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      setValidationError(null);
                    }}
                    disabled={requestResetMutation.isPending}
                    className={validationError ? 'border-red-500' : ''}
                    data-testid="input-email"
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

                {inlineError && (
                  <InlineMessage
                    variant="error"
                    title="Request failed"
                    message={inlineError}
                    onDismiss={() => setInlineError(null)}
                  />
                )}

                <Button
                  type="submit"
                  className="w-full"
                  disabled={requestResetMutation.isPending}
                  data-testid="button-submit"
                >
                  {requestResetMutation.isPending ? 'Sending...' : 'Send Reset Instructions'}
                </Button>

                <div className="text-center text-sm text-slate-600 mt-4">
                  Remember your password?{' '}
                  <Button
                    variant="link"
                    className="p-0 h-auto text-blue-600 hover:text-blue-800 font-medium"
                    onClick={() => setLocation('/auth/login')}
                    type="button"
                    data-testid="link-login"
                  >
                    Sign in here
                  </Button>
                </div>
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
