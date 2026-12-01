import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { subscriptionApi, type SubscriptionStatus } from '@/lib/api';
import { SubscriptionContext, type SubscriptionContextValue } from './SubscriptionContext';

const CHECK_RESULT_POLL_MS = 1_000;
const CHECK_RESULT_TIMEOUT_MS = 15_000;
const STATUS_REFRESH_MS = 30_000;

export function SubscriptionProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<SubscriptionStatus | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isChecking, setIsChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(false);

  const refreshStatus = useCallback(async () => {
    const result = await subscriptionApi.getStatus();
    if (mountedRef.current) {
      if (result.data) setStatus(result.data);
      setError(result.error);
      setIsLoading(false);
    }
    return result;
  }, []);

  const checkNow = useCallback(async () => {
    setIsChecking(true);
    try {
      const before = await subscriptionApi.getStatus();
      const previousCheckedAt = before.data?.last_checked_at ?? null;
      const result = await subscriptionApi.checkNow();
      if (result.error) {
        if (mountedRef.current) setError(result.error);
        return result;
      }

      const deadline = Date.now() + CHECK_RESULT_TIMEOUT_MS;
      for (;;) {
        const latest = await refreshStatus();
        if (latest.data && latest.data.last_checked_at !== previousCheckedAt) {
          return { ...result, data: { queued: true, completed: true } };
        }
        if (Date.now() >= deadline || !mountedRef.current) return result;
        await new Promise((resolve) => setTimeout(resolve, CHECK_RESULT_POLL_MS));
      }
    } finally {
      if (mountedRef.current) setIsChecking(false);
    }
  }, [refreshStatus]);

  useEffect(() => {
    mountedRef.current = true;
    void refreshStatus();

    const refreshWhenForegrounded = () => {
      if (document.visibilityState === 'visible') void refreshStatus();
    };
    window.addEventListener('focus', refreshWhenForegrounded);
    document.addEventListener('visibilitychange', refreshWhenForegrounded);
    const interval = window.setInterval(refreshWhenForegrounded, STATUS_REFRESH_MS);

    return () => {
      mountedRef.current = false;
      window.clearInterval(interval);
      window.removeEventListener('focus', refreshWhenForegrounded);
      document.removeEventListener('visibilitychange', refreshWhenForegrounded);
    };
  }, [refreshStatus]);

  const value = useMemo<SubscriptionContextValue>(() => ({
    status,
    isLoading,
    isChecking,
    error,
    refreshStatus,
    checkNow,
  }), [status, isLoading, isChecking, error, refreshStatus, checkNow]);

  return <SubscriptionContext.Provider value={value}>{children}</SubscriptionContext.Provider>;
}
