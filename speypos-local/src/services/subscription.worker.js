import { logger } from '../utils/logger.js';
import { getJSON } from './settings.service.js';
import { performHandshake } from './cloudHandshake.service.js';
import {
  evaluate,
  sanitizeCheckErrorCode,
  selectApplicableSnapshot,
  shouldRunCheck,
} from './subscription.policy.js';
import { getUptimeReading, readSubscriptionClock } from './subscription.clock.js';
import * as subscriptionRepo from '../storage/repositories/subscription.repo.js';

export const SUBSCRIPTION_STARTUP_DELAY_MS = 5_000;
export const SUBSCRIPTION_INTERVAL_MS = 15 * 60 * 1000;

let startupTimer = null;
let periodicTimer = null;
let currentCheck = null;

function getCloudSyncSettings() {
  const settings = getJSON('cloud.sync');
  return settings && typeof settings === 'object' && !Array.isArray(settings) ? settings : {};
}

function asStoreId(value) {
  if (typeof value === 'string') return value.trim() || null;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return null;
}

function recordCurrentAccessState({ state, configuredStoreId, effectiveNowMs }) {
  const applicableSnapshot = selectApplicableSnapshot({
    snapshot: state.snapshot,
    snapshotStoreId: state.store_id,
    configuredStoreId,
  });
  const accessState = evaluate({
    snapshot: applicableSnapshot,
    effectiveNow: effectiveNowMs,
    firstLaunchAt: Date.parse(state.first_launch_at),
    hasLinkedStoreId: Boolean(configuredStoreId),
  });

  if (subscriptionRepo.recordAccessState(accessState, new Date(effectiveNowMs))) {
    logger.info(`SUBSCRIPTION: state=${accessState}`);
  }
  return accessState;
}

function createCheckErrorCode(error) {
  if (error?.code) return sanitizeCheckErrorCode(error.code);
  if (Number.isInteger(error?.status)) return sanitizeCheckErrorCode(`http_${error.status}`);
  return sanitizeCheckErrorCode(error?.name);
}

async function executeCheck({ force, now }) {
  subscriptionRepo.ensureState(now);
  const cloudSettings = getCloudSyncSettings();
  const configuredStoreId = asStoreId(cloudSettings.store_id);
  const apiKey = typeof cloudSettings.api_key === 'string' ? cloudSettings.api_key.trim() : '';
  const clock = await readSubscriptionClock({ now, allowNetworkTime: Boolean(apiKey) });
  const state = subscriptionRepo.getState();
  const accessState = recordCurrentAccessState({
    state,
    configuredStoreId,
    effectiveNowMs: clock.effectiveNowMs,
  });

  if (!apiKey) {
    return { checked: false, reason: 'missing_api_key', access_state: accessState };
  }

  const shouldCheck = shouldRunCheck({
    force,
    snapshotStoreId: state.store_id,
    configuredStoreId,
    snapshot: state.snapshot,
    retryAt: state.retry_at === null ? null : Date.parse(state.retry_at),
    effectiveNow: clock.effectiveNowMs,
    needsReferenceCheck: clock.needsReferenceCheck,
  });

  if (!shouldCheck) {
    return { checked: false, reason: 'not_due', access_state: accessState };
  }

  let handshake;
  try {
    handshake = await performHandshake({
      apiKey,
      baseUrl: cloudSettings.base_url,
      installId: state.install_id,
      deviceTime: now,
    });
  } catch (error) {
    const checkedAt = new Date();
    const errorCode = createCheckErrorCode(error);
    const failedState = subscriptionRepo.recordCheckFailure({ errorCode, checkedAt });
    const currentState = subscriptionRepo.getState();
    const failedClock = await readSubscriptionClock({ now: checkedAt, allowNetworkTime: true });
    const failedAccessState = recordCurrentAccessState({
      state: currentState,
      configuredStoreId,
      effectiveNowMs: failedClock.effectiveNowMs,
    });
    logger.warn('Subscription renewal failed.', {
      errorCode,
      status: error.status || null,
      requestId: error.requestId || null,
      retryAt: failedState.retry_at,
    });
    return {
      checked: true,
      success: false,
      last_check_error: failedState.last_check_error,
      retry_at: failedState.retry_at,
      access_state: failedAccessState,
    };
  }

  const checkedAt = new Date();
  const uptimeReading = getUptimeReading();
  const latestBusinessRecordTime = subscriptionRepo.getLatestBusinessRecordTime();
  const savedState = subscriptionRepo.saveSnapshot(handshake.store_id, handshake.subscription, {
    checkedAt,
    deviceNow: checkedAt,
    uptimeReading,
    latestBusinessRecordTime,
  });
  const updatedClock = await readSubscriptionClock({ now: checkedAt, allowNetworkTime: true });
  const resultingAccessState = recordCurrentAccessState({
    state: subscriptionRepo.getState() || savedState,
    configuredStoreId,
    effectiveNowMs: updatedClock.effectiveNowMs,
  });
  return {
    checked: true,
    success: true,
    store_id: savedState.store_id,
    last_checked_at: savedState.last_checked_at,
    access_state: resultingAccessState,
  };
}

/**
 * Runs a due subscription renewal, or forces one for a user-requested check.
 * Network/protocol failures are persisted and returned as a completed unsuccessful check.
 */
export function refreshSubscriptionIfDue({ force = false, now = new Date() } = {}) {
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    return Promise.reject(new TypeError('now must be a valid Date'));
  }
  if (currentCheck) return currentCheck;

  let trackedRun;
  trackedRun = executeCheck({ force, now }).finally(() => {
    if (currentCheck === trackedRun) currentCheck = null;
  });
  currentCheck = trackedRun;
  return trackedRun;
}

function runScheduledCheck() {
  void refreshSubscriptionIfDue().catch((error) => {
    logger.error('Subscription worker check failed.', {
      error: error.message,
      stack: error.stack,
    });
  });
}

export function startSubscriptionWorker() {
  if (startupTimer || periodicTimer) return;

  logger.info('Starting subscription worker.', {
    startupDelayMs: SUBSCRIPTION_STARTUP_DELAY_MS,
    intervalMs: SUBSCRIPTION_INTERVAL_MS,
  });

  startupTimer = setTimeout(() => {
    startupTimer = null;
    runScheduledCheck();
  }, SUBSCRIPTION_STARTUP_DELAY_MS);
  periodicTimer = setInterval(runScheduledCheck, SUBSCRIPTION_INTERVAL_MS);
}

export async function stopSubscriptionWorker() {
  if (!startupTimer && !periodicTimer && !currentCheck) return;

  if (startupTimer) {
    clearTimeout(startupTimer);
    startupTimer = null;
  }
  if (periodicTimer) {
    clearInterval(periodicTimer);
    periodicTimer = null;
  }
  if (currentCheck) {
    try {
      await currentCheck;
    } catch (error) {
      logger.error('Subscription check failed while stopping worker.', {
        error: error.message,
        stack: error.stack,
      });
    }
  }
  logger.info('Subscription worker stopped.');
}

export function runSubscriptionWorkerOnce() {
  return refreshSubscriptionIfDue();
}
