import type { SubscriptionStatus } from '@/lib/api';

const DAY_MS = 24 * 60 * 60 * 1000;
const RENEWAL_WARNING_DAYS = 3;

export function daysUntil(deadline: string | null, now: string): number | null {
  if (!deadline) return null;
  const remaining = Date.parse(deadline) - Date.parse(now);
  if (!Number.isFinite(remaining)) return null;
  return Math.max(0, Math.ceil(remaining / DAY_MS));
}

export function interpolate(template: string, values: Record<string, string | number>): string {
  return Object.entries(values).reduce(
    (result, [key, value]) => result.split(`{{${key}}}`).join(String(value)),
    template,
  );
}

export type RenewalNotice =
  | { kind: 'canceled'; days: number }
  | { kind: 'renewal'; days: number };

export function getRenewalNotice(status: SubscriptionStatus): RenewalNotice | null {
  const subscription = status.subscription;
  if (status.access_state !== 'active' || !subscription) return null;
  if (subscription.reason === 'canceled' && subscription.cancel_effective_at) {
    return {
      kind: 'canceled',
      days: daysUntil(subscription.cancel_effective_at, status.effective_now) ?? 0,
    };
  }
  const days = daysUntil(subscription.paid_until, status.effective_now);
  return days !== null && days <= RENEWAL_WARNING_DAYS ? { kind: 'renewal', days } : null;
}
