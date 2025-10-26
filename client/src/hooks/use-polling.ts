import { useState, useEffect, useRef, useCallback } from 'react';

interface UsePollingOptions {
  initialInterval?: number;
  maxInterval?: number;
  backoffFactor?: number;
  maxRetries?: number;
  shouldStop?: (data: any) => boolean;
  onError?: (error: any, retryCount: number) => void;
}

export function usePolling<T>(
  fetchFn: () => Promise<T>,
  options: UsePollingOptions = {}
) {
  const {
    initialInterval = 2000,
    maxInterval = 30000,
    backoffFactor = 1.5,
    maxRetries = 10,
    shouldStop = () => false,
    onError
  } = options;

  const [data, setData] = useState<T | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<any>(null);
  const [retryCount, setRetryCount] = useState(0);
  
  const intervalRef = useRef<NodeJS.Timeout | null>(null);
  const currentIntervalRef = useRef(initialInterval);
  const isMountedRef = useRef(true);

  const poll = useCallback(async () => {
    if (!isMountedRef.current) return;

    try {
      setIsLoading(true);
      const result = await fetchFn();
      
      if (!isMountedRef.current) return;
      
      setData(result);
      setError(null);
      setIsLoading(false);
      
      // Check if we should stop polling
      if (shouldStop(result)) {
        if (intervalRef.current) {
          clearTimeout(intervalRef.current);
          intervalRef.current = null;
        }
        return;
      }

      // Reset interval on success
      currentIntervalRef.current = initialInterval;
      setRetryCount(0);

      // Schedule next poll
      if (isMountedRef.current) {
        intervalRef.current = setTimeout(poll, currentIntervalRef.current);
      }
    } catch (err) {
      if (!isMountedRef.current) return;
      
      setError(err);
      setIsLoading(false);
      
      const newRetryCount = retryCount + 1;
      setRetryCount(newRetryCount);
      
      if (onError) {
        onError(err, newRetryCount);
      }

      // Stop if max retries reached
      if (newRetryCount >= maxRetries) {
        if (intervalRef.current) {
          clearTimeout(intervalRef.current);
          intervalRef.current = null;
        }
        return;
      }

      // Apply exponential backoff
      currentIntervalRef.current = Math.min(
        currentIntervalRef.current * backoffFactor,
        maxInterval
      );

      // Schedule retry with backoff
      if (isMountedRef.current) {
        intervalRef.current = setTimeout(poll, currentIntervalRef.current);
      }
    }
  }, [fetchFn, shouldStop, initialInterval, maxInterval, backoffFactor, maxRetries, retryCount, onError]);

  // Start polling on mount
  useEffect(() => {
    isMountedRef.current = true;
    poll();

    return () => {
      isMountedRef.current = false;
      if (intervalRef.current) {
        clearTimeout(intervalRef.current);
        intervalRef.current = null;
      }
    };
  }, []); // Empty deps to run only once

  // Manual refetch function
  const refetch = useCallback(() => {
    currentIntervalRef.current = initialInterval;
    setRetryCount(0);
    if (intervalRef.current) {
      clearTimeout(intervalRef.current);
    }
    poll();
  }, [poll, initialInterval]);

  return {
    data,
    isLoading,
    error,
    refetch,
    retryCount,
    isPolling: intervalRef.current !== null
  };
}