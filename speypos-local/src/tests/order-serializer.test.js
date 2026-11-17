import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs/promises';

let initializeDatabase;
let closeDatabase;
let getDb;
let getOrders;
let getOrderCount;
let serializeOrder;

const dbPath = `data/test-order-serializer-${Date.now()}.db`;
const orderIds = ['order-serializer-1', 'order-serializer-2'];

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

async function cleanupDbFiles() {
  await fs.rm(dbPath, { force: true });
  await fs.rm(`${dbPath}-wal`, { force: true });
  await fs.rm(`${dbPath}-shm`, { force: true });
}

before(async () => {
  process.env.PORT = process.env.PORT || '8080';
  process.env.PRINTER_NAME = process.env.PRINTER_NAME || 'TEST_PRINTER';
  process.env.TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || 'TEST_TOKEN';
  process.env.DB_PATH = dbPath;

  ({ initializeDatabase, closeDatabase, getDb } = await import('../storage/database.js'));
  ({ getOrders, getOrderCount } = await import('../controllers/order.controller.js'));
  ({ serializeOrder } = await import('../serializers/order.serializer.js'));

  initializeDatabase();

  const db = getDb();
  const insertStaff = db.prepare(
    `INSERT INTO Staff (id, name, password, role, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  );
  insertStaff.run('serializer-staff-1', 'Primary Staff', 'pw', 'staff', 'active', 1);
  insertStaff.run('serializer-staff-2', 'Voiding Staff', 'pw', 'staff', 'active', 2);
  insertStaff.run('serializer-staff-3', 'Authorizing Staff', 'pw', 'admin', 'active', 3);

  db.prepare(
    `INSERT INTO Shift (id, status, started_at, date)
     VALUES ('serializer-shift', 'open', 1, '2026-11-17'),
            ('serializer-shift-large', 'open', 1, '2026-11-17')`
  ).run();
  db.prepare(
    `INSERT INTO MenuItem (id, name, price, created_at)
     VALUES ('serializer-menu-1', 'Test Latte', 500, 1),
            ('serializer-menu-2', 'Test Tea', 600, 2)`
  ).run();
  db.prepare(
    `INSERT INTO ToppingGroup (id, name, created_at)
     VALUES ('serializer-topping-group', 'Toppings', 1)`
  ).run();
  db.prepare(
    `INSERT INTO ToppingOption (id, topping_group_id, label, created_at)
     VALUES ('serializer-topping', 'serializer-topping-group', 'Pearl', 1)`
  ).run();

  db.prepare(
    `INSERT INTO "Order" (
       id, shift_id, staff_id, status, customer_type, total_amount, total_items,
       created_at, voided_by, authorized_by
     ) VALUES
       (?, 'serializer-shift', 'serializer-staff-1', 'voided', 'dine-in', 500, 1,
        1, 'serializer-staff-2', 'serializer-staff-3'),
       (?, 'serializer-shift', 'serializer-staff-1', 'completed', 'takeaway', 600, 1,
        2, NULL, NULL)`
  ).run(...orderIds);
  db.prepare(
    `INSERT INTO OrderItem (id, order_id, menu_item_id, quantity, unit_price)
     VALUES ('serializer-item-1', ?, 'serializer-menu-1', 1, 500),
            ('serializer-item-2', ?, 'serializer-menu-2', 1, 600)`
  ).run(...orderIds);
  db.prepare(
    `INSERT INTO OrderCustomization (id, order_item_id, name, option_type, value, price)
     VALUES ('serializer-customization', 'serializer-item-1', 'Sweetness', 'level', 'Half', 0)`
  ).run();
  db.prepare(
    `INSERT INTO OrderItemTopping (
       id, order_item_id, topping_option_id, name, unit_label,
       unit_price, quantity, total_price
     ) VALUES ('serializer-item-topping', 'serializer-item-1',
       'serializer-topping', 'Pearl', 'qty', 50, 1, 50)`
  ).run();
  db.prepare(
    `INSERT INTO Payment (id, order_id, status, payment_type, amount, created_at)
     VALUES ('serializer-payment', ?, 'succeeded', 'cash', 500, 1)`
  ).run(orderIds[0]);
});

after(async () => {
  closeDatabase();
  await cleanupDbFiles();
});

test('getOrders batches related data and preserves per-order nested results', () => {
  const res = makeRes();
  getOrders({ query: { shift_id: 'serializer-shift' } }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.length, 2);

  const first = res.body.find((order) => order.id === orderIds[0]);
  assert.deepEqual(first.staff, { id: 'serializer-staff-1', name: 'Primary Staff' });
  assert.deepEqual(first.voided_by_staff, { id: 'serializer-staff-2', name: 'Voiding Staff' });
  assert.deepEqual(first.authorized_by_staff, {
    id: 'serializer-staff-3',
    name: 'Authorizing Staff',
  });
  assert.equal(first.items.length, 1);
  assert.equal(first.items[0].menu_item_name, 'Test Latte');
  assert.equal(first.items[0].customizations[0].value, 'Half');
  assert.equal(first.items[0].toppings[0].name, 'Pearl');
  assert.equal(first.payments[0].amount, 500);

  const second = res.body.find((order) => order.id === orderIds[1]);
  assert.deepEqual(second.items[0].customizations, []);
  assert.deepEqual(second.items[0].toppings, []);
  assert.deepEqual(second.payments, []);
  assert.equal(second.voided_by_staff, null);
  assert.equal(second.authorized_by_staff, null);

  const rawFirst = getDb().prepare('SELECT * FROM "Order" WHERE id = ?').get(orderIds[0]);
  assert.deepEqual(serializeOrder(rawFirst), first);
});

test('getOrders chunks order IDs beyond SQLite parameter limits', () => {
  const db = getDb();
  const insertOrder = db.prepare(
    `INSERT INTO "Order" (
       id, shift_id, staff_id, status, total_amount, total_items, created_at
     ) VALUES (?, 'serializer-shift-large', 'serializer-staff-1', 'completed', 0, 0, ?)`
  );
  const insertOrders = db.transaction(() => {
    for (let index = 0; index < 501; index += 1) {
      insertOrder.run(`serializer-large-${index}`, index);
    }
  });
  insertOrders();

  const res = makeRes();
  getOrders({ query: { shift_id: 'serializer-shift-large' } }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.length, 501);
  assert.ok(res.body.every((order) => order.items.length === 0 && order.payments.length === 0));
});

test('getOrderCount returns only the shift order count and requires a shift ID', () => {
  const res = makeRes();
  getOrderCount({ query: { shift_id: 'serializer-shift' } }, res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { count: 2 });

  const invalidRes = makeRes();
  getOrderCount({ query: {} }, invalidRes);

  assert.equal(invalidRes.statusCode, 400);
  assert.deepEqual(invalidRes.body, { error: 'shift_id query parameter is required' });
});
