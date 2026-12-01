import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';

const dbPath = `data/test-subscription-settings-${randomUUID()}.db`;
const subscription = {
  schema_version: 1,
  status: 'active',
  reason: null,
  message: null,
  plan_code: 'standard',
  plan_name: 'Standard',
  billing_cycle_id: 'bc_1',
  paid_until: '2026-12-10T00:00:00Z',
  grace_until: '2026-12-17T00:00:00Z',
  cancel_effective_at: null,
  next_check_at: '2026-12-10T00:00:00Z',
  server_time: '2026-12-01T00:00:00Z',
};

let closeDatabase;
let getDb;
let paths;
let settingsRepo;
let subscriptionRepo;
let upsertSetting;
let originalFetch;

process.env.PORT ||= '8080';
process.env.PRINTER_NAME ||= 'TEST_PRINTER';
process.env.TELEGRAM_BOT_TOKEN ||= 'TEST_TOKEN';
process.env.DB_PATH = dbPath;

before(async () => {
  const database = await import('../storage/database.js');
  ({ closeDatabase, getDb } = database);
  ({ paths } = await import('../config/paths.js'));
  settingsRepo = await import('../storage/repositories/settings.repo.js');
  subscriptionRepo = await import('../storage/repositories/subscription.repo.js');
  ({ upsertSetting } = await import('../controllers/settings.controller.js'));
  const settingsService = await import('../services/settings.service.js');
  originalFetch = globalThis.fetch;
  database.initializeDatabase();
  settingsService.initializeSettings();
});

after(async () => {
  globalThis.fetch = originalFetch;
  closeDatabase();
  await fs.rm(paths.db.path, { force: true });
  await fs.rm(`${paths.db.path}-wal`, { force: true });
  await fs.rm(`${paths.db.path}-shm`, { force: true });
});

test('admin cloud.sync handshake persists subscription separately and does not return it as a setting', async () => {
  let requestUrl;
  let requestBody;
  globalThis.fetch = async (url, options) => {
    requestUrl = url;
    requestBody = JSON.parse(options.body);
    return {
      ok: true,
      status: 200,
      json: async () => ({
        data: {
          store: { id: 42 },
          store_client: { id: 7, name: 'POS client' },
          subscription,
        },
        meta: { request_id: 'settings-handshake-test' },
      }),
    };
  };

  const req = {
    params: { key: 'cloud.sync' },
    body: {
      value: { enabled: true, api_key: 'test-secret' },
      value_type: 'json',
      category: 'Cloud Sync',
    },
  };
  const res = {
    statusCode: null,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(value) {
      this.body = value;
      return this;
    },
  };

  await upsertSetting(req, res);

  assert.equal(res.statusCode, 200);
  assert.equal(requestUrl, 'https://speypos-cloud-api.ryong.net/pos/handshake');
  assert.match(requestBody.client.install_id, /^[0-9a-f-]{36}$/);
  assert.equal(res.body.value.store_id, '42');
  assert.equal(Object.hasOwn(res.body.value, 'subscription'), false);

  const state = subscriptionRepo.getState();
  assert.equal(state.install_id, requestBody.client.install_id);
  assert.equal(state.store_id, '42');
  assert.equal(state.snapshot.plan_code, 'standard');
  assert.equal(state.latest_trusted_time, '2026-12-01T00:00:00.000Z');

  const savedCloudSettings = JSON.parse(settingsRepo.getSettingByKey('cloud.sync').value);
  assert.equal(savedCloudSettings.store_id, '42');
  assert.equal(Object.hasOwn(savedCloudSettings, 'subscription'), false);
  assert.ok(getDb().prepare("SELECT 1 FROM sqlite_master WHERE name = 'subscription_state'").get());
});
