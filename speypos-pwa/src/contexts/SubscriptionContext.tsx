import { createContext } from 'react';
import { subscriptionApi, type SubscriptionStatus } from '@/lib/api';

export interface SubscriptionContextValue {
  status: SubscriptionStatus | null;
  isLoading: boolean;
  isChecking: boolean;
  error: string | null;
  refreshStatus: () => ReturnType<typeof subscriptionApi.getStatus>;
  checkNow: () => ReturnType<typeof subscriptionApi.checkNow>;
}

export const SubscriptionContext = createContext<SubscriptionContextValue | undefined>(undefined);
