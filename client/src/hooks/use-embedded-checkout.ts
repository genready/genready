import { PolarEmbedCheckout } from '@polar-sh/checkout/embed';
import { useState, useCallback, useEffect, useRef } from 'react';
import { useLocation } from 'wouter';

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

  const openCheckout = useCallback(async (planName: string) => {
    setLoading(planName);
    try {
      // 1. Get checkout URL from our API
      const res = await fetch('/api/polar/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ planName }),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        if (res.status === 401) {
          window.location.href = `/auth/login?plan=${planName}&returnTo=/pricing`;
          return;
        }
        throw new Error(data.error || 'Failed to create checkout');
      }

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
      console.error('Checkout error:', error);
      setLoading(null);
      throw error;
    }
  }, [setLocation]);

  return { openCheckout, loading };
}
