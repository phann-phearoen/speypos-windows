/**
 * Pure subscription rules: snapshot validation, access-state evaluation and renewal scheduling.
 * Wire format: docs/subscription-cloud-api-contract.md. Behavior: docs/subscription-specs.md.
 * All instants are epoch milliseconds; upper bounds are exclusive.
 */

export const SCHEMA_VERSION = 1;
export const FIRST_LAUNCH_GRACE_MS = 14 * 24 * 60 * 60 * 1000;
export const CLOCK_TOLERANCE_MS = 10 * 60 * 1000;

const HOUR_MS = 60 * 60 * 1000;
const RETRY_HOURS = [1, 2, 4];
const MAX_RETRY_HOURS = 6;

export const SubscriptionStatus = Object.freeze({
  ACTIVE: 'active',
  GRACE: 'grace',
  SUSPENDED: 'suspended',
});

export const AccessState = Object.freeze({
  UNLINKED_TRIAL: 'unlinked_trial',
  ACTIVE: 'active',
  GRACE: 'grace',
  RESTRICTED: 'restricted',
});

export const REASON_CANCELED = 'canceled';
export const REASON_MANUAL = 'manual';

const KNOWN_STATUSES = new Set(Object.values(SubscriptionStatus));
const UTC_TIMESTAMP = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?Z$/;
const SAFE_ERROR_CODE = /^[A-Za-z0-9_.-]{1,100}$/;

export class SubscriptionSnapshotError extends Error {
  constructor(message) {
    super(message);
    this.name = 'SubscriptionSnapshotError';
    this.code = 'INVALID_SUBSCRIPTION';
  }
}

function fail(message) {
  throw new SubscriptionSnapshotError(message);
}

/** Parses a UTC ISO-8601 instant ending in `Z`; other offsets and impossible dates are rejected. */
export function parseUtcTimestamp(name, value) {
  if (typeof value !== 'string') fail(`${name} must be a timestamp string`);
  const match = UTC_TIMESTAMP.exec(value);
  if (!match) fail(`${name} must be a UTC timestamp ending in Z`);

  const [, year, month, day, hour, minute, second, fraction = ''] = match;
  const millis = Number(fraction.padEnd(3, '0').slice(0, 3));
  const ms = Date.UTC(+year, +month - 1, +day, +hour, +minute, +second, millis);
  const date = new Date(ms);
  // Date.UTC rolls invalid components over (e.g. Feb 30 -> Mar 2); reject those.
  if (
    date.getUTCFullYear() !== +year ||
    date.getUTCMonth() !== +month - 1 ||
    date.getUTCDate() !== +day ||
    date.getUTCHours() !== +hour ||
    date.getUTCMinutes() !== +minute ||
    date.getUTCSeconds() !== +second
  ) {
    fail(`${name} is not a valid UTC timestamp`);
  }
  return ms;
}

function requirePresent(json, name) {
  if (!Object.hasOwn(json, name)) fail(`Missing ${name}`);
}

function requiredInt(json, name) {
  requirePresent(json, name);
  const value = json[name];
  if (value === null) fail(`Missing ${name}`);
  if (!Number.isInteger(value)) fail(`${name} must be an integer`);
  return value;
}

function requiredString(json, name) {
  requirePresent(json, name);
  const value = json[name];
  if (value === null) fail(`Missing ${name}`);
  if (typeof value !== 'string') fail(`${name} must be a string`);
  return value;
}

function nullableString(json, name) {
  requirePresent(json, name);
  const value = json[name];
  if (value === null) return null;
  if (typeof value !== 'string') fail(`${name} must be a string or null`);
  return value;
}

function requiredInstant(json, name) {
  requirePresent(json, name);
  if (json[name] === null) fail(`Missing ${name}`);
  return parseUtcTimestamp(name, json[name]);
}

function nullableInstant(json, name) {
  requirePresent(json, name);
  if (json[name] === null) return null;
  return parseUtcTimestamp(name, json[name]);
}

/**
 * Validates a `data.subscription` block. Throws SubscriptionSnapshotError if any field or
 * invariant fails, so the caller can keep its previous state.
 */
export function parseSnapshot(json) {
  if (json === null || typeof json !== 'object' || Array.isArray(json)) {
    fail('Subscription must be an object');
  }

  const schemaVersion = requiredInt(json, 'schema_version');
  if (schemaVersion !== SCHEMA_VERSION) fail('Unsupported subscription schema version');

  const status = requiredString(json, 'status');
  if (!KNOWN_STATUSES.has(status)) fail('Unsupported subscription status');

  const snapshot = {
    schema_version: schemaVersion,
    status,
    reason: nullableString(json, 'reason'),
    message: nullableString(json, 'message'),
    plan_code: requiredString(json, 'plan_code'),
    plan_name: requiredString(json, 'plan_name'),
    billing_cycle_id: requiredString(json, 'billing_cycle_id'),
    paid_until: requiredInstant(json, 'paid_until'),
    grace_until: requiredInstant(json, 'grace_until'),
    cancel_effective_at: nullableInstant(json, 'cancel_effective_at'),
    next_check_at: requiredInstant(json, 'next_check_at'),
    server_time: requiredInstant(json, 'server_time'),
  };

  const s = snapshot;
  if (s.grace_until < s.paid_until) fail('grace_until precedes paid_until');
  if (!(s.next_check_at > s.server_time)) fail('next_check_at must follow server_time');
  if (s.status === SubscriptionStatus.ACTIVE && !(s.server_time < s.paid_until)) {
    fail('active subscription is already past paid_until');
  }
  if (s.status === SubscriptionStatus.GRACE && !(s.server_time < s.grace_until)) {
    fail('grace subscription is already past grace_until');
  }
  if (s.reason === REASON_CANCELED && s.cancel_effective_at === null) {
    fail('canceled reason requires cancel_effective_at');
  }
  if (s.cancel_effective_at !== null && s.reason !== REASON_CANCELED) {
    fail('cancel_effective_at requires canceled reason');
  }
  if (s.cancel_effective_at !== null && s.cancel_effective_at > s.paid_until) {
    fail('cancel_effective_at follows paid_until');
  }
  if (s.reason === REASON_MANUAL && s.status !== SubscriptionStatus.SUSPENDED) {
    fail('manual reason requires suspended status');
  }

  return Object.freeze(snapshot);
}

const toIso = (ms) => (ms === null ? null : new Date(ms).toISOString());

/** Converts a parsed snapshot back to its wire shape; `parseSnapshot` round-trips the result. */
export function serializeSnapshot(snapshot) {
  return {
    schema_version: snapshot.schema_version,
    status: snapshot.status,
    reason: snapshot.reason,
    message: snapshot.message,
    plan_code: snapshot.plan_code,
    plan_name: snapshot.plan_name,
    billing_cycle_id: snapshot.billing_cycle_id,
    paid_until: toIso(snapshot.paid_until),
    grace_until: toIso(snapshot.grace_until),
    cancel_effective_at: toIso(snapshot.cancel_effective_at),
    next_check_at: toIso(snapshot.next_check_at),
    server_time: toIso(snapshot.server_time),
  };
}

const normalizeStoreId = (storeId) => (typeof storeId === 'string' ? storeId.trim() : '');

/** A saved snapshot applies only to the store it was fetched for. */
export function selectApplicableSnapshot({ snapshot, snapshotStoreId, configuredStoreId }) {
  const configured = normalizeStoreId(configuredStoreId);
  if (!snapshot || !configured || snapshotStoreId !== configured) return null;
  return snapshot;
}

export function evaluate({
  snapshot,
  effectiveNow,
  firstLaunchAt,
  hasLinkedStoreId,
  firstLaunchGraceMs = FIRST_LAUNCH_GRACE_MS,
}) {
  if (!snapshot) {
    if (hasLinkedStoreId) return AccessState.RESTRICTED;
    return effectiveNow < firstLaunchAt + firstLaunchGraceMs
      ? AccessState.UNLINKED_TRIAL
      : AccessState.RESTRICTED;
  }

  if (snapshot.status === SubscriptionStatus.SUSPENDED) return AccessState.RESTRICTED;

  // Cancellation has no grace period.
  if (snapshot.reason === REASON_CANCELED) {
    return effectiveNow < snapshot.cancel_effective_at
      ? AccessState.ACTIVE
      : AccessState.RESTRICTED;
  }

  if (effectiveNow >= snapshot.grace_until) return AccessState.RESTRICTED;
  if (snapshot.status === SubscriptionStatus.GRACE || effectiveNow >= snapshot.paid_until) {
    return AccessState.GRACE;
  }
  return AccessState.ACTIVE;
}

/** The trial deadline is reported only while the unlinked trial can apply. */
export function trialEndsAt({ snapshot, hasLinkedStoreId, firstLaunchAt }) {
  if (snapshot || hasLinkedStoreId) return null;
  return firstLaunchAt + FIRST_LAUNCH_GRACE_MS;
}

export function isClockRollbackDetected(deviceNow, trustedTime, toleranceMs = CLOCK_TOLERANCE_MS) {
  return trustedTime !== null && trustedTime !== undefined && deviceNow < trustedTime - toleranceMs;
}

export function calculateClockObservation({
  deviceNow,
  latestTrustedTime = null,
  referenceTime = null,
  latestBusinessRecordTime = null,
  ignoredBusinessRecordTime = null,
  clockOffsetMs = null,
  toleranceMs = CLOCK_TOLERANCE_MS,
}) {
  const trustedReference = Math.max(
    Number.isFinite(latestTrustedTime) ? latestTrustedTime : Number.NEGATIVE_INFINITY,
    Number.isFinite(referenceTime) ? referenceTime : Number.NEGATIVE_INFINITY
  );
  const clockRollbackDetected = Number.isFinite(trustedReference)
    ? isClockRollbackDetected(deviceNow, trustedReference, toleranceMs)
    : false;
  const liveClockAhead = Number.isFinite(referenceTime) && deviceNow > referenceTime + toleranceMs;
  const clockAheadDetected =
    !clockRollbackDetected &&
    (Number.isFinite(referenceTime)
      ? liveClockAhead
      : Number.isFinite(clockOffsetMs) && clockOffsetMs > toleranceMs);

  const deviceTime =
    Number.isFinite(referenceTime) && deviceNow > referenceTime + toleranceMs
      ? referenceTime
      : deviceNow;
  const businessRecordIsNewer =
    Number.isFinite(latestBusinessRecordTime) &&
    (!Number.isFinite(ignoredBusinessRecordTime) ||
      latestBusinessRecordTime > ignoredBusinessRecordTime);
  const businessRecordIsWithinReference =
    !Number.isFinite(referenceTime) || latestBusinessRecordTime <= referenceTime + toleranceMs;
  const businessRecordTime =
    businessRecordIsNewer && businessRecordIsWithinReference ? latestBusinessRecordTime : null;

  return {
    effectiveNow: Math.max(
      deviceTime,
      Number.isFinite(latestTrustedTime) ? latestTrustedTime : Number.NEGATIVE_INFINITY,
      Number.isFinite(referenceTime) ? referenceTime : Number.NEGATIVE_INFINITY,
      Number.isFinite(businessRecordTime) ? businessRecordTime : Number.NEGATIVE_INFINITY
    ),
    clockRollbackDetected,
    clockAheadDetected,
    liveClockAhead,
  };
}

/** Retry waits 1, 2 and 4 hours, then 6 hours for every later consecutive failure. */
export function retryDelayMs(failureCount) {
  const hours = RETRY_HOURS[failureCount - 1] ?? MAX_RETRY_HOURS;
  return hours * HOUR_MS;
}

/** Keeps stored error codes short and free of arbitrary server text. */
export function sanitizeCheckErrorCode(code) {
  return typeof code === 'string' && SAFE_ERROR_CODE.test(code) ? code : 'request_failed';
}

/**
 * `needsReferenceCheck` is true once per boot when no reference time is available, so a clock
 * moved forward after a reboot is detected by the next check.
 */
export function isRenewalDue({ snapshot, retryAt, effectiveNow, needsReferenceCheck = false }) {
  if (retryAt !== null && retryAt !== undefined && effectiveNow < retryAt) return false;
  if (!snapshot) return true;
  if (effectiveNow >= snapshot.next_check_at) return true;
  return needsReferenceCheck;
}

/** A forced check or a change of the configured store bypasses the due check and pending retry. */
export function shouldRunCheck({ force = false, snapshotStoreId, configuredStoreId, ...due }) {
  if (force) return true;
  const configured = normalizeStoreId(configuredStoreId);
  if (configured && snapshotStoreId && snapshotStoreId !== configured) return true;
  return isRenewalDue(due);
}
