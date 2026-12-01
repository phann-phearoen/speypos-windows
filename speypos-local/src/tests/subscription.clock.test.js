import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateClockObservation } from '../services/subscription.policy.js';
import { createNtpRequest, parseNtpResponse } from '../services/networkTime.service.js';
import {
  createSubscriptionClock,
  parseWindowsBootId,
  readAnchoredServerTime,
} from '../services/subscription.clock.js';

const t = (value) => Date.parse(value);
const SERVER_TIME = t('2026-12-01T12:00:00Z');

function createRepository(overrides = {}) {
  const state = {
    anchor_server_time: new Date(SERVER_TIME).toISOString(),
    anchor_boot_id: 'boot-1',
    anchor_uptime_seconds: 100,
    ignored_business_record_time: null,
    latest_trusted_time: new Date(SERVER_TIME).toISOString(),
    check_clock_offset_ms: 0,
    ...overrides,
  };
  let latestBusinessRecordTime = null;
  return {
    state,
    setLatestBusinessRecordTime(value) {
      latestBusinessRecordTime = value;
    },
    getState() {
      return state;
    },
    ensureState() {
      return state;
    },
    getLatestBusinessRecordTime() {
      return latestBusinessRecordTime;
    },
    advanceLatestTrustedTime(timeMs) {
      const currentTime = Date.parse(state.latest_trusted_time);
      const trustedTime = Number.isFinite(currentTime) ? Math.max(currentTime, timeMs) : timeMs;
      state.latest_trusted_time = new Date(trustedTime).toISOString();
      return trustedTime;
    },
    updateClockOffset(offsetMs) {
      state.check_clock_offset_ms = Math.round(offsetMs);
    },
  };
}

test('Windows BootId parsing accepts registry DWORD output and rejects malformed values', () => {
  assert.equal(parseWindowsBootId('BootId    REG_DWORD    0x2a'), '42');
  assert.equal(parseWindowsBootId('BootId    REG_DWORD    73'), '73');
  assert.equal(parseWindowsBootId('BootId    REG_SZ    42'), null);
});

test('same-boot reference time advances from server time using monotonic uptime', () => {
  const state = {
    anchor_server_time: new Date(SERVER_TIME).toISOString(),
    anchor_boot_id: 'boot-1',
    anchor_uptime_seconds: 100,
  };
  const reference = readAnchoredServerTime(state, { bootId: 'boot-1', uptimeMs: 155_000 });

  assert.equal(reference, SERVER_TIME + 55_000);
  assert.equal(readAnchoredServerTime(state, { bootId: 'boot-2', uptimeMs: 155_000 }), null);
  assert.equal(readAnchoredServerTime(state, { bootId: 'boot-1', uptimeMs: 99_000 }), null);
});

test('clock falls back to independent network time after a reboot', async () => {
  const repository = createRepository();
  let networkTimeCalls = 0;
  const clock = createSubscriptionClock({
    repository,
    uptimeProvider: () => ({ bootId: 'boot-2', uptimeMs: 5_000 }),
    networkTimeProvider: async () => {
      networkTimeCalls += 1;
      return SERVER_TIME + 2_000;
    },
  });

  const result = await clock.read({ now: new Date(SERVER_TIME + 20 * 60_000) });

  assert.equal(networkTimeCalls, 1);
  assert.equal(result.referenceTimeMs, SERVER_TIME + 2_000);
  assert.equal(result.effectiveNowMs, SERVER_TIME + 2_000);
  assert.equal(result.clockAheadDetected, true);
  assert.equal(repository.state.check_clock_offset_ms, 20 * 60_000 - 2_000);
});

test('missing network time after a reboot requests a re-anchoring check', async () => {
  const clock = createSubscriptionClock({
    repository: createRepository(),
    uptimeProvider: () => ({ bootId: 'boot-2', uptimeMs: 5_000 }),
    networkTimeProvider: async () => null,
  });

  const result = await clock.read({ now: new Date(SERVER_TIME) });
  assert.equal(result.referenceTime, null);
  assert.equal(result.needsReferenceCheck, true);
});

test('network time lookup can be suppressed when cloud sync is unconfigured', async () => {
  let networkTimeCalls = 0;
  const clock = createSubscriptionClock({
    repository: createRepository(),
    uptimeProvider: () => ({ bootId: 'boot-2', uptimeMs: 5_000 }),
    networkTimeProvider: async () => {
      networkTimeCalls += 1;
      return null;
    },
  });

  const result = await clock.read({
    now: new Date(SERVER_TIME),
    allowNetworkTime: false,
  });
  assert.equal(networkTimeCalls, 0);
  assert.equal(result.needsReferenceCheck, true);
});

test('rollback clamps effective time to trusted time and suppresses ahead warning', async () => {
  const clock = createSubscriptionClock({
    repository: createRepository(),
    uptimeProvider: () => ({ bootId: 'boot-2', uptimeMs: 5_000 }),
    networkTimeProvider: async () => null,
  });

  const result = await clock.read({ now: new Date(SERVER_TIME - 11 * 60_000) });

  assert.equal(result.effectiveNowMs, SERVER_TIME);
  assert.equal(result.clockRollbackDetected, true);
  assert.equal(result.clockAheadDetected, false);
});

test('clock-ahead warning falls back to the last saved offset without a reference', async () => {
  const clock = createSubscriptionClock({
    repository: createRepository({ check_clock_offset_ms: 11 * 60_000 }),
    uptimeProvider: () => ({ bootId: 'boot-2', uptimeMs: 5_000 }),
    networkTimeProvider: async () => null,
  });

  const result = await clock.read({ now: new Date(SERVER_TIME) });
  assert.equal(result.clockRollbackDetected, false);
  assert.equal(result.clockAheadDetected, true);
});

test('future business timestamps stay ignored until a newer timestamp is within reference tolerance', () => {
  const ignoredBusinessRecordTime = SERVER_TIME + 20 * 60_000;
  const firstObservation = calculateClockObservation({
    deviceNow: SERVER_TIME + 60_000,
    latestTrustedTime: SERVER_TIME,
    referenceTime: SERVER_TIME,
    latestBusinessRecordTime: ignoredBusinessRecordTime,
    ignoredBusinessRecordTime,
  });
  assert.equal(firstObservation.effectiveNow, SERVER_TIME + 60_000);

  const laterReference = ignoredBusinessRecordTime + 5 * 60_000;
  const secondObservation = calculateClockObservation({
    deviceNow: laterReference,
    latestTrustedTime: SERVER_TIME,
    referenceTime: laterReference,
    latestBusinessRecordTime: laterReference + 60_000,
    ignoredBusinessRecordTime,
  });
  assert.equal(secondObservation.effectiveNow, laterReference + 60_000);
});

test('SNTP response validates its request and estimates network time from monotonic round trip', () => {
  const request = createNtpRequest(SERVER_TIME);
  const response = Buffer.alloc(48);
  response[0] = 0x24;
  response[1] = 2;
  request.copy(response, 24, 40, 48);
  const serverTransmitSeconds = Math.floor(SERVER_TIME / 1000) + 2_208_988_800;
  response.writeUInt32BE(serverTransmitSeconds, 40);

  assert.equal(parseNtpResponse(response, request, 200), SERVER_TIME + 100);
  response[24] ^= 0xff;
  assert.throws(() => parseNtpResponse(response, request, 200), /does not match request/);
});
