import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';

const dbPath = `data/test-subscription-worker-${randomUUID()}.db`;
let closeDatabase;
let getDb;
let paths;
let settingsService;
let subscriptionRepo;
let refreshSubscriptionIfDue;
let startSubscriptionWorker;
let stopSubscriptionWorker;
let subscriptionIntervalMs;
let subscriptionStartupDelayMs;
let originalFetch;

process.env.PORT ||= '8080';
process.env.PRINTER_NAME ||= 'TEST_PRINTER';
process.env.TELEGRAM_BOT_TOKEN ||= 'TEST_TOKEN';
process.env.DB_PATH = dbPath;

function setCloudSync(overrides = {}) {
  settingsService.set({
    key: 'cloud.sync',
    value: {
      version: 1,
      enabled: false,
      api_key: '',
      base_url: 'https://speypos-cloud-api.ryong.net',
      store_id: null,
      store_linked_at: null,
      store_client_name: null,
      store_last_seen_at: null,
      ...overrides,
    },
    value_type: 'json',
    category: 'Cloud Sync',
  });
}

function successResponse(now = new Date()) {
  const serverTime = now.getTime();
  return {
    ok: true,
    status: 200,
    json: async () => ({
      data: {
        store: { id: 'store-1' },
        store_client: { id: 'pos-client-1', name: 'POS' },
        subscription: {
          schema_version: 1,
          status: 'active',
          reason: null,
          message: null,
          plan_code: 'standard',
          plan_name: 'Standard',
          billing_cycle_id: 'bc_1',
          paid_until: new Date(serverTime + 24 * 60 * 60 * 1000).toISOString(),
          grace_until: new Date(serverTime + 8 * 24 * 60 * 60 * 1000).toISOString(),
          cancel_effective_at: null,
          next_check_at: new Date(serverTime + 24 * 60 * 60 * 1000).toISOString(),
          server_time: now.toISOString(),
        },
      },
    }),
  };
}

before(async () => {
  const database = await import('../storage/database.js');
  ({ closeDatabase, getDb } = database);
  ({ paths } = await import('../config/paths.js'));
  settingsService = await import('../services/settings.service.js');
  subscriptionRepo = await import('../storage/repositories/subscription.repo.js');
  const worker = await import('../services/subscription.worker.js');
  ({ refreshSubscriptionIfDue, startSubscriptionWorker, stopSubscriptionWorker } = worker);
  subscriptionIntervalMs = worker.SUBSCRIPTION_INTERVAL_MS;
  subscriptionStartupDelayMs = worker.SUBSCRIPTION_STARTUP_DELAY_MS;
  originalFetch = globalThis.fetch;
  database.initializeDatabase();
  settingsService.initializeSettings();
});

after(async () => {
  await stopSubscriptionWorker();
  globalThis.fetch = originalFetch;
  closeDatabase();
  await fs.rm(paths.db.path, { force: true });
  await fs.rm(`${paths.db.path}-wal`, { force: true });
  await fs.rm(`${paths.db.path}-shm`, { force: true });
});

test('without an API key the worker records trial state and makes no network call', async () => {
  const now = new Date();
  let fetchCalls = 0;
  globalThis.fetch = async () => {
    fetchCalls += 1;
    throw new Error('fetch should not be called');
  };

  const result = await refreshSubscriptionIfDue({ now });

  assert.deepEqual(result, {
    checked: false,
    reason: 'missing_api_key',
    access_state: 'unlinked_trial',
  });
  assert.equal(fetchCalls, 0);
  assert.equal(subscriptionRepo.getState().first_launch_at, now.toISOString());
});

test('worker checks when due, sends install identity, and persists only subscription state', async () => {
  const now = new Date();
  let requestUrl;
  let requestBody;
  let fetchCalls = 0;
  setCloudSync({
    api_key: 'test-api-key',
    base_url: 'https://cloud.example.test',
    store_id: 'store-1',
  });
  globalThis.fetch = async (url, options) => {
    fetchCalls += 1;
    requestUrl = url;
    requestBody = JSON.parse(options.body);
    return successResponse(now);
  };

  const result = await refreshSubscriptionIfDue({ now });

  assert.equal(result.checked, true);
  assert.equal(result.success, true);
  assert.equal(result.store_id, 'store-1');
  assert.equal(result.access_state, 'active');
  assert.equal(fetchCalls, 1);
  assert.equal(requestUrl, 'https://cloud.example.test/pos/handshake');
  assert.equal(requestBody.client.install_id, subscriptionRepo.getState().install_id);
  assert.equal(requestBody.client.device_time, now.toISOString());
  assert.equal(settingsService.getJSON('cloud.sync').store_id, 'store-1');
  assert.equal(subscriptionRepo.getState().snapshot.status, 'active');

  const notDue = await refreshSubscriptionIfDue({ now: new Date() });
  assert.equal(notDue.checked, false);
  assert.equal(notDue.reason, 'not_due');
  assert.equal(fetchCalls, 1);
});

test('failed renewal retains the last snapshot, records retry, and force bypasses backoff', async () => {
  const now = new Date();
  const serverTime = now.getTime() - 2_000;
  const savedBeforeFailure = subscriptionRepo.saveSnapshot('store-1', {
    schema_version: 1,
    status: 'active',
    reason: null,
    message: null,
    plan_code: 'previous-plan',
    plan_name: 'Previous plan',
    billing_cycle_id: 'bc_previous',
    paid_until: new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString(),
    grace_until: new Date(now.getTime() + 8 * 24 * 60 * 60 * 1000).toISOString(),
    cancel_effective_at: null,
    next_check_at: new Date(now.getTime() - 1_000).toISOString(),
    server_time: new Date(serverTime).toISOString(),
  }, { checkedAt: now, deviceNow: now });
  let fetchCalls = 0;
  globalThis.fetch = async () => {
    fetchCalls += 1;
    return {
      ok: false,
      status: 409,
      statusText: 'Conflict',
      json: async () => ({
        errors: [{ code: 'SUBSCRIPTION_NOT_CONFIGURED', message: 'Not configured' }],
        meta: { request_id: 'worker-409' },
      }),
    };
  };

  const failed = await refreshSubscriptionIfDue({ now });
  assert.equal(failed.checked, true);
  assert.equal(failed.success, false);
  assert.equal(failed.last_check_error, 'SUBSCRIPTION_NOT_CONFIGURED');
  assert.deepEqual(subscriptionRepo.getState().snapshot, savedBeforeFailure.snapshot);
  assert.equal(fetchCalls, 1);

  const delayed = await refreshSubscriptionIfDue({ now: new Date(now.getTime() + 30 * 60 * 1000) });
  assert.equal(delayed.checked, false);
  assert.equal(delayed.reason, 'not_due');
  assert.equal(fetchCalls, 1);

  const forced = await refreshSubscriptionIfDue({ force: true, now: new Date(now.getTime() + 30 * 60 * 1000) });
  assert.equal(forced.checked, true);
  assert.equal(forced.success, false);
  assert.equal(fetchCalls, 2);
  assert.deepEqual(subscriptionRepo.getState().snapshot, savedBeforeFailure.snapshot);
});

test('worker schedules a delayed startup check and 15-minute periodic checks', async (t) => {
  let startupDelay;
  let intervalDelay;
  let startupTimer;
  let periodicTimer;
  let clearedStartup;
  let clearedPeriodic;
  t.mock.method(globalThis, 'setTimeout', (callback, delay) => {
    startupTimer = callback;
    startupDelay = delay;
    return 'startup-timer';
  });
  t.mock.method(globalThis, 'setInterval', (callback, delay) => {
    periodicTimer = callback;
    intervalDelay = delay;
    return 'periodic-timer';
  });
  t.mock.method(globalThis, 'clearTimeout', (timer) => {
    clearedStartup = timer;
  });
  t.mock.method(globalThis, 'clearInterval', (timer) => {
    clearedPeriodic = timer;
  });

  startSubscriptionWorker();
  assert.equal(startupDelay, 5_000);
  assert.equal(intervalDelay, 15 * 60 * 1000);
  assert.equal(typeof startupTimer, 'function');
  assert.equal(typeof periodicTimer, 'function');
  assert.equal(subscriptionStartupDelayMs, 5_000);
  assert.equal(subscriptionIntervalMs, 15 * 60 * 1000);

  await stopSubscriptionWorker();
  assert.equal(clearedStartup, 'startup-timer');
  assert.equal(clearedPeriodic, 'periodic-timer');
});
