import { randomUUID } from 'node:crypto';
import { getDb } from '../database.js';
import {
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
    db.prepare(`
      INSERT INTO subscription_state (id, install_id, first_launch_at, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(id) DO NOTHING
    `).run(STATE_ID, randomUUID(), nowIso, nowIso);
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

  function saveSnapshot(storeId, snapshot, { checkedAt = new Date(), deviceNow = new Date() } = {}) {
    const canonicalSnapshot = parseSnapshot(serializeSnapshot(snapshot));
    const checkedAtIso = toIso(checkedAt);
    const deviceNowMs = new Date(deviceNow).getTime();
    if (!Number.isFinite(deviceNowMs)) throw new TypeError('Expected a valid device date');
    const snapshotJson = JSON.stringify(serializeSnapshot(canonicalSnapshot));
    const db = getDbInstance();

    return db.transaction(() => {
      ensureState(checkedAt);
      db.prepare(`
        UPDATE subscription_state
        SET snapshot_json = ?,
            store_id = ?,
            latest_trusted_time = ?,
            last_checked_at = ?,
            last_check_error = NULL,
            retry_at = NULL,
            failure_count = 0,
            check_clock_offset_ms = ?,
            updated_at = ?
        WHERE id = ?
      `).run(
        snapshotJson,
        String(storeId),
        new Date(canonicalSnapshot.server_time).toISOString(),
        checkedAtIso,
        deviceNowMs - canonicalSnapshot.server_time,
        checkedAtIso,
        STATE_ID,
      );
      return getState();
    })();
  }

  function recordCheckSuccess(checkedAt = new Date()) {
    const checkedAtIso = toIso(checkedAt);
    const db = getDbInstance();
    db.prepare(`
      UPDATE subscription_state
      SET last_checked_at = ?,
          last_check_error = NULL,
          retry_at = NULL,
          failure_count = 0,
          updated_at = ?
      WHERE id = ?
    `).run(checkedAtIso, checkedAtIso, STATE_ID);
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
      db.prepare(`
        UPDATE subscription_state
        SET last_checked_at = ?,
            last_check_error = ?,
            retry_at = ?,
            failure_count = ?,
            updated_at = ?
        WHERE id = ?
      `).run(
        checkedAtIso,
        sanitizeCheckErrorCode(errorCode),
        retryAtIso,
        failureCount,
        checkedAtIso,
        STATE_ID,
      );
      return getState();
    })();
  }

  function recordAccessState(state, now = new Date()) {
    const nowIso = toIso(now);
    const db = getDbInstance();
    const previous = db.prepare('SELECT last_access_state FROM subscription_state WHERE id = ?')
      .get(STATE_ID)?.last_access_state ?? null;
    if (previous === state) return false;
    ensureState(now);
    db.prepare('UPDATE subscription_state SET last_access_state = ?, updated_at = ? WHERE id = ?')
      .run(state, nowIso, STATE_ID);
    return true;
  }

  return {
    ensureState,
    getState,
    getOrCreateInstallId,
    getOrCreateFirstLaunchAt,
    saveSnapshot,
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
  recordCheckSuccess,
  recordCheckFailure,
  recordAccessState,
} = repository;

export { createSubscriptionRepository };
