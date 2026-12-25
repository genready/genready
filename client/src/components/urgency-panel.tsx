import { ShieldAlert } from 'lucide-react';
import { Link } from 'wouter';
import type { UrgencyTrigger } from '@shared/urgencyTriggers';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { CloudOnly } from '@/components/cloud-only';

interface UrgencyPanelProps {
  triggers: UrgencyTrigger[];
  /** Path of this report. The sign-up page sends the reader back to it. */
  reportPath: string;
  onSignUpClick?: () => void;
}

function lineFor(trigger: UrgencyTrigger, othersShown: boolean): string {
  switch (trigger.key) {
    case 'robots':
      return `robots.txt blocks ${trigger.blocked.length} of ${trigger.total} AI search bots: ${trigger.blocked.join(', ')}`;
    case 'firewall':
      return 'Your server turned away an AI crawler, so it could not read this page';
    case 'jsGap':
      return `AI crawlers miss ${trigger.missingPercent}% of this page because it needs JavaScript`;
    case 'issues': {
      const noun = trigger.count === 1 ? 'issue is open' : 'issues are open';
      const more = othersShown ? 'more ' : '';
      return `${trigger.count} ${more}critical or high-severity ${noun}`;
    }
  }
}

export function UrgencyPanel({ triggers, reportPath, onSignUpClick }: UrgencyPanelProps) {
  if (triggers.length === 0) return null;
  const othersShown = triggers.length > 1;

  return (
    <CloudOnly>
      <Card
        className="print-hide mb-10 border-0 shadow-lg shadow-slate-200/50 rounded-2xl overflow-hidden bg-white"
        data-testid="urgency-panel"
      >
        <CardContent className="p-5 sm:p-6">
          <h2 className="font-semibold text-slate-900">
            This scan found problems that stop AI search from citing this page
          </h2>
          <ul className="mt-3 space-y-2">
            {triggers.map((trigger) => (
              <li key={trigger.key} className="flex items-start gap-2 text-sm text-red-700">
                <ShieldAlert className="h-4 w-4 mt-0.5 shrink-0" aria-hidden />
                <span>{lineFor(trigger, othersShown)}</span>
              </li>
            ))}
          </ul>
          <div className="mt-4">
            <Button asChild onClick={onSignUpClick}>
              <Link href={`/auth/register?returnTo=${encodeURIComponent(reportPath)}`}>
                Sign up free
              </Link>
            </Button>
            <p className="text-xs text-slate-500 mt-2">
              Sign up to get the step-by-step fix checklist for this page. No credit card needed.
            </p>
          </div>
        </CardContent>
      </Card>
    </CloudOnly>
  );
}
