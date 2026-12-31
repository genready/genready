/** The button to the plans on a free account. */
import { Link } from 'wouter';
import { useUpgradePromptShown } from '@/hooks/use-upgrade-prompt-shown';
import { COPY } from '@/lib/ai-visibility';
import { bodyText, strongText } from './ui';
import { CloudOnly } from '@/components/cloud-only';
import { Button } from '@/components/ui/button';

export function UpgradePrompt({ isOpen = true }: { isOpen?: boolean }) {
  useUpgradePromptShown('ai_visibility', isOpen);

  return (
    <CloudOnly>
      <div className="flex flex-col gap-4 px-5 py-5 sm:flex-row sm:items-center sm:px-6">
        <div className="min-w-0 flex-1">
          <h3 className={`font-semibold ${strongText}`}>{COPY.upgradeTitle}</h3>
          <p className={`mt-1 max-w-prose text-sm ${bodyText}`}>{COPY.upgradeText}</p>
        </div>
        <Button asChild className="shrink-0">
          <Link href="/pricing">{COPY.seePlans}</Link>
        </Button>
      </div>
    </CloudOnly>
  );
}
