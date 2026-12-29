import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { CloudOnly } from '@/components/cloud-only';
import { getScanCounterState } from '@/lib/scan-counter-text';
import { ANON_SCANS_PER_DAY_PER_IP, PLANS } from '@shared/plans';

type Usage = Parameters<typeof getScanCounterState>[0];

/** Below a report: asks a visitor to create an account when no free scan is left today. */
export function ReportSignupBanner({ usage }: { usage: Usage }) {
  if (getScanCounterState(usage).kind !== 'used-up') return null;
  return (
    <CloudOnly>
      <div className="print-hide mt-8">
        <Card className="border border-blue-100 bg-gradient-to-r from-blue-50/80 to-slate-50 rounded-xl shadow-sm">
          <CardContent className="flex flex-col sm:flex-row items-center justify-between gap-4 p-6 sm:p-8">
            <div className="text-center sm:text-left">
              <h2 className="text-lg font-semibold text-slate-900 mb-1">Want to keep going?</h2>
              <p className="text-sm text-slate-500">
                You have used your {ANON_SCANS_PER_DAY_PER_IP} free scans for today. Create a free
                account for {PLANS.free.scansPerDayPerUser} scans a day.
              </p>
            </div>
            <Button
              // Under every tab, and a tab can have its own main button.
              variant="outline"
              className="shrink-0 bg-white px-6"
              onClick={() => {
                const returnUrl = encodeURIComponent(
                  window.location.pathname + window.location.search,
                );
                window.location.href = `/auth/register?returnTo=${returnUrl}`;
              }}
            >
              Create free account
            </Button>
          </CardContent>
        </Card>
      </div>
    </CloudOnly>
  );
}
