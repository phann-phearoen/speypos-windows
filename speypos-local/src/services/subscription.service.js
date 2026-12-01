import { getJSON } from './settings.service.js';
import { readSubscriptionClock } from './subscription.clock.js';
import {
  evaluate,
  REASON_MANUAL,
  selectApplicableSnapshot,
  serializeSnapshot,
  trialEndsAt,
} from './subscription.policy.js';
import * as subscriptionRepo from '../storage/repositories/subscription.repo.js';
import { logger } from '../utils/logger.js';

function getCloudSyncSettings() {
  const settings = getJSON('cloud.sync');
  return settings && typeof settings === 'object' && !Array.isArray(settings) ? settings : {};
}

function asStoreId(value) {
  if (typeof value === 'string') return value.trim() || null;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return null;
}

export async function getSubscriptionStatus({ now = new Date() } = {}) {
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new TypeError('now must be a valid Date');
  }

  const cloudSettings = getCloudSyncSettings();
  const configuredStoreId = asStoreId(cloudSettings.store_id);
  const apiKey = typeof cloudSettings.api_key === 'string' ? cloudSettings.api_key.trim() : '';
  subscriptionRepo.ensureState(now);
  const clock = await readSubscriptionClock({ now, allowNetworkTime: Boolean(apiKey) });
  const state = subscriptionRepo.getState();
  const snapshot = selectApplicableSnapshot({
    snapshot: state.snapshot,
    snapshotStoreId: state.store_id,
    configuredStoreId,
  });
  const firstLaunchAt = Date.parse(state.first_launch_at);
  const accessState = evaluate({
    snapshot,
    effectiveNow: clock.effectiveNowMs,
    firstLaunchAt,
    hasLinkedStoreId: Boolean(configuredStoreId),
  });

  if (subscriptionRepo.recordAccessState(accessState, clock.effectiveNow)) {
    logger.info(`SUBSCRIPTION: state=${accessState}`);
  }

  const trialEndTime = trialEndsAt({
    snapshot,
    hasLinkedStoreId: Boolean(configuredStoreId),
    firstLaunchAt,
  });
  return {
    access_state: accessState,
    subscription: snapshot ? serializeSnapshot(snapshot) : null,
    store_id: configuredStoreId,
    first_launch_at: state.first_launch_at,
    trial_ends_at: trialEndTime === null ? null : new Date(trialEndTime).toISOString(),
    effective_now: clock.effectiveNow.toISOString(),
    clock_rollback_detected: clock.clockRollbackDetected,
    clock_ahead_detected: clock.clockAheadDetected,
    last_checked_at: state.last_checked_at,
    last_check_error: state.last_check_error,
  };
}

export function getRestrictedSubscriptionMessage(subscription) {
  if (
    subscription?.reason === REASON_MANUAL &&
    typeof subscription.message === 'string' &&
    subscription.message.trim()
  ) {
    return subscription.message;
  }
  return 'Subscription access is unavailable.';
}
