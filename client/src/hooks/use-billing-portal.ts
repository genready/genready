import { useCallback, useState } from 'react';

/**
 * Shared hook for opening the Polar billing portal.
 * Deduplicates the inline onClick handlers in dashboard.tsx and billing.tsx.
 */
export function useBillingPortal() {
  const [isLoading, setIsLoading] = useState(false);
  const [noSubscription, setNoSubscription] = useState(false);

  const openPortal = useCallback(async () => {
    if (isLoading) return;
    setIsLoading(true);
    try {
      const res = await fetch('/api/polar/portal', { credentials: 'include' });
      const data = await res.json();
      if (data.portalUrl) {
        window.location.href = data.portalUrl;
      } else if (res.status === 404) {
        // Local plan state says paid but Polar has no matching customer/subscription
        // (e.g. a missed webhook) - point the user at pricing instead of a raw alert.
        setNoSubscription(true);
      } else {
        alert(data.error || 'Could not open billing portal');
      }
    } catch {
      alert('Failed to open billing portal');
    } finally {
      setIsLoading(false);
    }
  }, [isLoading]);

  const closeNoSubscriptionDialog = useCallback(() => setNoSubscription(false), []);

  return { openPortal, isLoading, noSubscription, closeNoSubscriptionDialog };
}
