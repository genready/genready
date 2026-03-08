import { useState, useRef } from "react";
import { useMutation } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Mail, Brain } from "lucide-react";
import { Turnstile, TurnstileInstance } from "@marsidev/react-turnstile";

export default function ForgotPasswordPage() {
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const [email, setEmail] = useState('');
  const turnstileSiteKey = import.meta.env.VITE_TURNSTILE_SITE_KEY || '0x4AAAAAAB8wzCT2axbaBqkA';
  const [turnstileToken, setTurnstileToken] = useState('');
  const turnstileRef = useRef<TurnstileInstance>(null);

  const requestResetMutation = useMutation({
    mutationFn: async (data: { email: string; turnstileToken: string }) => {
      const response = await apiRequest('/api/auth/request-reset', 'POST', data);
      return await response.json();
    },
    onSuccess: (data: any) => {
      toast({ 
        title: "Password reset requested", 
        description: data.message
      });
      setEmail('');
      setTurnstileToken('');
      turnstileRef.current?.reset();
      
      setTimeout(() => {
        setLocation('/auth/login');
      }, 3000);
    },
    onError: (error: Error) => {
      toast({ 
        title: "Request failed", 
        description: error.message, 
        variant: "destructive" 
      });
      turnstileRef.current?.reset();
      setTurnstileToken('');
    }
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    
    if (!email) {
      toast({ 
        title: "Email required", 
        description: "Please enter your email address",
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
    
    requestResetMutation.mutate({ email, turnstileToken });
  };

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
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
            <CardDescription className="text-center">
              Enter your email address and we'll send you instructions to reset your password.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="email">Email Address</Label>
                <Input
                  id="email"
                  type="email"
                  placeholder="Enter your email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  disabled={requestResetMutation.isPending}
                  data-testid="input-email"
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
