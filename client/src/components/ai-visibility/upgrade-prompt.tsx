/**
 * The button to the plans on a free account. It sends
 * `ai_visibility_upgrade_prompt_seen` once per mount.
 */
import { useEffect, useRef } from 'react';
import { Link } from 'wouter';
import { trackEvent } from '@/lib/analytics';
import { COPY } from '@/lib/ai-visibility';
import { bodyText, strongText } from './ui';
import { CloudOnly } from '@/components/cloud-only';

export function UpgradePrompt({ domainId }: { domainId: string }) {
  const sent = useRef(false);
  useEffect(() => {
    if (sent.current) return;
    sent.current = true;
    trackEvent('ai_visibility_upgrade_prompt_seen', { domainId });
  }, [domainId]);

  return (
    <CloudOnly>
      <div className="flex flex-col gap-4 px-5 py-5 sm:flex-row sm:items-center sm:px-6">
        <div className="min-w-0 flex-1">
          <h3 className={`font-semibold ${strongText}`}>{COPY.upgradeTitle}</h3>
          <p className={`mt-1 max-w-prose text-sm ${bodyText}`}>{COPY.upgradeText}</p>
        </div>
        <Link
          href="~/pricing"
          data-button
          className="inline-flex shrink-0 items-center justify-center rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-700 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
        >
          {COPY.seePlans}
        </Link>
      </div>
    </CloudOnly>
  );
}
