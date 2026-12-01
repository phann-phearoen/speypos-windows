import { daysUntil, getRenewalNotice } from './subscriptionNotices';
import type { SubscriptionStatus } from './api';

const baseStatus: SubscriptionStatus = {
  access_state: 'active',
  subscription: {
    schema_version: 1,
    status: 'active',
    reason: null,
    message: null,
    plan_code: 'monthly',
    plan_name: 'Monthly',
    billing_cycle_id: 'cycle-1',
    paid_until: '2026-08-03T00:00:00.000Z',
    grace_until: '2026-08-10T00:00:00.000Z',
    cancel_effective_at: null,
    next_check_at: '2026-08-01T00:00:00.000Z',
    server_time: '2026-08-01T00:00:00.000Z',
  },
  store_id: 'store-1',
  first_launch_at: '2026-01-01T00:00:00.000Z',
  trial_ends_at: null,
  effective_now: '2026-08-01T00:00:00.000Z',
  clock_rollback_detected: false,
  clock_ahead_detected: false,
  last_checked_at: null,
  last_check_error: null,
};

test('counts remaining valid days up to the exclusive boundary', () => {
  expect(daysUntil('2026-08-03T00:00:00.000Z', '2026-08-01T00:00:00.000Z')).toBe(2);
  expect(daysUntil('invalid', '2026-08-01T00:00:00.000Z')).toBeNull();
});

test('creates a renewal notice only for active subscriptions within three days', () => {
  expect(getRenewalNotice(baseStatus)).toEqual({ kind: 'renewal', days: 2 });
  expect(getRenewalNotice({
    ...baseStatus,
    effective_now: '2026-07-01T00:00:00.000Z',
  })).toBeNull();
});
