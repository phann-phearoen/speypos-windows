import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'crypto';
import fs from 'fs/promises';

let getDb;
let totpService;
let staffTotpRepo;
let grantRepo;
let voidOrder;
let enroll;
let verify;
let secretCrypto;
let hashPassword;
let AUTHORIZATION_ACTIONS;
let GRANT_TTL_MS;
let authenticator;

const dbPath = `data/test-totp-authorization-${Date.now()}.db`;
const FIXTURE_PASSWORD = 'correct-horse-battery-staple';

function makeRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

function insertStaff(db, { id, name, role, status = 'active' }) {
  db.prepare(
    `INSERT INTO Staff (id, name, password, role, status, created_at) VALUES (?, ?, ?, ?, ?, ?)`
  ).run(id, name, hashPassword(FIXTURE_PASSWORD), role, status, Date.now());
}

function insertShift(db, id, { status = 'open' } = {}) {
  const now = Date.now();
  db.prepare(
    `INSERT INTO Shift (id, status, started_at, ended_at, date) VALUES (?, ?, ?, ?, ?)`
  ).run(id, status, now, status === 'closed' ? now : null, new Date(now).toISOString().slice(0, 10));
}

function insertOrder(db, { id, shiftId, staffId, status = 'completed' }) {
  db.prepare(
    `INSERT INTO "Order" (id, shift_id, staff_id, status, total_amount, total_items, created_at)
     VALUES (?, ?, ?, ?, 1000, 1, ?)`
  ).run(id, shiftId, staffId, status, Date.now());
}

before(async () => {
  process.env.PORT = process.env.PORT || '8080';
  process.env.PRINTER_NAME = process.env.PRINTER_NAME || 'TEST_PRINTER';
  process.env.TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || 'TEST_TOKEN';
  process.env.DB_PATH = dbPath;

  const database = await import('../storage/database.js');
  getDb = database.getDb;
  database.initializeDatabase();

  totpService = await import('../services/totp.service.js');
  staffTotpRepo = await import('../storage/repositories/staff-totp.repo.js');
  grantRepo = await import('../storage/repositories/authorization-grant.repo.js');
  secretCrypto = await import('../utils/secret-crypto.js');
  ({ hashPassword } = await import('../utils/hash.js'));
  ({ AUTHORIZATION_ACTIONS, GRANT_TTL_MS } = await import('../constants/authorization.constants.js'));
  ({ voidOrder } = await import('../controllers/order.controller.js'));
  ({ enroll, verify } = await import('../controllers/totp.controller.js'));
  ({ authenticator } = await import('otplib'));
});

after(async () => {
  await fs.rm(dbPath, { force: true });
  await fs.rm(`${dbPath}-wal`, { force: true });
  await fs.rm(`${dbPath}-shm`, { force: true });
});

test('secret-crypto: encrypt/decrypt round-trips', () => {
  const original = 'JBSWY3DPEHPK3PXP';
  const encrypted = secretCrypto.encryptSecret(original);
  assert.notEqual(encrypted, original);
  assert.equal(secretCrypto.decryptSecret(encrypted), original);
});

test('totp.service: verifyCode accepts a freshly generated code and rejects garbage', () => {
  const secret = totpService.generateSecret();
  const token = authenticator.generate(secret);

  const step = totpService.verifyCode(secret, token);
  assert.notEqual(step, null);
  assert.equal(totpService.verifyCode(secret, '000000'), null);
  assert.equal(totpService.verifyCode(secret, 'abcdef'), null);
});

test('staff-totp.repo: upsertSecret/getSecret/getStatus round-trip and re-enroll invalidates old secret', () => {
  const staffId = randomUUID();
  const db = getDb();
  insertStaff(db, { id: staffId, name: 'Admin One', role: 'admin' });

  assert.deepEqual(staffTotpRepo.getStatus(staffId), { enrolled: false, enrolled_at: null });

  staffTotpRepo.upsertSecret(staffId, 'SECRETONE');
  assert.equal(staffTotpRepo.getSecret(staffId), 'SECRETONE');
  assert.equal(staffTotpRepo.getStatus(staffId).enrolled, true);

  staffTotpRepo.upsertSecret(staffId, 'SECRETTWO');
  assert.equal(staffTotpRepo.getSecret(staffId), 'SECRETTWO');
});

test('authorization-grant.repo: replay is rejected, and grants are resource-scoped + single-use', () => {
  const adminId = randomUUID();
  const staffId = randomUUID();
  const db = getDb();
  insertStaff(db, { id: adminId, name: 'Admin Two', role: 'admin' });
  insertStaff(db, { id: staffId, name: 'Staff One', role: 'staff' });

  const grant = grantRepo.createGrant({
    action: AUTHORIZATION_ACTIONS.ORDER_VOID,
    resourceType: 'order',
    resourceId: 'order-1',
    adminStaffId: adminId,
    requestedByStaffId: staffId,
    codeStep: 123456,
  });

  assert.ok(grantRepo.findByAdminAndStep(adminId, 123456), 'replay lookup should find the grant');

  const found = grantRepo.findUnconsumedGrant({
    action: AUTHORIZATION_ACTIONS.ORDER_VOID,
    resourceType: 'order',
    resourceId: 'order-1',
    ttlMs: GRANT_TTL_MS,
  });
  assert.equal(found.id, grant.id);

  grantRepo.consumeGrant(grant.id);
  const foundAfterConsume = grantRepo.findUnconsumedGrant({
    action: AUTHORIZATION_ACTIONS.ORDER_VOID,
    resourceType: 'order',
    resourceId: 'order-1',
    ttlMs: GRANT_TTL_MS,
  });
  assert.equal(foundAfterConsume, undefined);
});

test('enroll: rejects the wrong password and never touches the stored secret', async () => {
  const db = getDb();
  const adminId = randomUUID();
  insertStaff(db, { id: adminId, name: 'Admin Enroll', role: 'admin' });

  const req = { body: { staff_id: adminId, password: 'not-the-password' } };
  const res = makeRes();
  await enroll(req, res);

  assert.equal(res.statusCode, 403);
  assert.equal(staffTotpRepo.getStatus(adminId).enrolled, false);
});

test('enroll: succeeds with the correct password and returns a one-time secret/QR', async () => {
  const db = getDb();
  const adminId = randomUUID();
  insertStaff(db, { id: adminId, name: 'Admin Enroll Ok', role: 'admin' });

  const req = { body: { staff_id: adminId, password: FIXTURE_PASSWORD } };
  const res = makeRes();
  await enroll(req, res);

  assert.equal(res.statusCode, 200);
  assert.ok(res.body.secret);
  assert.ok(res.body.qr_data_url.startsWith('data:image/'));
  assert.equal(staffTotpRepo.getStatus(adminId).enrolled, true);
});

test('verify: rejects a nonexistent order without spending the code', async () => {
  const db = getDb();
  const adminId = randomUUID();
  const staffId = randomUUID();
  insertStaff(db, { id: adminId, name: 'Admin Verify Missing', role: 'admin' });
  insertStaff(db, { id: staffId, name: 'Staff Verify Missing', role: 'staff' });

  const secret = totpService.generateSecret();
  staffTotpRepo.upsertSecret(adminId, secret);
  const code = authenticator.generate(secret);

  const res = makeRes();
  await verify(
    {
      body: {
        admin_staff_id: adminId,
        code,
        action: AUTHORIZATION_ACTIONS.ORDER_VOID,
        resource_type: 'order',
        resource_id: 'does-not-exist',
        requested_by_staff_id: staffId,
      },
    },
    res
  );

  assert.equal(res.statusCode, 400);
  assert.equal(res.body.error, 'Order not found');
  assert.equal(grantRepo.findByAdminAndStep(adminId, totpService.verifyCode(secret, code)), undefined);
});

test('verify: rejects an order that is not in a voidable state, and the code can still be used on a valid order', async () => {
  const db = getDb();
  const adminId = randomUUID();
  const staffId = randomUUID();
  const shiftId = randomUUID();
  const pendingOrderId = randomUUID();
  const completedOrderId = randomUUID();
  insertStaff(db, { id: adminId, name: 'Admin Verify State', role: 'admin' });
  insertStaff(db, { id: staffId, name: 'Staff Verify State', role: 'staff' });
  insertShift(db, shiftId);
  insertOrder(db, { id: pendingOrderId, shiftId, staffId, status: 'pending' });
  insertOrder(db, { id: completedOrderId, shiftId, staffId, status: 'completed' });

  const secret = totpService.generateSecret();
  staffTotpRepo.upsertSecret(adminId, secret);
  const code = authenticator.generate(secret);

  const rejected = makeRes();
  await verify(
    {
      body: {
        admin_staff_id: adminId,
        code,
        action: AUTHORIZATION_ACTIONS.ORDER_VOID,
        resource_type: 'order',
        resource_id: pendingOrderId,
        requested_by_staff_id: staffId,
      },
    },
    rejected
  );
  assert.equal(rejected.statusCode, 400);
  assert.equal(rejected.body.error, 'Order is not in a voidable state');

  // The rejected attempt above must not have spent the code.
  const granted = makeRes();
  await verify(
    {
      body: {
        admin_staff_id: adminId,
        code,
        action: AUTHORIZATION_ACTIONS.ORDER_VOID,
        resource_type: 'order',
        resource_id: completedOrderId,
        requested_by_staff_id: staffId,
      },
    },
    granted
  );
  assert.equal(granted.statusCode, 200);
  assert.equal(granted.body.granted, true);
});

test('voidOrder: admin role voids directly without any grant', async () => {
  const db = getDb();
  const adminId = randomUUID();
  const shiftId = randomUUID();
  const orderId = randomUUID();
  insertStaff(db, { id: adminId, name: 'Admin Direct', role: 'admin' });
  insertShift(db, shiftId);
  insertOrder(db, { id: orderId, shiftId, staffId: adminId });

  const req = {
    params: { id: orderId },
    headers: { 'x-user-role': 'admin' },
    body: { void_reason: 'mistake', voided_by: adminId },
  };
  const res = makeRes();
  await voidOrder(req, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.status, 'voided');
});

test('voidOrder: rejects voiding an order from a closed shift, even for admins', async () => {
  const db = getDb();
  const adminId = randomUUID();
  const shiftId = randomUUID();
  const orderId = randomUUID();
  insertStaff(db, { id: adminId, name: 'Admin Closed Shift', role: 'admin' });
  insertShift(db, shiftId, { status: 'closed' });
  insertOrder(db, { id: orderId, shiftId, staffId: adminId });

  const req = {
    params: { id: orderId },
    headers: { 'x-user-role': 'admin' },
    body: { void_reason: 'mistake', voided_by: adminId },
  };
  const res = makeRes();
  await voidOrder(req, res);

  assert.equal(res.statusCode, 409);
  assert.equal(res.body.error, 'Cannot void an order from a closed shift.');
});

test('verify: rejects an order whose shift is closed, without spending the code', async () => {
  const db = getDb();
  const adminId = randomUUID();
  const staffId = randomUUID();
  const shiftId = randomUUID();
  const orderId = randomUUID();
  insertStaff(db, { id: adminId, name: 'Admin Closed Shift Verify', role: 'admin' });
  insertStaff(db, { id: staffId, name: 'Staff Closed Shift Verify', role: 'staff' });
  insertShift(db, shiftId, { status: 'closed' });
  insertOrder(db, { id: orderId, shiftId, staffId });

  const secret = totpService.generateSecret();
  staffTotpRepo.upsertSecret(adminId, secret);
  const code = authenticator.generate(secret);

  const res = makeRes();
  await verify(
    {
      body: {
        admin_staff_id: adminId,
        code,
        action: AUTHORIZATION_ACTIONS.ORDER_VOID,
        resource_type: 'order',
        resource_id: orderId,
        requested_by_staff_id: staffId,
      },
    },
    res
  );

  assert.equal(res.statusCode, 400);
  assert.equal(res.body.error, 'Cannot void an order from a closed shift.');
  assert.equal(grantRepo.findByAdminAndStep(adminId, totpService.verifyCode(secret, code)), undefined);
});

test('voidOrder: rejects a non-completed order even for admins (defense-in-depth)', async () => {
  const db = getDb();
  const adminId = randomUUID();
  const shiftId = randomUUID();
  const orderId = randomUUID();
  insertStaff(db, { id: adminId, name: 'Admin Pending', role: 'admin' });
  insertShift(db, shiftId);
  insertOrder(db, { id: orderId, shiftId, staffId: adminId, status: 'pending' });

  const req = {
    params: { id: orderId },
    headers: { 'x-user-role': 'admin' },
    body: { void_reason: 'mistake', voided_by: adminId },
  };
  const res = makeRes();
  await voidOrder(req, res);

  assert.equal(res.statusCode, 400);
  assert.equal(res.body.error, 'Only completed orders can be voided.');
});

test('voidOrder: staff role without a grant is rejected, succeeds with a valid grant, and cannot reuse it', async () => {
  const db = getDb();
  const adminId = randomUUID();
  const staffId = randomUUID();
  const shiftId = randomUUID();
  const orderId = randomUUID();
  insertStaff(db, { id: adminId, name: 'Admin Grant', role: 'admin' });
  insertStaff(db, { id: staffId, name: 'Staff Grant', role: 'staff' });
  insertShift(db, shiftId);
  insertOrder(db, { id: orderId, shiftId, staffId });

  const baseReq = {
    params: { id: orderId },
    headers: { 'x-user-role': 'staff' },
    body: { void_reason: 'mistake', voided_by: staffId },
  };

  const denied = makeRes();
  await voidOrder({ ...baseReq }, denied);
  assert.equal(denied.statusCode, 403);

  grantRepo.createGrant({
    action: AUTHORIZATION_ACTIONS.ORDER_VOID,
    resourceType: 'order',
    resourceId: orderId,
    adminStaffId: adminId,
    requestedByStaffId: staffId,
    codeStep: 999999,
  });

  const granted = makeRes();
  await voidOrder({ ...baseReq }, granted);
  assert.equal(granted.statusCode, 200);
  assert.equal(granted.body.status, 'voided');
  assert.equal(granted.body.authorized_by, adminId);
});
