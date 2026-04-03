import { useCallback, useState } from "react";

/**
 * Shared hook for opening the Polar billing portal.
 * Deduplicates the inline onClick handlers in dashboard.tsx and billing.tsx.
 */
export function useBillingPortal() {
  const [isLoading, setIsLoading] = useState(false);

  const openPortal = useCallback(async () => {
    if (isLoading) return;
    setIsLoading(true);
    try {
      const res = await fetch("/api/polar/portal", { credentials: "include" });
      const data = await res.json();
      if (data.portalUrl) {
        window.location.href = data.portalUrl;
      } else {
        alert(data.error || "Could not open billing portal");
      }
    } catch {
      alert("Failed to open billing portal");
    } finally {
      setIsLoading(false);
    }
  }, [isLoading]);

  return { openPortal, isLoading };
}
