import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { useEffect, useState } from 'react';
import { Link } from 'wouter';
import { Sparkles } from 'lucide-react';
import { PLANS, ANON_SCANS_PER_DAY_PER_IP } from '@shared/plans';
import { trackEvent } from '@/lib/analytics';
import { MarketingConsentCheckbox } from '@/components/marketing-consent-checkbox';
import { googleAuthPath } from '@shared/post-login';
import { CloudOnly } from '@/components/cloud-only';

interface SignupPromptDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Why the dialog opened. Sent with the signup_gate_shown event. */
  reason?: SignupGateReason;
}

export type SignupGateReason = 'anon_daily_cap' | 'header_signup';

export function SignupPromptDialog({
  open,
  onOpenChange,
  reason = 'anon_daily_cap',
}: SignupPromptDialogProps) {
  // An account adds the fix checklist on every scan and a higher daily scan
  // allowance than the anonymous cap, for a concrete before/after incentive.
  const moreScans = PLANS.free.scansPerDayPerUser ?? 30;
  // Unchecked by default. Only the Google button uses it here; the email link
  // opens the register page, which has its own box.
  const [marketingConsent, setMarketingConsent] = useState(false);
  useEffect(() => {
    if (open) trackEvent('signup_gate_shown', { reason });
  }, [open, reason]);
  return (
    <CloudOnly>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader className="text-center">
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-blue-50">
              <Sparkles className="h-6 w-6 text-blue-600" />
            </div>
            <DialogTitle className="text-xl">Create a free account</DialogTitle>
            <DialogDescription className="text-base mt-2">
              A free account gives you the fix checklist on every scan and{' '}
              <span className="font-semibold text-slate-900">{moreScans}</span> scans a day. Without
              an account, you get scores only and{' '}
              <span className="font-semibold text-slate-900">{ANON_SCANS_PER_DAY_PER_IP}</span>{' '}
              scans a day. Looking for weekly site checks?{' '}
              <Link href="/pricing" className="text-blue-600 hover:underline">
                See plans
              </Link>
              .
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-3 mt-4">
            <div className="flex flex-col gap-2">
              <MarketingConsentCheckbox
                id="signup-dialog-marketing-consent"
                checked={marketingConsent}
                onCheckedChange={setMarketingConsent}
              />
              <Button
                className="w-full"
                size="lg"
                onClick={() => {
                  window.location.href = googleAuthPath({
                    returnTo: window.location.pathname + window.location.search,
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
            </div>
            <div className="text-center text-sm text-slate-500">
              or{' '}
              <Link href="/auth/register" className="text-blue-600 hover:underline">
                register with email
              </Link>
            </div>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => onOpenChange(false)}
              className="text-slate-500"
            >
              Maybe later
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </CloudOnly>
  );
}
