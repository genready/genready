import { PolarEmbedCheckout } from '@polar-sh/checkout/embed';
import { useState, useCallback, useEffect, useRef } from 'react';
import { useLocation } from 'wouter';
import type { BillingInterval } from '@shared/plans';
import { automatedMark } from '@/lib/automated';
import { apiRequest, ApiError } from '@/lib/queryClient';
import { pricingLoginPath } from '@/lib/pricing-links';

export function useEmbeddedCheckout() {
  const [, setLocation] = useLocation();
  const [loading, setLoading] = useState<string | null>(null);
  const instanceRef = useRef<PolarEmbedCheckout | null>(null);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      instanceRef.current?.close();
    };
  }, []);

  const openCheckout = useCallback(
    async (planName: string, interval: BillingInterval = 'month') => {
      setLoading(planName);
      try {
        // 1. Get checkout URL from our API
        const res = await apiRequest('/api/polar/checkout', 'POST', {
          planName,
          interval,
          ...automatedMark(),
        });
        const { checkoutUrl } = await res.json();

        // 2. Open embedded checkout overlay
        const checkout = await PolarEmbedCheckout.create(checkoutUrl, {
          theme: 'light',
          onLoaded: () => {
            setLoading(null);
          },
        });

        instanceRef.current = checkout;

        // 3. Handle success - navigate to profile
        checkout.addEventListener('success', (event) => {
          event.preventDefault();
          instanceRef.current = null;
          setLocation('/profile?checkout=success');
        });

        // 4. Handle close - reset state
        checkout.addEventListener('close', () => {
          instanceRef.current = null;
          setLoading(null);
        });
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) {
          window.location.href = pricingLoginPath(planName, interval);
          return;
        }
        console.error('Checkout error:', error);
        setLoading(null);
        throw error;
      }
    },
    [setLocation],
  );

  return { openCheckout, loading };
}
