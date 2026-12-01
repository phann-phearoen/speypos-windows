import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Database from 'better-sqlite3';

process.env.PORT ||= '8080';
process.env.DB_PATH ||= ':memory:';
process.env.PRINTER_NAME ||= 'TEST_PRINTER';
process.env.TELEGRAM_BOT_TOKEN ||= 'TEST_TOKEN';

let db;
let repo;

before(async () => {
  db = new Database(':memory:');
  db.exec(`
    CREATE TABLE "Order" (created_at INTEGER NOT NULL);
    CREATE TABLE Shift (started_at INTEGER NOT NULL, ended_at INTEGER);
    CREATE TABLE BusinessDay (opened_at INTEGER NOT NULL, closed_at INTEGER);
  `);
  const migration = readFileSync(
    new URL('../storage/migrations/014_subscription_state.sql', import.meta.url),
    'utf8'
  );
  db.exec(migration);
  const { createSubscriptionRepository } =
    await import('../storage/repositories/subscription.repo.js');
  repo = createSubscriptionRepository(() => db);
});

after(() => {
  db.close();
});

const subscription = {
  schema_version: 1,
  status: 'active',
  reason: null,
  message: null,
  plan_code: 'standard',
  plan_name: 'Standard',
  billing_cycle_id: 'bc_1',
  paid_until: Date.parse('2026-12-10T00:00:00Z'),
  grace_until: Date.parse('2026-12-17T00:00:00Z'),
  cancel_effective_at: null,
  next_check_at: Date.parse('2026-12-10T00:00:00Z'),
  server_time: Date.parse('2026-12-01T00:00:00Z'),
};

test('subscription data has a dedicated table and no Settings entry', () => {
  assert.equal(repo.getState(), null);
  const table = db
    .prepare(
      `
    SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'subscription_state'
  `
    )
    .get();
  assert.deepEqual(table, { name: 'subscription_state' });
  assert.equal(
    db.prepare("SELECT name FROM sqlite_master WHERE name = 'Settings'").get(),
    undefined
  );
});

test('installation identity and snapshot survive repository instances', () => {
  const firstLaunch = new Date('2026-12-01T10:00:00Z');
  const installId = repo.getOrCreateInstallId(firstLaunch);
  assert.match(installId, /^[0-9a-f-]{36}$/);
  assert.equal(
    repo.getOrCreateFirstLaunchAt(new Date('2026-12-02T10:00:00Z')),
    firstLaunch.toISOString()
  );

  const saved = repo.saveSnapshot('store-1', subscription, {
    checkedAt: firstLaunch,
    deviceNow: new Date('2026-12-01T10:00:05Z'),
  });
  assert.equal(saved.install_id, installId);
  assert.equal(saved.store_id, 'store-1');
  assert.deepEqual(saved.snapshot, subscription);
  assert.equal(saved.latest_trusted_time, '2026-12-01T00:00:00.000Z');
  assert.equal(saved.last_checked_at, firstLaunch.toISOString());
  assert.equal(saved.last_check_error, null);
  assert.equal(saved.failure_count, 0);
  assert.equal(repo.getState().snapshot.status, 'active');
});

test('failed checks persist safe errors and capped retry times without changing the last snapshot', () => {
  repo.getOrCreateInstallId(new Date('2026-12-01T10:00:00Z'));
  const savedSnapshot = repo.saveSnapshot('store-1', subscription);
  const checkAt = new Date('2026-12-01T12:00:00Z');

  const firstFailure = repo.recordCheckFailure({
    errorCode: 'SUBSCRIPTION_NOT_CONFIGURED',
    checkedAt: checkAt,
  });
  assert.equal(firstFailure.failure_count, 1);
  assert.equal(firstFailure.last_check_error, 'SUBSCRIPTION_NOT_CONFIGURED');
  assert.equal(firstFailure.retry_at, '2026-12-01T13:00:00.000Z');
  assert.deepEqual(firstFailure.snapshot, savedSnapshot.snapshot);

  const secondFailure = repo.recordCheckFailure({
    errorCode: 'unexpected error with details',
    checkedAt: new Date('2026-12-01T13:00:00Z'),
  });
  assert.equal(secondFailure.failure_count, 2);
  assert.equal(secondFailure.last_check_error, 'request_failed');
  assert.equal(secondFailure.retry_at, '2026-12-01T15:00:00.000Z');
  assert.deepEqual(secondFailure.snapshot, savedSnapshot.snapshot);
});

test('a successful snapshot replacement clears retry state but retains install identity', () => {
  const identity = repo.getState();
  const checkedAt = new Date('2026-12-02T00:00:00Z');
  repo.recordCheckFailure({ errorCode: 'network_error', checkedAt });

  const replacement = {
    ...subscription,
    status: 'grace',
    reason: 'overdue',
    server_time: Date.parse('2026-12-02T00:00:00Z'),
    next_check_at: Date.parse('2026-12-02T06:00:00Z'),
  };
  const result = repo.saveSnapshot('store-2', replacement, { checkedAt });

  assert.equal(result.install_id, identity.install_id);
  assert.equal(result.first_launch_at, identity.first_launch_at);
  assert.equal(result.store_id, 'store-2');
  assert.equal(result.snapshot.status, 'grace');
  assert.equal(result.failure_count, 0);
  assert.equal(result.retry_at, null);
  assert.equal(result.last_check_error, null);
  assert.equal(result.latest_trusted_time, '2026-12-02T00:00:00.000Z');
});

test('snapshot save anchors server time and ignores future-dated business records', () => {
  const futureRecordTime = subscription.server_time + 11 * 60 * 1000;
  db.prepare('INSERT INTO "Order" (created_at) VALUES (?)').run(futureRecordTime);
  db.prepare('INSERT INTO Shift (started_at, ended_at) VALUES (?, ?)').run(
    subscription.server_time + 1_000,
    subscription.server_time + 2_000
  );
  db.prepare('INSERT INTO BusinessDay (opened_at, closed_at) VALUES (?, ?)').run(
    subscription.server_time + 3_000,
    null
  );

  const result = repo.saveSnapshot('store-1', subscription, {
    checkedAt: new Date(subscription.server_time),
    deviceNow: new Date(subscription.server_time + 5_000),
    uptimeReading: { bootId: 'boot-42', uptimeMs: 125_000 },
    latestBusinessRecordTime: repo.getLatestBusinessRecordTime(),
  });

  assert.equal(result.anchor_server_time, new Date(subscription.server_time).toISOString());
  assert.equal(result.anchor_boot_id, 'boot-42');
  assert.equal(result.anchor_uptime_seconds, 125);
  assert.equal(result.ignored_business_record_time, new Date(futureRecordTime).toISOString());
  assert.equal(repo.getLatestBusinessRecordTime(), futureRecordTime);
});

test('trusted time only advances between successful server snapshots', () => {
  repo.saveSnapshot('store-1', subscription);
  assert.equal(
    repo.advanceLatestTrustedTime(subscription.server_time + 60_000),
    subscription.server_time + 60_000
  );
  assert.equal(
    repo.advanceLatestTrustedTime(subscription.server_time - 60_000),
    subscription.server_time + 60_000
  );
  assert.equal(
    repo.getState().latest_trusted_time,
    new Date(subscription.server_time + 60_000).toISOString()
  );
});

test('access state tracking reports only transitions', () => {
  assert.equal(repo.recordAccessState('unlinked_trial', new Date('2026-12-01T10:00:00Z')), true);
  assert.equal(repo.recordAccessState('unlinked_trial', new Date('2026-12-01T10:01:00Z')), false);
  assert.equal(repo.recordAccessState('active', new Date('2026-12-01T10:02:00Z')), true);
});
