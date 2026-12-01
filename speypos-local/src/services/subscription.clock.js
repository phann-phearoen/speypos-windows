import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import os from 'node:os';
import { CLOCK_TOLERANCE_MS, calculateClockObservation } from './subscription.policy.js';
import { getNetworkTimeMs } from './networkTime.service.js';
import * as subscriptionRepo from '../storage/repositories/subscription.repo.js';
import { logger } from '../utils/logger.js';

const BOOT_ID_REGISTRY_KEY =
  'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Memory Management\\PrefetchParameters';
const BOOT_ID_CACHE_MS = 60_000;
const PROCESS_BOOT_ID = `process:${randomUUID()}`;

let cachedBootId = null;
let bootIdReadAt = 0;
let bootIdRead = false;

export function parseWindowsBootId(registryOutput) {
  const match = /BootId\s+REG_(?:DWORD|QWORD)\s+(0x[0-9a-f]+|\d+)/i.exec(registryOutput);
  if (!match) return null;
  const value = Number.parseInt(match[1], match[1].startsWith('0x') ? 16 : 10);
  return Number.isSafeInteger(value) && value >= 0 ? String(value) : null;
}

function readWindowsBootId() {
  if (process.platform !== 'win32') return null;
  const monotonicNow = Number(process.hrtime.bigint() / 1_000_000n);
  if (bootIdRead && monotonicNow - bootIdReadAt < BOOT_ID_CACHE_MS) {
    return cachedBootId;
  }

  try {
    const output = execFileSync('reg.exe', ['query', BOOT_ID_REGISTRY_KEY, '/v', 'BootId'], {
      encoding: 'utf8',
      timeout: 1_500,
      windowsHide: true,
    });
    const bootId = parseWindowsBootId(output);
    if (bootId === null) throw new Error('Windows BootId registry value is missing or invalid');
    cachedBootId = bootId;
    bootIdReadAt = monotonicNow;
    bootIdRead = true;
    return bootId;
  } catch (error) {
    cachedBootId = null;
    bootIdReadAt = monotonicNow;
    bootIdRead = true;
    logger.warn('Windows BootId is unavailable; using a process-local uptime anchor.', {
      error: error.code || error.message,
    });
    return null;
  }
}

export function readUptimeReading() {
  const windowsBootId = readWindowsBootId();
  if (windowsBootId !== null) {
    return { bootId: windowsBootId, uptimeMs: os.uptime() * 1000 };
  }
  return { bootId: PROCESS_BOOT_ID, uptimeMs: process.uptime() * 1000 };
}

export function readAnchoredServerTime(state, uptimeReading) {
  if (
    !state ||
    !uptimeReading ||
    state.anchor_boot_id !== uptimeReading.bootId ||
    !Number.isFinite(state.anchor_uptime_seconds)
  ) {
    return null;
  }
  const anchorServerTimeMs = Date.parse(state.anchor_server_time);
  const elapsedSeconds = uptimeReading.uptimeMs / 1000 - state.anchor_uptime_seconds;
  if (
    !Number.isFinite(anchorServerTimeMs) ||
    !Number.isFinite(elapsedSeconds) ||
    elapsedSeconds < 0
  ) {
    return null;
  }
  return anchorServerTimeMs + elapsedSeconds * 1000;
}

function parseOptionalTime(value) {
  if (typeof value !== 'string') return null;
  const timeMs = Date.parse(value);
  return Number.isFinite(timeMs) ? timeMs : null;
}

export function createSubscriptionClock({
  repository = subscriptionRepo,
  uptimeProvider = readUptimeReading,
  networkTimeProvider = process.platform === 'win32' ? getNetworkTimeMs : async () => null,
} = {}) {
  async function read({ now = new Date(), allowNetworkTime = true } = {}) {
    if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
      throw new TypeError('now must be a valid Date');
    }

    const state = repository.getState() ?? repository.ensureState(now);
    const uptimeReading = uptimeProvider();
    const anchoredTimeMs = readAnchoredServerTime(state, uptimeReading);
    const referenceTimeMs =
      anchoredTimeMs !== null
        ? anchoredTimeMs
        : allowNetworkTime
          ? await networkTimeProvider()
          : null;
    const latestBusinessRecordTime = repository.getLatestBusinessRecordTime();
    const latestTrustedTimeMs = parseOptionalTime(state.latest_trusted_time);
    const ignoredBusinessRecordTimeMs = parseOptionalTime(state.ignored_business_record_time);
    const observation = calculateClockObservation({
      deviceNow: now.getTime(),
      latestTrustedTime: latestTrustedTimeMs,
      referenceTime: Number.isFinite(referenceTimeMs) ? referenceTimeMs : null,
      latestBusinessRecordTime,
      ignoredBusinessRecordTime: ignoredBusinessRecordTimeMs,
      clockOffsetMs: state.check_clock_offset_ms,
    });

    const effectiveNowMs = repository.advanceLatestTrustedTime(observation.effectiveNow);
    const liveClockAhead =
      Number.isFinite(referenceTimeMs) && now.getTime() > referenceTimeMs + CLOCK_TOLERANCE_MS;
    const previousClockAhead =
      Number.isFinite(state.check_clock_offset_ms) &&
      state.check_clock_offset_ms > CLOCK_TOLERANCE_MS;
    if (Number.isFinite(referenceTimeMs) && previousClockAhead !== liveClockAhead) {
      repository.updateClockOffset(now.getTime() - referenceTimeMs, now);
    }

    return {
      effectiveNow: new Date(effectiveNowMs),
      effectiveNowMs,
      referenceTime: Number.isFinite(referenceTimeMs) ? new Date(referenceTimeMs) : null,
      referenceTimeMs: Number.isFinite(referenceTimeMs) ? referenceTimeMs : null,
      latestTrustedTime: new Date(effectiveNowMs),
      latestBusinessRecordTime,
      uptimeReading,
      needsReferenceCheck: uptimeReading !== null && !Number.isFinite(referenceTimeMs),
      clockRollbackDetected: observation.clockRollbackDetected,
      clockAheadDetected: observation.clockAheadDetected,
    };
  }

  return { read, uptimeProvider };
}

const subscriptionClock = createSubscriptionClock();

export const readSubscriptionClock = subscriptionClock.read;
export const getUptimeReading = subscriptionClock.uptimeProvider;
