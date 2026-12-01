import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';

const dbPath = `data/test-subscription-enforcement-${randomUUID()}.db`;
let appServer;
let closeDatabase;
let getDb;
let paths;
let settingsService;
let subscriptionRepo;
let stopSubscriptionWorker;
let baseUrl;

process.env.PORT ||= '8080';
process.env.PRINTER_NAME ||= 'TEST_PRINTER';
process.env.TELEGRAM_BOT_TOKEN ||= 'TEST_TOKEN';
process.env.DB_PATH = dbPath;
process.env.BUSINESS_DAY_ENABLED = 'true';

function setCloudSync({ store_id = 'store-locked', api_key = '' } = {}) {
  settingsService.set({
    key: 'cloud.sync',
    value: {
      version: 1,
      enabled: false,
      api_key,
      base_url: 'https://speypos-cloud-api.ryong.net',
      store_id,
      store_linked_at: null,
      store_client_name: null,
      store_last_seen_at: null,
    },
    value_type: 'json',
    category: 'Cloud Sync',
  });
}

async function request(path, { method = 'GET', body, headers = {} } = {}) {
  const response = await fetch(`${baseUrl}/api${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

before(async () => {
  const database = await import('../storage/database.js');
  ({ closeDatabase, getDb } = database);
  ({ paths } = await import('../config/paths.js'));
  settingsService = await import('../services/settings.service.js');
  subscriptionRepo = await import('../storage/repositories/subscription.repo.js');
  ({ stopSubscriptionWorker } = await import('../services/subscription.worker.js'));

  database.initializeDatabase();
  settingsService.initializeSettings();

  const [shiftRouter, orderRouter, settingsRouter, syncRouter, subscriptionRouter] =
    await Promise.all([
      import('../routes/shift.routes.js'),
      import('../routes/order.routes.js'),
      import('../routes/settings.routes.js'),
      import('../routes/sync.routes.js'),
      import('../routes/subscription.routes.js'),
    ]);
  const app = express();
  app.use(express.json());
  app.use('/api', shiftRouter.default);
  app.use('/api', orderRouter.default);
  app.use('/api', settingsRouter.default);
  app.use('/api', syncRouter.default);
  app.use('/api', subscriptionRouter.default);
  appServer = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    appServer.once('listening', resolve);
    appServer.once('error', reject);
  });
  baseUrl = `http://127.0.0.1:${appServer.address().port}`;
});

beforeEach(() => {
  const db = getDb();
  db.exec(`
    DELETE FROM "Order";
    DELETE FROM StaffShift;
    DELETE FROM Shift;
    DELETE FROM BusinessDay;
    DELETE FROM DayClose;
    DELETE FROM subscription_state;
  `);
  setCloudSync();
});

after(async () => {
  await stopSubscriptionWorker();
  appServer.closeAllConnections?.();
  await new Promise((resolve, reject) => {
    appServer.close((error) => (error ? reject(error) : resolve()));
  });
  closeDatabase();
  await fs.rm(paths.db.path, { force: true });
  await fs.rm(`${paths.db.path}-wal`, { force: true });
  await fs.rm(`${paths.db.path}-shm`, { force: true });
});

test('status endpoint returns current access, subscription, clock, and check fields', async () => {
  const response = await request('/subscription/status');

  assert.equal(response.status, 200);
  assert.equal(response.body.access_state, 'restricted');
  assert.equal(response.body.subscription, null);
  assert.equal(response.body.store_id, 'store-locked');
  assert.equal(typeof response.body.first_launch_at, 'string');
  assert.equal(response.body.trial_ends_at, null);
  assert.equal(typeof response.body.effective_now, 'string');
  assert.equal(typeof response.body.clock_rollback_detected, 'boolean');
  assert.equal(typeof response.body.clock_ahead_detected, 'boolean');
  assert.equal(response.body.last_checked_at, null);
  assert.equal(response.body.last_check_error, null);
  assert.equal(Object.hasOwn(response.body, 'api_key'), false);
});

test('restricted access blocks both shift creation routes and order creation before side effects', async () => {
  const db = getDb();
  const openedShift = await request('/shifts/open', {
    method: 'POST',
    body: { staff_id: 'staff-1' },
  });
  const legacyShift = await request('/shift', {
    method: 'POST',
    body: { date: '2026-12-01', status: 'open' },
  });
  const order = await request('/orders', {
    method: 'POST',
    body: { shift_id: 'shift-1', staff_id: 'staff-1', items: [] },
  });

  for (const response of [openedShift, legacyShift, order]) {
    assert.equal(response.status, 403);
    assert.equal(response.body.error, 'SUBSCRIPTION_RESTRICTED');
    assert.equal(response.body.message, 'Subscription access is unavailable.');
  }
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM BusinessDay').get().count, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM Shift').get().count, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM "Order"').get().count, 0);
});

test('manual suspension message is returned and non-business operations remain available', async () => {
  const now = Date.now();
  const message = 'Please contact your subscription provider.';
  subscriptionRepo.saveSnapshot('store-locked', {
    schema_version: 1,
    status: 'suspended',
    reason: 'manual',
    message,
    plan_code: 'standard',
    plan_name: 'Standard',
    billing_cycle_id: 'bc_manual',
    paid_until: new Date(now + 24 * 60 * 60 * 1000).toISOString(),
    grace_until: new Date(now + 8 * 24 * 60 * 60 * 1000).toISOString(),
    cancel_effective_at: null,
    next_check_at: new Date(now + 60 * 60 * 1000).toISOString(),
    server_time: new Date(now).toISOString(),
  });

  const blockedOrder = await request('/orders', {
    method: 'POST',
    body: { shift_id: 'shift-1', staff_id: 'staff-1', items: [] },
  });
  assert.equal(blockedOrder.status, 403);
  assert.equal(blockedOrder.body.message, message);

  const status = await request('/subscription/status');
  assert.equal(status.body.access_state, 'restricted');
  assert.equal(status.body.subscription.reason, 'manual');
  assert.equal(status.body.subscription.message, message);

  assert.equal(
    (
      await request('/orders/missing/pay', {
        method: 'POST',
        body: { payment_type: 'cash', amount: 100 },
      })
    ).status,
    404
  );
  assert.equal(
    (
      await request('/orders/missing/void', {
        method: 'PATCH',
        body: { void_reason: 'other' },
      })
    ).status,
    404
  );
  assert.equal((await request('/orders/missing/print', { method: 'POST', body: {} })).status, 404);
  assert.equal((await request('/settings')).status, 200);
  assert.equal(
    (
      await request('/sync/orders', {
        method: 'POST',
        body: {},
        headers: { 'X-User-Role': 'admin' },
      })
    ).status,
    400
  );

  const today = new Date().toISOString().slice(0, 10);
  getDb()
    .prepare(
      `
    INSERT INTO BusinessDay (id, store_id, business_date, status, opened_at, closed_at, created_at)
    VALUES (?, 'default', ?, 'CLOSED', ?, ?, ?)
  `
    )
    .run(randomUUID(), today, now - 60_000, now, now);
  const closedDay = await request(`/shift/close-day?date=${today}`, { method: 'POST' });
  assert.equal(closedDay.status, 409);
  assert.equal(closedDay.body.error, 'DAY_ALREADY_CLOSED');
});

test('unlinked trial is allowed through the creation guard and Check now is queued and rate limited', async () => {
  setCloudSync({ store_id: null });
  const status = await request('/subscription/status');
  assert.equal(status.body.access_state, 'unlinked_trial');

  const shift = await request('/shifts/open', { method: 'POST', body: {} });
  assert.equal(shift.status, 400);
  assert.notEqual(shift.body.error, 'SUBSCRIPTION_RESTRICTED');

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const queued = await request('/subscription/check', { method: 'POST' });
    assert.equal(queued.status, 202);
    assert.deepEqual(queued.body, { queued: true });
  }
  const rateLimited = await request('/subscription/check', { method: 'POST' });
  assert.equal(rateLimited.status, 429);
});
