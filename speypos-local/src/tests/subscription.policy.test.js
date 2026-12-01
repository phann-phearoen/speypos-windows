import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AccessState,
  FIRST_LAUNCH_GRACE_MS,
  SubscriptionSnapshotError,
  calculateClockObservation,
  evaluate,
  isClockRollbackDetected,
  isRenewalDue,
  parseSnapshot,
  parseUtcTimestamp,
  retryDelayMs,
  sanitizeCheckErrorCode,
  selectApplicableSnapshot,
  serializeSnapshot,
  shouldRunCheck,
  trialEndsAt,
} from '../services/subscription.policy.js';

const HOUR = 60 * 60 * 1000;
const t = (iso) => Date.parse(iso);
const LAUNCH = t('2026-12-01T00:00:00Z');

function subscriptionJson(overrides = {}) {
  return {
    schema_version: 1,
    status: 'active',
    reason: null,
    message: null,
    plan_code: 'standard',
    plan_name: 'Standard',
    billing_cycle_id: 'bc_123',
    paid_until: '2026-12-10T00:00:00Z',
    grace_until: '2026-12-17T00:00:00Z',
    cancel_effective_at: null,
    next_check_at: '2026-12-10T00:00:00Z',
    server_time: '2026-12-01T00:00:00Z',
    ...overrides,
  };
}

const snapshot = (overrides) => parseSnapshot(subscriptionJson(overrides));
const assertInvalid = (json) => assert.throws(() => parseSnapshot(json), SubscriptionSnapshotError);

test('parses the contract payload, keeps unknown reasons and round-trips', () => {
  const parsed = snapshot({ reason: 'future_server_reason' });

  assert.equal(parsed.status, 'active');
  assert.equal(parsed.reason, 'future_server_reason');
  assert.equal(parsed.paid_until, t('2026-12-10T00:00:00Z'));
  assert.deepEqual(parseSnapshot(serializeSnapshot(parsed)), parsed);
});

test('accepts fractional seconds and normalizes them to milliseconds', () => {
  assert.equal(
    parseUtcTimestamp('x', '2026-11-19T09:00:00.123456Z'),
    t('2026-11-19T09:00:00.123Z')
  );
  assert.equal(parseUtcTimestamp('x', '2026-11-30T17:00:00.000Z'), t('2026-11-30T17:00:00Z'));
});

test('rejects non-UTC offsets and impossible dates', () => {
  for (const value of [
    '2026-12-01T00:00:00+00:00',
    '2026-12-01T00:00:00',
    '2026-12-01',
    '2026-02-30T00:00:00Z',
    '2026-12-01T24:00:00Z',
    1764547200000,
  ]) {
    assert.throws(
      () => parseUtcTimestamp('server_time', value),
      SubscriptionSnapshotError,
      String(value)
    );
  }
});

test('check 1: every field must be present and typed; only three may be null', () => {
  for (const field of Object.keys(subscriptionJson())) {
    const missing = subscriptionJson();
    delete missing[field];
    assertInvalid(missing);
  }
  for (const field of [
    'schema_version',
    'status',
    'plan_code',
    'plan_name',
    'billing_cycle_id',
    'paid_until',
    'grace_until',
    'next_check_at',
    'server_time',
  ]) {
    assertInvalid(subscriptionJson({ [field]: null }));
  }
  assertInvalid(subscriptionJson({ schema_version: '1' }));
  assertInvalid(subscriptionJson({ schema_version: 1.5 }));
  assertInvalid(subscriptionJson({ schema_version: 2 }));
  assertInvalid(subscriptionJson({ plan_name: 7 }));
  assertInvalid(subscriptionJson({ message: false }));
  assertInvalid(null);
  assertInvalid([]);
});

test('check 2: status must be known', () => {
  assertInvalid(subscriptionJson({ status: 'paused' }));
});

test('check 3: grace_until may equal but not precede paid_until', () => {
  assert.ok(snapshot({ grace_until: '2026-12-10T00:00:00Z' }));
  assertInvalid(subscriptionJson({ grace_until: '2026-12-09T23:59:59Z' }));
});

test('check 4: canceled reason and cancel_effective_at go together, no later than paid_until', () => {
  assert.ok(snapshot({ reason: 'canceled', cancel_effective_at: '2026-12-10T00:00:00Z' }));
  assertInvalid(subscriptionJson({ reason: 'canceled' }));
  assertInvalid(subscriptionJson({ cancel_effective_at: '2026-12-05T00:00:00Z' }));
  assertInvalid(
    subscriptionJson({ reason: 'canceled', cancel_effective_at: '2026-12-11T00:00:00Z' })
  );
  assertInvalid(
    subscriptionJson({
      status: 'suspended',
      reason: 'manual',
      cancel_effective_at: '2026-12-05T00:00:00Z',
    })
  );
});

test('check 5: next_check_at must follow server_time', () => {
  assertInvalid(subscriptionJson({ next_check_at: '2026-12-01T00:00:00Z' }));
});

test('checks 6 and 7: active and grace must be within their window at server_time', () => {
  assertInvalid(
    subscriptionJson({ server_time: '2026-12-10T00:00:00Z', next_check_at: '2026-12-11T00:00:00Z' })
  );
  assert.ok(
    snapshot({
      status: 'grace',
      reason: 'overdue',
      server_time: '2026-12-16T23:59:59Z',
      next_check_at: '2026-12-17T00:00:00Z',
    })
  );
  assertInvalid(
    subscriptionJson({
      status: 'grace',
      reason: 'overdue',
      server_time: '2026-12-17T00:00:00Z',
      next_check_at: '2026-12-18T00:00:00Z',
    })
  );
});

test('suspended is valid with any dates; manual reason requires suspended', () => {
  assert.ok(
    snapshot({
      status: 'suspended',
      reason: 'overdue',
      server_time: '2027-01-01T00:00:00Z',
      next_check_at: '2027-01-01T06:00:00Z',
    })
  );
  assertInvalid(subscriptionJson({ reason: 'manual', message: 'Contact support' }));
});

test('evaluates paid, grace and restricted boundaries as exclusive', () => {
  const s = snapshot();
  const at = (iso) =>
    evaluate({ snapshot: s, effectiveNow: t(iso), firstLaunchAt: LAUNCH, hasLinkedStoreId: true });

  assert.equal(at('2026-12-09T23:59:59Z'), AccessState.ACTIVE);
  assert.equal(at('2026-12-10T00:00:00Z'), AccessState.GRACE);
  assert.equal(at('2026-12-16T23:59:59Z'), AccessState.GRACE);
  assert.equal(at('2026-12-17T00:00:00Z'), AccessState.RESTRICTED);
});

test('server grace status is grace before grace_until even before paid_until', () => {
  const s = snapshot({ status: 'grace', reason: 'overdue' });
  assert.equal(
    evaluate({
      snapshot: s,
      effectiveNow: t('2026-12-02T00:00:00Z'),
      firstLaunchAt: LAUNCH,
      hasLinkedStoreId: true,
    }),
    AccessState.GRACE
  );
});

test('cancellation has no grace and suspension is immediate', () => {
  const canceled = snapshot({ reason: 'canceled', cancel_effective_at: '2026-12-05T00:00:00Z' });
  const at = (s, iso) =>
    evaluate({ snapshot: s, effectiveNow: t(iso), firstLaunchAt: LAUNCH, hasLinkedStoreId: true });

  assert.equal(at(canceled, '2026-12-04T23:59:59Z'), AccessState.ACTIVE);
  assert.equal(at(canceled, '2026-12-05T00:00:00Z'), AccessState.RESTRICTED);

  const suspended = snapshot({ status: 'suspended', reason: 'manual', message: 'Contact support' });
  assert.equal(at(suspended, '2026-12-01T00:00:00Z'), AccessState.RESTRICTED);
});

test('unlinked trial lasts 14 days; a linked store without a snapshot is restricted', () => {
  const trialEnd = LAUNCH + FIRST_LAUNCH_GRACE_MS;
  const unlinked = (now) =>
    evaluate({ snapshot: null, effectiveNow: now, firstLaunchAt: LAUNCH, hasLinkedStoreId: false });

  assert.equal(unlinked(trialEnd - 1), AccessState.UNLINKED_TRIAL);
  assert.equal(unlinked(trialEnd), AccessState.RESTRICTED);
  assert.equal(
    evaluate({
      snapshot: null,
      effectiveNow: LAUNCH,
      firstLaunchAt: LAUNCH,
      hasLinkedStoreId: true,
    }),
    AccessState.RESTRICTED
  );
  assert.equal(
    trialEndsAt({ snapshot: null, hasLinkedStoreId: false, firstLaunchAt: LAUNCH }),
    trialEnd
  );
  assert.equal(
    trialEndsAt({ snapshot: null, hasLinkedStoreId: true, firstLaunchAt: LAUNCH }),
    null
  );
});

test('a saved snapshot applies only to the configured store', () => {
  const s = snapshot();
  assert.equal(
    selectApplicableSnapshot({ snapshot: s, snapshotStoreId: '42', configuredStoreId: ' 42 ' }),
    s
  );
  assert.equal(
    selectApplicableSnapshot({ snapshot: s, snapshotStoreId: '42', configuredStoreId: '43' }),
    null
  );
  assert.equal(
    selectApplicableSnapshot({ snapshot: s, snapshotStoreId: '42', configuredStoreId: '' }),
    null
  );
});

test('clock rollback is flagged only beyond the 10 minute tolerance', () => {
  const trusted = t('2026-12-01T12:00:00Z');
  assert.equal(isClockRollbackDetected(t('2026-12-01T11:50:00Z'), trusted), false);
  assert.equal(isClockRollbackDetected(t('2026-12-01T11:49:59Z'), trusted), true);
  assert.equal(isClockRollbackDetected(LAUNCH, null), false);
});

test('clock observation rejects forward jumps and trusts valid recent business records', () => {
  const referenceTime = t('2026-12-01T12:00:00Z');
  const ahead = calculateClockObservation({
    deviceNow: referenceTime + 20 * 60 * 1000,
    latestTrustedTime: referenceTime,
    referenceTime,
  });
  assert.equal(ahead.effectiveNow, referenceTime);
  assert.equal(ahead.clockAheadDetected, true);

  const businessRecordTime = referenceTime + 5 * 60 * 1000;
  const record = calculateClockObservation({
    deviceNow: referenceTime,
    latestTrustedTime: referenceTime,
    referenceTime,
    latestBusinessRecordTime: businessRecordTime,
  });
  assert.equal(record.effectiveNow, businessRecordTime);
});

test('retry backoff is 1, 2 and 4 hours, then capped at 6 hours', () => {
  assert.deepEqual(
    [1, 2, 3, 4, 9].map((n) => retryDelayMs(n) / HOUR),
    [1, 2, 4, 6, 6]
  );
});

test('error codes are stored only when short and safe', () => {
  assert.equal(
    sanitizeCheckErrorCode('SUBSCRIPTION_NOT_CONFIGURED'),
    'SUBSCRIPTION_NOT_CONFIGURED'
  );
  assert.equal(sanitizeCheckErrorCode('bad code with spaces'), 'request_failed');
  assert.equal(sanitizeCheckErrorCode(undefined), 'request_failed');
});

test('renewal is due without a snapshot or at next_check_at, unless a retry is pending', () => {
  const s = snapshot();
  const nextCheck = s.next_check_at;

  assert.equal(isRenewalDue({ snapshot: null, retryAt: null, effectiveNow: LAUNCH }), true);
  assert.equal(isRenewalDue({ snapshot: s, retryAt: null, effectiveNow: nextCheck - 1 }), false);
  assert.equal(isRenewalDue({ snapshot: s, retryAt: null, effectiveNow: nextCheck }), true);
  assert.equal(
    isRenewalDue({ snapshot: s, retryAt: nextCheck + HOUR, effectiveNow: nextCheck }),
    false
  );
  assert.equal(
    isRenewalDue({ snapshot: null, retryAt: LAUNCH + HOUR, effectiveNow: LAUNCH }),
    false
  );
  assert.equal(
    isRenewalDue({ snapshot: s, retryAt: null, effectiveNow: LAUNCH, needsReferenceCheck: true }),
    true
  );
});

test('a forced check or a changed store bypasses the due check and pending retry', () => {
  const due = { snapshot: snapshot(), retryAt: LAUNCH + HOUR, effectiveNow: LAUNCH };

  assert.equal(shouldRunCheck({ ...due, snapshotStoreId: '42', configuredStoreId: '42' }), false);
  assert.equal(
    shouldRunCheck({ ...due, force: true, snapshotStoreId: '42', configuredStoreId: '42' }),
    true
  );
  assert.equal(shouldRunCheck({ ...due, snapshotStoreId: '42', configuredStoreId: '43' }), true);
  assert.equal(shouldRunCheck({ ...due, snapshotStoreId: null, configuredStoreId: '43' }), false);
});
