import { useState, useRef } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useLocation, useRoute } from 'wouter';
import { apiRequest } from '@/lib/queryClient';
import { resetCacheAfterSignIn } from '@/lib/auth-session';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import { InlineMessage } from '@/components/ui/inline-message';
import { useTurnstileSiteKey } from '@/hooks/use-turnstile-site-key';
import { LogIn, UserPlus, Brain } from 'lucide-react';
import { Link } from 'wouter';
import { Turnstile, TurnstileInstance } from '@marsidev/react-turnstile';
import { trackEvent } from '@/lib/analytics';
import { authQueryMessage } from '@/lib/auth-query-message';
import { MarketingConsentCheckbox } from '@/components/marketing-consent-checkbox';
import { needsFullPageLoad, postLoginPath } from '@shared/post-login';
import { startGoogleSignIn } from '@/lib/google-sign-in';
import { CloudOnly } from '@/components/cloud-only';
import { selfHost } from '@/lib/self-host';
import { useSignUp, type SignUp } from '@/hooks/use-sign-up';

interface RegisterData {
  username: string;
  password: string;
  email: string;
  turnstileToken?: string;
  marketingConsent?: boolean;
}

interface LoginData {
  username: string;
  password: string;
  turnstileToken?: string;
}

interface FieldErrors {
  username?: string;
  email?: string;
  password?: string;
  general?: string;
}

function parseErrorToField(errorMessage: string): FieldErrors {
  const lowerError = errorMessage.toLowerCase();

  if (
    lowerError.includes('username') &&
    (lowerError.includes('exists') ||
      lowerError.includes('taken') ||
      lowerError.includes('already'))
  ) {
    return { username: errorMessage };
  }
  if (
    lowerError.includes('username') ||
    lowerError.includes('user not found') ||
    lowerError.includes('invalid user')
  ) {
    return { username: errorMessage };
  }
  if (
    lowerError.includes('email') &&
    (lowerError.includes('exists') ||
      lowerError.includes('taken') ||
      lowerError.includes('already') ||
      lowerError.includes('invalid') ||
      lowerError.includes('registered'))
  ) {
    return { email: errorMessage };
  }
  if (
    lowerError.includes('password') ||
    lowerError.includes('credential') ||
    lowerError.includes('incorrect')
  ) {
    return { password: errorMessage };
  }

  return { general: errorMessage };
}

const NO_ANSWER = 'The server did not answer. Reload the page.';

/** The line under "Create Account". None when nobody can create one now. */
function registerIntro({ open, first }: SignUp): string | null {
  if (!open) return null;
  if (first) return 'This server has no account yet. The first account manages the server.';
  if (selfHost()) return 'Create an account on this server.';
  return "Join us and start analyzing your website's AI readiness.";
}

export default function AuthPage() {
  const [, setLocation] = useLocation();
  const [isLoginPage] = useRoute('/auth/login');
  const [isRegisterPage] = useRoute('/auth/register');
  const queryClient = useQueryClient();
  const signUp = useSignUp();
  const intro = isRegisterPage
    ? registerIntro(signUp)
    : 'Welcome back! Please sign in to your account.';
  const [registerSuccess, setRegisterSuccess] = useState(false);
  const [loginSuccess, setLoginSuccess] = useState(false);

  // Default to login if no specific route
  const showLogin = isLoginPage || (!isLoginPage && !isRegisterPage);

  // Check if Turnstile is properly configured (key exists and is not empty/placeholder)
  const siteKey = useTurnstileSiteKey();
  const isTurnstileConfigured =
    siteKey &&
    siteKey.length > 10 &&
    !siteKey.includes('your-') &&
    !siteKey.includes('placeholder');

  // OAuth clients (e.g. the WordPress plugin) pass the site owner's address as ?email=.
  // Read lazily so server rendering, which has no window, still works.
  const [prefillEmail] = useState(() =>
    typeof window === 'undefined'
      ? ''
      : (new URLSearchParams(window.location.search).get('email') ?? ''),
  );

  // Google sign-in sends an unclaimed plugin account here with
  // ?error=set_password. Read lazily: server rendering has no window.
  const [queryMessage] = useState(() =>
    typeof window === 'undefined' ? null : authQueryMessage(window.location.search),
  );

  const [registerData, setRegisterData] = useState<RegisterData>({
    username: '',
    password: '',
    email: prefillEmail,
  });

  const [loginData, setLoginData] = useState<LoginData>({
    username: prefillEmail,
    password: '',
  });

  // One box, above Create Account; Google sign-up reads it too. Unchecked by default.
  const [marketingConsent, setMarketingConsent] = useState(false);

  const [registerErrors, setRegisterErrors] = useState<FieldErrors>({});
  const [loginErrors, setLoginErrors] = useState<FieldErrors>({});

  const [registerTurnstileToken, setRegisterTurnstileToken] = useState<string>('');
  const [loginTurnstileToken, setLoginTurnstileToken] = useState<string>('');
  const registerTurnstileRef = useRef<TurnstileInstance>(null);
  const loginTurnstileRef = useRef<TurnstileInstance>(null);

  // Registration mutation
  const registerMutation = useMutation({
    mutationFn: async (data: RegisterData) => {
      const response = await apiRequest('/api/auth/register', 'POST', data);
      return await response.json();
    },
    onSuccess: (data: any) => {
      void resetCacheAfterSignIn(queryClient);
      trackEvent('signup_completed', { method: 'password' });
      setRegisterSuccess(true);

      // Reset Turnstile
      setRegisterTurnstileToken('');
      registerTurnstileRef.current?.reset();

      const params = new URLSearchParams(window.location.search);
      const redirectUrl = postLoginPath({
        returnTo: params.get('returnTo'),
        plan: params.get('plan'),
        role: data.user?.role,
      });

      // Short delay so user sees the success message before redirect
      setTimeout(() => {
        if (needsFullPageLoad(redirectUrl)) window.location.assign(redirectUrl);
        else setLocation(redirectUrl);
      }, 1500);
    },
    onError: (error: Error) => {
      const fieldErrors = parseErrorToField(error.message);
      setRegisterErrors(fieldErrors);

      // Reset Turnstile to allow retry
      setRegisterTurnstileToken('');
      registerTurnstileRef.current?.reset();
    },
  });

  // Login mutation
  const loginMutation = useMutation({
    mutationFn: async (data: LoginData) => {
      const response = await apiRequest('/api/auth/login', 'POST', data);
      return await response.json();
    },
    onSuccess: (data: any) => {
      void resetCacheAfterSignIn(queryClient);
      setLoginSuccess(true);

      // Reset Turnstile
      setLoginTurnstileToken('');
      loginTurnstileRef.current?.reset();

      const params = new URLSearchParams(window.location.search);
      const redirectUrl = postLoginPath({
        returnTo: params.get('returnTo'),
        plan: params.get('plan'),
        role: data.user?.role,
      });

      // Short delay so user sees the welcome back message
      setTimeout(() => {
        if (needsFullPageLoad(redirectUrl)) window.location.assign(redirectUrl);
        else setLocation(redirectUrl);
      }, 1000);
    },
    onError: (error: Error) => {
      const fieldErrors = parseErrorToField(error.message);
      setLoginErrors(fieldErrors);

      // Reset Turnstile to allow retry
      setLoginTurnstileToken('');
      loginTurnstileRef.current?.reset();
    },
  });

  const handleRegister = (e: React.FormEvent) => {
    e.preventDefault();

    const errors: FieldErrors = {};
    if (!registerData.username) {
      errors.username = 'Username is required';
    }
    if (!registerData.email) {
      errors.email = 'Email is required';
    }
    if (!registerData.password) {
      errors.password = 'Password is required';
    }

    if (Object.keys(errors).length > 0) {
      setRegisterErrors(errors);
      return;
    }

    // In development mode, Turnstile is optional
    const isDevelopment =
      window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';

    // Only require Turnstile token if it's properly configured AND we're not in development
    if (isTurnstileConfigured && !registerTurnstileToken && !isDevelopment) {
      setRegisterErrors({ general: 'Please complete the security verification' });
      return;
    }

    setRegisterErrors({});
    // Send the actual token or undefined - never send a placeholder
    registerMutation.mutate({
      ...registerData,
      turnstileToken: registerTurnstileToken || undefined,
      marketingConsent,
    });
  };

  const handleLogin = (e: React.FormEvent) => {
    e.preventDefault();

    const errors: FieldErrors = {};
    if (!loginData.username) {
      errors.username = 'Email or username is required';
    }
    if (!loginData.password) {
      errors.password = 'Password is required';
    }

    if (Object.keys(errors).length > 0) {
      setLoginErrors(errors);
      return;
    }

    // In development mode or for admin users, Turnstile is optional
    // The server will handle the bypass logic based on the user's role and environment
    const isDevelopment =
      window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';

    // Only require Turnstile token if it's properly configured AND we're not in development
    if (isTurnstileConfigured && !loginTurnstileToken && !isDevelopment) {
      // Don't block the login - let the server validate based on user role
      // Admin users will be allowed to login without Turnstile on the server side
      // Admin users will be allowed to login without Turnstile on the server side
    }

    setLoginErrors({});
    // Send the actual token or undefined - never send a placeholder
    loginMutation.mutate({ ...loginData, turnstileToken: loginTurnstileToken || undefined });
  };

  // One main button on the page: Google, or this form where Google sign-in does not exist.
  const submitVariant = signUp.google ? 'outline' : 'default';

  return (
    <main className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
      <div className="w-full max-w-md">
        {/* Header */}
        <div className="text-center mb-8">
          <img
            src="/attached_assets/uploads/Genready-ai-logo2_1765299151603_12b00670e51c76b7.png"
            alt="GenReady"
            className="w-16 h-16 object-contain mx-auto mb-4"
            data-testid="img-auth-logo"
          />
          <h1 className="text-2xl font-bold text-slate-900">GenReady</h1>
          <p className="text-slate-600 mt-2">Access your AI website analysis dashboard</p>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-center flex items-center justify-center space-x-2">
              {showLogin ? <LogIn className="w-5 h-5" /> : <UserPlus className="w-5 h-5" />}
              <span>{showLogin ? 'Sign In' : 'Create Account'}</span>
            </CardTitle>
            {intro && <CardDescription className="text-center">{intro}</CardDescription>}
          </CardHeader>
          <CardContent>
            {showLogin ? (
              // Login Form
              <div className="space-y-4">
                {queryMessage && <InlineMessage variant="info" message={queryMessage} />}
                {loginSuccess && (
                  <InlineMessage
                    variant="success"
                    title="Welcome back!"
                    message="Login successful. Redirecting…"
                  />
                )}

                {signUp.google && (
                  <>
                    <Button
                      className="w-full h-12 text-base"
                      onClick={() => {
                        const params = new URLSearchParams(window.location.search);
                        startGoogleSignIn({
                          returnTo: params.get('returnTo'),
                          plan: params.get('plan'),
                        });
                      }}
                    >
                      <svg className="w-5 h-5 mr-2" viewBox="0 0 24 24">
                        <path
                          fill="currentColor"
                          d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                        />
                        <path
                          fill="currentColor"
                          d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                        />
                        <path
                          fill="currentColor"
                          d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                        />
                        <path
                          fill="currentColor"
                          d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                        />
                      </svg>
                      Sign in with Google
                    </Button>

                    <div className="relative">
                      <div className="absolute inset-0 flex items-center">
                        <Separator className="w-full" />
                      </div>
                      <div className="relative flex justify-center text-xs uppercase">
                        <span className="bg-background px-2 text-slate-600">
                          Or sign in with email or username
                        </span>
                      </div>
                    </div>
                  </>
                )}

                <form onSubmit={handleLogin} className="space-y-4">
                  <div className="space-y-2">
                    <Label htmlFor="login-username">Email or username</Label>
                    <Input
                      id="login-username"
                      type="text"
                      autoComplete="username"
                      placeholder="you@company.com or your username"
                      value={loginData.username}
                      onChange={(e) => {
                        setLoginData({ ...loginData, username: e.target.value });
                        if (loginErrors.username)
                          setLoginErrors({ ...loginErrors, username: undefined });
                      }}
                      disabled={loginMutation.isPending}
                      className={loginErrors.username ? 'border-red-500' : ''}
                    />
                    {loginErrors.username && (
                      <p className="text-sm text-red-600">{loginErrors.username}</p>
                    )}
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <Label htmlFor="login-password">Password</Label>
                      <Link
                        href="/forgot-password"
                        className="text-xs text-blue-600 hover:text-blue-800 font-medium"
                        data-testid="link-forgot-password"
                      >
                        Forgot password?
                      </Link>
                    </div>
                    <Input
                      id="login-password"
                      type="password"
                      autoComplete="current-password"
                      placeholder="Enter your password"
                      value={loginData.password}
                      onChange={(e) => {
                        setLoginData({ ...loginData, password: e.target.value });
                        if (loginErrors.password)
                          setLoginErrors({ ...loginErrors, password: undefined });
                      }}
                      disabled={loginMutation.isPending}
                      data-testid="input-password"
                      className={loginErrors.password ? 'border-red-500' : ''}
                    />
                    {loginErrors.password && (
                      <p className="text-sm text-red-600">{loginErrors.password}</p>
                    )}
                  </div>

                  {loginErrors.general && (
                    <p className="text-sm text-red-600">{loginErrors.general}</p>
                  )}

                  {isTurnstileConfigured && (
                    <div className="flex justify-center">
                      <Turnstile
                        ref={loginTurnstileRef}
                        siteKey={siteKey!}
                        onSuccess={(token) => {
                          setLoginTurnstileToken(token);
                        }}
                        onError={() => {
                          setLoginTurnstileToken('');
                        }}
                        onExpire={() => {
                          setLoginTurnstileToken('');
                        }}
                        options={{
                          retry: 'auto',
                          retryInterval: 5000,
                        }}
                      />
                    </div>
                  )}

                  <Button
                    type="submit"
                    variant={submitVariant}
                    className="w-full"
                    disabled={loginMutation.isPending}
                    data-testid="button-login"
                  >
                    {loginMutation.isPending ? 'Signing in...' : 'Sign In'}
                  </Button>
                </form>

                {signUp.failed && (
                  <p className="text-center text-sm text-slate-600 mt-6">{NO_ANSWER}</p>
                )}
                {signUp.open && (
                  <div className="text-center text-sm text-slate-600 mt-6">
                    Don't have an account?{' '}
                    <Link
                      href={`/auth/register${window.location.search}`}
                      className="text-blue-600 hover:text-blue-800 font-medium"
                    >
                      Create one here
                    </Link>
                  </div>
                )}
              </div>
            ) : !signUp.open && !registerSuccess ? (
              // A self-hosted copy: closed, or the server has not answered yet. The first
              // account closes sign-up, and its owner must still see that it worked.
              signUp.known && (
                <div className="space-y-4 text-center text-sm text-slate-600">
                  <p>
                    {signUp.failed
                      ? NO_ANSWER
                      : 'Sign-up is closed on this server. Ask its owner for an account.'}
                  </p>
                  <Link
                    href={`/auth/login${window.location.search}`}
                    className="text-blue-600 hover:text-blue-800 font-medium"
                  >
                    Go to sign in
                  </Link>
                </div>
              )
            ) : (
              // Registration Form
              <div className="space-y-4">
                {registerSuccess && (
                  <InlineMessage
                    variant="success"
                    title="Account created!"
                    message="Welcome to GenReady. Redirecting…"
                  />
                )}

                {signUp.google && (
                  <>
                    <Button
                      className="w-full h-12 text-base"
                      onClick={() => {
                        const params = new URLSearchParams(window.location.search);
                        startGoogleSignIn({
                          returnTo: params.get('returnTo'),
                          plan: params.get('plan'),
                          marketing: marketingConsent,
                        });
                      }}
                    >
                      <svg className="w-5 h-5 mr-2" viewBox="0 0 24 24">
                        <path
                          fill="currentColor"
                          d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                        />
                        <path
                          fill="currentColor"
                          d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                        />
                        <path
                          fill="currentColor"
                          d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                        />
                        <path
                          fill="currentColor"
                          d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                        />
                      </svg>
                      Sign up with Google
                    </Button>

                    <div className="relative">
                      <div className="absolute inset-0 flex items-center">
                        <Separator className="w-full" />
                      </div>
                      <div className="relative flex justify-center text-xs uppercase">
                        <span className="bg-background px-2 text-slate-600">
                          Or sign up with username
                        </span>
                      </div>
                    </div>
                  </>
                )}

                <form onSubmit={handleRegister} className="space-y-4">
                  <div className="space-y-2">
                    <Label htmlFor="register-username">Username</Label>
                    <Input
                      id="register-username"
                      type="text"
                      placeholder="Choose a username"
                      value={registerData.username}
                      onChange={(e) => {
                        setRegisterData({ ...registerData, username: e.target.value });
                        if (registerErrors.username)
                          setRegisterErrors({ ...registerErrors, username: undefined });
                      }}
                      disabled={registerMutation.isPending}
                      className={registerErrors.username ? 'border-red-500' : ''}
                    />
                    {registerErrors.username && (
                      <p className="text-sm text-red-600">{registerErrors.username}</p>
                    )}
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="register-email">Email</Label>
                    <Input
                      id="register-email"
                      type="email"
                      placeholder="Enter your email"
                      value={registerData.email}
                      onChange={(e) => {
                        setRegisterData({ ...registerData, email: e.target.value });
                        if (registerErrors.email)
                          setRegisterErrors({ ...registerErrors, email: undefined });
                      }}
                      disabled={registerMutation.isPending}
                      className={registerErrors.email ? 'border-red-500' : ''}
                    />
                    {signUp.first && (
                      <p className="text-xs text-slate-500">
                        Use your own email, because you need it to sign in and to manage this
                        server.
                      </p>
                    )}
                    {registerErrors.email && (
                      <p className="text-sm text-red-600">{registerErrors.email}</p>
                    )}
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="register-password">Password</Label>
                    <Input
                      id="register-password"
                      type="password"
                      autoComplete="new-password"
                      placeholder="Create a password"
                      value={registerData.password}
                      onChange={(e) => {
                        setRegisterData({ ...registerData, password: e.target.value });
                        if (registerErrors.password)
                          setRegisterErrors({ ...registerErrors, password: undefined });
                      }}
                      disabled={registerMutation.isPending}
                      data-testid="input-register-password"
                      className={registerErrors.password ? 'border-red-500' : ''}
                    />
                    <p className="text-xs text-slate-500">
                      Must be at least 8 characters and include an uppercase letter, a lowercase
                      letter, a number and a special character.
                    </p>
                    {registerErrors.password && (
                      <p className="text-sm text-red-600">{registerErrors.password}</p>
                    )}
                  </div>

                  {registerErrors.general && (
                    <p className="text-sm text-red-600">{registerErrors.general}</p>
                  )}

                  {isTurnstileConfigured && (
                    <div className="flex justify-center">
                      <Turnstile
                        ref={registerTurnstileRef}
                        siteKey={siteKey!}
                        onSuccess={(token) => {
                          setRegisterTurnstileToken(token);
                        }}
                        onError={() => {
                          setRegisterTurnstileToken('');
                        }}
                        onExpire={() => {
                          setRegisterTurnstileToken('');
                        }}
                        options={{
                          retry: 'auto',
                          retryInterval: 5000,
                        }}
                      />
                    </div>
                  )}

                  {/* Right above the button, where an email sign-up sees it. Google
                      sign-up above reads the same choice. */}
                  <CloudOnly>
                    <MarketingConsentCheckbox
                      id="register-marketing-consent"
                      checked={marketingConsent}
                      onCheckedChange={setMarketingConsent}
                      disabled={registerMutation.isPending}
                    />
                  </CloudOnly>

                  <Button
                    type="submit"
                    variant={submitVariant}
                    className="w-full"
                    disabled={registerMutation.isPending}
                    data-testid="button-register"
                  >
                    {registerMutation.isPending ? 'Creating account...' : 'Create Account'}
                  </Button>
                </form>

                <div className="text-center text-sm text-slate-600 mt-6">
                  Already have an account?{' '}
                  <Link
                    href={`/auth/login${window.location.search}`}
                    className="text-blue-600 hover:text-blue-800 font-medium"
                  >
                    Sign in here
                  </Link>
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        <div className="text-center mt-6">
          <Button variant="ghost" onClick={() => window.history.back()} className="text-slate-600">
            ← Back
          </Button>
        </div>
      </div>
    </main>
  );
}
