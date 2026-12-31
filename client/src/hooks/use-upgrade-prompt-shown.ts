import { useEffect, useRef } from 'react';
import type { UpgradeFeature } from '@shared/analyticsEvents';
import { trackEvent } from '@/lib/analytics';
import { selfHost } from '@/lib/self-host';

/**
 * Counts an upgrade prompt, one time for each mount. `shown` is false while a
 * dialog is closed, or while a person cannot see the prompt. A self-hosted copy
 * shows none (CloudOnly), so it counts none.
 */
export function useUpgradePromptShown(feature: UpgradeFeature, shown = true): void {
  const counted = useRef(false);
  useEffect(() => {
    if (!shown || counted.current || selfHost()) return;
    counted.current = true;
    trackEvent('upgrade_prompt_shown', { feature });
  }, [feature, shown]);
}
