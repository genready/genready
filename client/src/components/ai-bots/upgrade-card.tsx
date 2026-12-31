/** What a paid plan adds, for an account without the feature. */
import { Link } from 'wouter';
import { useUpgradePromptShown } from '@/hooks/use-upgrade-prompt-shown';
import { COPY } from '@/lib/ai-bots';
import { soldPlanNames } from '@/lib/plan-texts';
import { bodyText, primaryButton, strongText } from '../ai-visibility/ui';
import { CloudOnly } from '@/components/cloud-only';

export function UpgradeCard() {
  useUpgradePromptShown('ai_bots');

  return (
    <CloudOnly>
      <div className="flex flex-col gap-4 px-5 py-5 sm:flex-row sm:items-center sm:px-6">
        <div className="min-w-0 flex-1">
          <h3 className={`font-semibold ${strongText}`}>{COPY.upgradeTitle}</h3>
          <p className={`mt-1 max-w-prose text-sm ${bodyText}`}>
            {COPY.upgradeText} Included in the {soldPlanNames()} plans.
          </p>
        </div>
        <Link href="/pricing" data-button className={primaryButton}>
          {COPY.seePlans}
        </Link>
      </div>
    </CloudOnly>
  );
}
