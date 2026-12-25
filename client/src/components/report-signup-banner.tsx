import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { CloudOnly } from '@/components/cloud-only';
import { getScanCounterState } from '@/lib/scan-counter-text';
import { PLANS } from '@shared/plans';

type Usage = Parameters<typeof getScanCounterState>[0];

/** Below a report: asks an anonymous reader to create a free account. */
export function ReportSignupBanner({ usage }: { usage: Usage }) {
  return (
    <CloudOnly>
      <div className="print-hide mt-10 mb-4">
        <Card className="border border-blue-100 bg-gradient-to-r from-blue-50/80 to-slate-50 rounded-2xl shadow-sm">
          <CardContent className="flex flex-col sm:flex-row items-center justify-between gap-4 p-6 sm:p-8">
            <div className="text-center sm:text-left">
              <h3 className="text-lg font-semibold text-slate-900 mb-1">Want to keep going?</h3>
              <p className="text-sm text-slate-500">
                {getScanCounterState(usage).label}. Create a free account for the fix checklist on
                every scan and {PLANS.free.scansPerDayPerUser} scans a day.
              </p>
            </div>
            <Button
              variant="primary"
              className="shrink-0 px-6"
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
