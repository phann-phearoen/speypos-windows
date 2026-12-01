import { randomUUID } from 'node:crypto';
import { getDb } from '../database.js';
import {
  CLOCK_TOLERANCE_MS,
  parseSnapshot,
  retryDelayMs,
  sanitizeCheckErrorCode,
  serializeSnapshot,
} from '../../services/subscription.policy.js';

const STATE_ID = 1;

function toIso(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) throw new TypeError('Expected a valid date');
  return date.toISOString();
}

function rowToState(row) {
  if (!row) return null;
  return {
    snapshot: row.snapshot_json ? parseSnapshot(JSON.parse(row.snapshot_json)) : null,
    store_id: row.store_id,
    install_id: row.install_id,
    first_launch_at: row.first_launch_at,
    latest_trusted_time: row.latest_trusted_time,
    last_checked_at: row.last_checked_at,
    last_check_error: row.last_check_error,
    retry_at: row.retry_at,
    failure_count: row.failure_count,
    last_access_state: row.last_access_state,
    anchor_server_time: row.anchor_server_time,
    anchor_boot_id: row.anchor_boot_id,
    anchor_uptime_seconds: row.anchor_uptime_seconds,
    ignored_business_record_time: row.ignored_business_record_time,
    check_clock_offset_ms: row.check_clock_offset_ms,
  };
}

function createSubscriptionRepository(dbProvider) {
  function getDbInstance() {
    return dbProvider();
  }

  function ensureState(now = new Date()) {
    const nowIso = toIso(now);
    const db = getDbInstance();
    db.prepare(
      `
      INSERT INTO subscription_state (id, install_id, first_launch_at, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(id) DO NOTHING
    `
    ).run(STATE_ID, randomUUID(), nowIso, nowIso);
    return rowToState(db.prepare('SELECT * FROM subscription_state WHERE id = ?').get(STATE_ID));
  }

  function getState() {
    const row = getDbInstance()
      .prepare('SELECT * FROM subscription_state WHERE id = ?')
      .get(STATE_ID);
    return rowToState(row);
  }

  function getOrCreateInstallId(now = new Date()) {
    return ensureState(now).install_id;
  }

  function getOrCreateFirstLaunchAt(now = new Date()) {
    return ensureState(now).first_launch_at;
  }

  function saveSnapshot(
    storeId,
    snapshot,
    {
      checkedAt = new Date(),
      deviceNow = new Date(),
      uptimeReading = null,
      latestBusinessRecordTime = null,
    } = {}
  ) {
    const canonicalSnapshot = parseSnapshot(serializeSnapshot(snapshot));
    const checkedAtIso = toIso(checkedAt);
    const deviceNowMs = new Date(deviceNow).getTime();
    if (!Number.isFinite(deviceNowMs)) throw new TypeError('Expected a valid device date');
    const hasValidUptimeReading =
      uptimeReading &&
      typeof uptimeReading.bootId === 'string' &&
      uptimeReading.bootId.length > 0 &&
      Number.isFinite(uptimeReading.uptimeMs) &&
      uptimeReading.uptimeMs >= 0;
    const businessRecordTimeMs =
      latestBusinessRecordTime instanceof Date
        ? latestBusinessRecordTime.getTime()
        : latestBusinessRecordTime;
    const ignoredBusinessRecordTime =
      Number.isFinite(businessRecordTimeMs) &&
      businessRecordTimeMs > canonicalSnapshot.server_time + CLOCK_TOLERANCE_MS
        ? new Date(businessRecordTimeMs).toISOString()
        : null;
    const snapshotJson = JSON.stringify(serializeSnapshot(canonicalSnapshot));
    const db = getDbInstance();

    return db.transaction(() => {
      ensureState(checkedAt);
      db.prepare(
        `
        UPDATE subscription_state
        SET snapshot_json = ?,
            store_id = ?,
            latest_trusted_time = ?,
            last_checked_at = ?,
            last_check_error = NULL,
            retry_at = NULL,
            failure_count = 0,
            anchor_server_time = ?,
            anchor_boot_id = ?,
            anchor_uptime_seconds = ?,
            ignored_business_record_time = ?,
            check_clock_offset_ms = ?,
            updated_at = ?
        WHERE id = ?
      `
      ).run(
        snapshotJson,
        String(storeId),
        new Date(canonicalSnapshot.server_time).toISOString(),
        checkedAtIso,
        hasValidUptimeReading ? new Date(canonicalSnapshot.server_time).toISOString() : null,
        hasValidUptimeReading ? uptimeReading.bootId : null,
        hasValidUptimeReading ? uptimeReading.uptimeMs / 1000 : null,
        ignoredBusinessRecordTime,
        deviceNowMs - canonicalSnapshot.server_time,
        checkedAtIso,
        STATE_ID
      );
      return getState();
    })();
  }

  function recordCheckSuccess(checkedAt = new Date()) {
    const checkedAtIso = toIso(checkedAt);
    const db = getDbInstance();
    db.prepare(
      `
      UPDATE subscription_state
      SET last_checked_at = ?,
          last_check_error = NULL,
          retry_at = NULL,
          failure_count = 0,
          updated_at = ?
      WHERE id = ?
    `
    ).run(checkedAtIso, checkedAtIso, STATE_ID);
  }

  function getLatestBusinessRecordTime() {
    const row = getDbInstance()
      .prepare(
        `
      SELECT MAX(record_time) AS latest_record_time
      FROM (
        SELECT created_at AS record_time FROM "Order"
        UNION ALL SELECT started_at AS record_time FROM Shift
        UNION ALL SELECT ended_at AS record_time FROM Shift
        UNION ALL SELECT opened_at AS record_time FROM BusinessDay
        UNION ALL SELECT closed_at AS record_time FROM BusinessDay
      )
      WHERE record_time > 0
    `
      )
      .get();
    return Number.isFinite(row?.latest_record_time) ? row.latest_record_time : null;
  }

  function advanceLatestTrustedTime(observedTime) {
    const observedTimeMs = observedTime instanceof Date ? observedTime.getTime() : observedTime;
    if (!Number.isFinite(observedTimeMs)) throw new TypeError('Expected a valid trusted time');
    const nowIso = new Date(observedTimeMs).toISOString();
    const db = getDbInstance();
    return db.transaction(() => {
      const state = ensureState(new Date(observedTimeMs));
      const existingTimeMs =
        typeof state.latest_trusted_time === 'string'
          ? Date.parse(state.latest_trusted_time)
          : null;
      const trustedTimeMs = Number.isFinite(existingTimeMs)
        ? Math.max(existingTimeMs, observedTimeMs)
        : observedTimeMs;
      if (trustedTimeMs !== existingTimeMs) {
        db.prepare(
          `
          UPDATE subscription_state
          SET latest_trusted_time = ?, updated_at = ?
          WHERE id = ?
        `
        ).run(new Date(trustedTimeMs).toISOString(), nowIso, STATE_ID);
      }
      return trustedTimeMs;
    })();
  }

  function updateClockOffset(offsetMs, updatedAt = new Date()) {
    if (!Number.isFinite(offsetMs)) throw new TypeError('Expected a finite clock offset');
    const updatedAtIso = toIso(updatedAt);
    getDbInstance()
      .prepare(
        `
      UPDATE subscription_state
      SET check_clock_offset_ms = ?, updated_at = ?
      WHERE id = ?
    `
      )
      .run(Math.round(offsetMs), updatedAtIso, STATE_ID);
  }

  function recordCheckFailure({ errorCode, checkedAt = new Date(), retryAt }) {
    const checkedAtIso = toIso(checkedAt);
    const db = getDbInstance();
    return db.transaction(() => {
      const state = ensureState(checkedAt);
      const failureCount = state.failure_count + 1;
      const retryAtIso = retryAt
        ? toIso(retryAt)
        : new Date(new Date(checkedAtIso).getTime() + retryDelayMs(failureCount)).toISOString();
      db.prepare(
        `
        UPDATE subscription_state
        SET last_checked_at = ?,
            last_check_error = ?,
            retry_at = ?,
            failure_count = ?,
            updated_at = ?
        WHERE id = ?
      `
      ).run(
        checkedAtIso,
        sanitizeCheckErrorCode(errorCode),
        retryAtIso,
        failureCount,
        checkedAtIso,
        STATE_ID
      );
      return getState();
    })();
  }

  function recordAccessState(state, now = new Date()) {
    const nowIso = toIso(now);
    const db = getDbInstance();
    const previous =
      db.prepare('SELECT last_access_state FROM subscription_state WHERE id = ?').get(STATE_ID)
        ?.last_access_state ?? null;
    if (previous === state) return false;
    ensureState(now);
    db.prepare(
      'UPDATE subscription_state SET last_access_state = ?, updated_at = ? WHERE id = ?'
    ).run(state, nowIso, STATE_ID);
    return true;
  }

  return {
    ensureState,
    getState,
    getOrCreateInstallId,
    getOrCreateFirstLaunchAt,
    saveSnapshot,
    getLatestBusinessRecordTime,
    advanceLatestTrustedTime,
    updateClockOffset,
    recordCheckSuccess,
    recordCheckFailure,
    recordAccessState,
  };
}

const repository = createSubscriptionRepository(getDb);

export const {
  ensureState,
  getState,
  getOrCreateInstallId,
  getOrCreateFirstLaunchAt,
  saveSnapshot,
  getLatestBusinessRecordTime,
  advanceLatestTrustedTime,
  updateClockOffset,
  recordCheckSuccess,
  recordCheckFailure,
  recordAccessState,
} = repository;

export { createSubscriptionRepository };
