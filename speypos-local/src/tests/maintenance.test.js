import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'crypto';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { ValidationError } from '../validators/settings.validator.js';

let closeDatabase;
let getDb;
let settingsService;
let settingsRepo;
let runMaintenance;
let paths;
let originalLogs;
let testLogs;

const dbPath = `data/test-maintenance-${randomUUID()}.db`;
const DAY_MS = 24 * 60 * 60 * 1000;

function setNumber(key, value) {
  return settingsService.set({ key, value, value_type: 'number', category: 'System' });
}

function seedShiftWithOrder(createdAt, { open = false } = {}) {
  const db = getDb();
  const shiftId = randomUUID();
  const orderId = randomUUID();
  db.prepare('INSERT INTO Shift (id, status, started_at, ended_at, date) VALUES (?, ?, ?, ?, ?)')
    .run(shiftId, open ? 'open' : 'closed', createdAt - 1000, open ? null : createdAt, '2026-06-01');
  db.prepare(`INSERT INTO "Order"
    (id, shift_id, staff_id, status, total_amount, total_items, created_at, cloud_sync_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(orderId, shiftId, 'staff-1', 'completed', 1000, 1, createdAt, createdAt);
  return { shiftId, orderId };
}

before(async () => {
  process.env.PORT = process.env.PORT || '8080';
  process.env.PRINTER_NAME = process.env.PRINTER_NAME || 'TEST_PRINTER';
  process.env.TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || 'TEST_TOKEN';
  process.env.DB_PATH = dbPath;

  const database = await import('../storage/database.js');
  ({ closeDatabase, getDb } = database);
  settingsService = await import('../services/settings.service.js');
  settingsRepo = await import('../storage/repositories/settings.repo.js');
  ({ runMaintenance } = await import('../services/maintenance.service.js'));
  ({ paths } = await import('../config/paths.js'));
  originalLogs = paths.logs;
  testLogs = await fs.mkdtemp(path.join(os.tmpdir(), 'speypos-maintenance-'));
  paths.logs = testLogs;

  database.initializeDatabase();
  settingsService.initializeSettings();
  getDb().prepare('INSERT INTO Staff (id, name, password, role, status, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run('staff-1', 'Test Staff', 'password', 'admin', 'active', Date.now());
});

after(async () => {
  closeDatabase();
  paths.logs = originalLogs;
  await fs.rm(path.join(paths.projectRoot, dbPath), { force: true });
  await fs.rm(path.join(paths.projectRoot, `${dbPath}-wal`), { force: true });
  await fs.rm(path.join(paths.projectRoot, `${dbPath}-shm`), { force: true });
  await fs.rm(testLogs, { recursive: true, force: true });
});

test('retention defaults are seeded without changing the cleanup interval', () => {
  assert.equal(settingsService.getNumber('maintenance.retention_days'), 30);
  assert.equal(settingsService.getNumber('maintenance.retention_interval_days'), 30);
  assert.equal(settingsRepo.getSettingByKey('maintenance.retention_days').value, '30');
});

for (const days of [30, 60, 120, 7]) {
  test(`maintenance retains ${days} days with an exact exclusive cutoff`, async (t) => {
    const now = Date.now();
    t.mock.method(Date, 'now', () => now);
    setNumber('maintenance.retention_days', days);
    setNumber('maintenance.last_run_at', 0);

    const cutoff = now - days * DAY_MS;
    const expired = seedShiftWithOrder(cutoff - 1);
    const boundary = seedShiftWithOrder(cutoff);
    const recent = seedShiftWithOrder(cutoff + 1);
    const open = seedShiftWithOrder(cutoff - 1, { open: true });
    const occupied = seedShiftWithOrder(now);
    getDb().prepare('UPDATE Shift SET ended_at = ? WHERE id = ?').run(cutoff - 1, occupied.shiftId);

    await runMaintenance();

    const order = getDb().prepare('SELECT id FROM "Order" WHERE id = ?');
    const shift = getDb().prepare('SELECT id FROM Shift WHERE id = ?');
    assert.equal(order.get(expired.orderId), undefined);
    assert.equal(shift.get(expired.shiftId), undefined);
    assert.ok(order.get(boundary.orderId), 'Order exactly at cutoff must remain');
    assert.ok(shift.get(boundary.shiftId));
    assert.ok(order.get(recent.orderId));
    assert.ok(shift.get(recent.shiftId));
    assert.ok(shift.get(open.shiftId), 'Empty open shifts must remain');
    assert.ok(shift.get(occupied.shiftId), 'Old shifts with retained orders must remain');
    assert.equal(settingsService.getNumber('maintenance.last_run_at'), now);
  });
}

test('retention persists across settings initialization without changing the schedule', () => {
  setNumber('maintenance.retention_days', 45);
  settingsService.initializeSettings();
  assert.equal(settingsService.getNumber('maintenance.retention_days'), 45);
  assert.equal(settingsRepo.getSettingByKey('maintenance.retention_days').value, '45');
  assert.equal(settingsService.getNumber('maintenance.retention_interval_days'), 30);
});

test('invalid retention values are rejected without changing the saved policy', () => {
  setNumber('maintenance.retention_days', 45);
  for (const value of [0, -1, 1.5, '60', null, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => setNumber('maintenance.retention_days', value), ValidationError);
  }
  assert.throws(() => settingsService.set({
    key: 'maintenance.retention_days', value: '60', value_type: 'string', category: 'System',
  }), ValidationError);
  assert.equal(settingsService.getNumber('maintenance.retention_days'), 45);
  assert.equal(settingsRepo.getSettingByKey('maintenance.retention_days').value, '45');
});

test('short retention does not shorten the maintenance interval', async () => {
  const now = Date.now();
  setNumber('maintenance.retention_days', 1);
  setNumber('maintenance.last_run_at', now - 3600000);
  const expired = seedShiftWithOrder(now - 31 * DAY_MS);

  await runMaintenance();

  assert.ok(getDb().prepare('SELECT id FROM "Order" WHERE id = ?').get(expired.orderId));
  assert.equal(settingsService.getNumber('maintenance.last_run_at'), now - 3600000);
});

test('log cleanup keeps its separate 30-day policy', async () => {
  const now = Date.now();
  const oldLog = path.join(testLogs, 'old.log');
  const recentLog = path.join(testLogs, 'recent.log');
  await fs.writeFile(oldLog, 'old');
  await fs.writeFile(recentLog, 'recent');
  await fs.utimes(oldLog, new Date(now - 31 * DAY_MS), new Date(now - 31 * DAY_MS));
  await fs.utimes(recentLog, new Date(now - 29 * DAY_MS), new Date(now - 29 * DAY_MS));
  setNumber('maintenance.retention_days', 120);
  setNumber('maintenance.last_run_at', 0);

  await runMaintenance();

  await assert.rejects(fs.access(oldLog), { code: 'ENOENT' });
  await fs.access(recentLog);
});
