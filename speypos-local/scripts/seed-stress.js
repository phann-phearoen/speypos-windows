import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import Database from 'better-sqlite3';
import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';
import { paths } from '../src/config/paths.js';
import { runMigrations } from '../src/storage/migrations.js';
import { validateSetting } from '../src/validators/settings.validator.js';
import { hashPassword } from '../src/utils/hash.js';

const DAYS = 120;
const ORDERS_PER_DAY = 500;
const ORDERS_PER_SHIFT = 250;
const TIMEZONE = 'Asia/Phnom_Penh';
const DAY_MS = 86400000;
const DEFAULT_SEED = 20261117;

function randomSource(seed) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value ^= value + Math.imul(value ^ (value >>> 7), 61 | value);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function insertStatement(db, table, columns) {
  return db.prepare(
    `INSERT INTO "${table}" (${columns.map((column) => `"${column}"`).join(', ')})
     VALUES (${columns.map(() => '?').join(', ')})`
  );
}

function localTime(date, time) {
  return fromZonedTime(`${date}T${time}`, TIMEZONE).getTime();
}

function dateBefore(date, days) {
  return new Date(Date.parse(`${date}T00:00:00Z`) - days * DAY_MS).toISOString().slice(0, 10);
}

function createCatalog(db, id, createdAt) {
  const categoryInsert = insertStatement(db, 'MenuCategory', [
    'id',
    'name',
    'sort_order',
    'created_at',
  ]);
  const itemInsert = insertStatement(db, 'MenuItem', [
    'id',
    'name',
    'price',
    'sort_order',
    'created_at',
  ]);
  const cupInsert = insertStatement(db, 'CupSize', ['id', 'size', 'unit', 'created_at']);
  const groupInsert = insertStatement(db, 'CustomizationOptionGroup', [
    'id',
    'name',
    'selection_type',
    'required',
    'sort_order',
    'created_at',
    'default_option_id',
  ]);
  const optionInsert = insertStatement(db, 'CustomizationOption', [
    'id',
    'customization_group_id',
    'label',
    'price_delta',
    'sort_order',
    'created_at',
    'cup_size_id',
  ]);
  const cups = ['12', '16', '22'].map((size) => {
    const cup = { id: id(), size };
    cupInsert.run(cup.id, size, 'oz', createdAt);
    return cup;
  });
  const groupDefinitions = [
    { name: 'Size', labels: ['Small', 'Medium', 'Large'], prices: [0, 50, 100] },
    { name: 'Sweetness', labels: ['0%', '25%', '50%', '75%', '100%'], prices: [0, 0, 0, 0, 0] },
    { name: 'Ice', labels: ['None', 'Less', 'Regular'], prices: [0, 0, 0] },
    { name: 'Milk', labels: ['Whole', 'Oat', 'Soy'], prices: [0, 75, 50] },
  ];
  const groups = groupDefinitions.map((definition, groupIndex) => {
    const group = {
      id: id(),
      options: definition.labels.map((label, index) => ({
        id: id(),
        label,
        price: definition.prices[index],
        cup: groupIndex === 0 ? cups[index] : null,
      })),
    };
    groupInsert.run(
      group.id,
      definition.name,
      'single',
      1,
      groupIndex,
      createdAt,
      group.options[0].id
    );
    group.options.forEach((option, index) => {
      optionInsert.run(
        option.id,
        group.id,
        option.label,
        option.price,
        index,
        createdAt,
        option.cup?.id || null
      );
    });
    return group;
  });

  const toppingGroupInsert = insertStatement(db, 'ToppingGroup', [
    'id',
    'name',
    'sort_order',
    'created_at',
  ]);
  const toppingInsert = insertStatement(db, 'ToppingOption', [
    'id',
    'topping_group_id',
    'label',
    'unit_label',
    'unit_price',
    'min_quantity',
    'max_quantity',
    'sort_order',
    'created_at',
  ]);
  const toppingGroups = [
    ['Jellies', ['Coffee Jelly', 'Coconut Jelly', 'Fruit Jelly']],
    ['Extras', ['Pearls', 'Cream', 'Espresso Shot']],
  ].map(([name, labels], groupIndex) => {
    const group = { id: id(), options: [] };
    toppingGroupInsert.run(group.id, name, groupIndex, createdAt);
    labels.forEach((label, index) => {
      const option = { id: id(), label, price: 50 + index * 25 };
      toppingInsert.run(
        option.id,
        group.id,
        label,
        'portion',
        option.price,
        0,
        3,
        index,
        createdAt
      );
      group.options.push(option);
    });
    return group;
  });

  const categoryCup = insertStatement(db, 'MenuCategoryCupSizeMap', [
    'id',
    'menu_category_id',
    'cup_size_id',
  ]);
  const itemCup = insertStatement(db, 'MenuItemCupSizeMap', ['id', 'menu_item_id', 'cup_size_id']);
  const itemCategory = insertStatement(db, 'MenuItemCategoryMap', [
    'id',
    'menu_item_id',
    'menu_category_id',
  ]);
  const categoryGroup = insertStatement(db, 'MenuCategoryCustomizationGroup', [
    'id',
    'menu_category_id',
    'customization_group_id',
  ]);
  const itemGroup = insertStatement(db, 'MenuItemCustomizationGroup', [
    'id',
    'menu_item_id',
    'customization_group_id',
  ]);
  const categoryTopping = insertStatement(db, 'MenuCategoryToppingGroup', [
    'id',
    'menu_category_id',
    'topping_group_id',
  ]);
  const itemTopping = insertStatement(db, 'MenuItemToppingGroup', [
    'id',
    'menu_item_id',
    'topping_group_id',
  ]);
  const menu = [];
  [
    'Espresso',
    'Iced Coffee',
    'Milk Tea',
    'Fruit Tea',
    'Smoothies',
    'Chocolate',
    'Soda',
    'Seasonal',
  ].forEach((name, categoryIndex) => {
    const categoryId = id();
    categoryInsert.run(categoryId, name, categoryIndex, createdAt);
    categoryCup.run(id(), categoryId, cups[1].id);
    for (const group of groups.slice(0, 2)) categoryGroup.run(id(), categoryId, group.id);
    categoryTopping.run(id(), categoryId, toppingGroups[0].id);
    for (let index = 0; index < 10; index++) {
      const item = { id: id(), price: 200 + categoryIndex * 25 + index * 10 };
      itemInsert.run(item.id, `Benchmark ${name} ${index + 1}`, item.price, index, createdAt);
      itemCategory.run(id(), item.id, categoryId);
      itemCup.run(id(), item.id, cups[1].id);
      for (const group of groups.slice(2)) itemGroup.run(id(), item.id, group.id);
      itemTopping.run(id(), item.id, toppingGroups[1].id);
      menu.push(item);
    }
  });
  return { menu, groups, toppings: toppingGroups.flatMap((group) => group.options) };
}

export function verifyStressFixture(db, { asOf }) {
  assert.ok(Number.isSafeInteger(asOf), 'A valid as-of timestamp is required.');
  const count = (sql, ...params) => db.prepare(sql).get(...params).count;
  const tables = [
    'BusinessDay',
    'DayClose',
    'Shift',
    'StaffShift',
    'Staff',
    'MenuCategory',
    'MenuItem',
    'CupSize',
    'CustomizationOptionGroup',
    'CustomizationOption',
    'ToppingGroup',
    'ToppingOption',
    'Order',
    'OrderItem',
    'OrderCustomization',
    'OrderItemTopping',
    'Payment',
    'OutboxEvent',
  ];
  const counts = Object.fromEntries(
    tables.map((table) => [table, count(`SELECT COUNT(*) AS count FROM "${table}"`)])
  );
  for (const [table, expected] of Object.entries({
    BusinessDay: DAYS,
    DayClose: DAYS - 1,
    Shift: DAYS * 2,
    StaffShift: DAYS * 2,
    Staff: 6,
    MenuCategory: 8,
    MenuItem: 80,
    CupSize: 3,
    CustomizationOptionGroup: 4,
    CustomizationOption: 14,
    ToppingGroup: 2,
    ToppingOption: 6,
    Order: DAYS * ORDERS_PER_DAY,
    Payment: DAYS * ORDERS_PER_DAY,
    OutboxEvent: 30 * ORDERS_PER_DAY * 3,
  }))
    assert.equal(counts[table], expected, `Unexpected ${table} row count.`);
  assert.equal(db.pragma('foreign_key_check').length, 0, 'Foreign-key violations found.');
  assert.deepEqual(
    db.pragma('integrity_check'),
    [{ integrity_check: 'ok' }],
    'SQLite integrity check failed.'
  );
  assert.equal(
    count(`SELECT COUNT(*) AS count FROM (
    SELECT bd.id FROM BusinessDay bd LEFT JOIN Shift s ON s.business_day_id = bd.id
    LEFT JOIN "Order" o ON o.shift_id = s.id GROUP BY bd.id
    HAVING COUNT(DISTINCT s.id) <> 2 OR COUNT(o.id) <> 500
  )`),
    0,
    'Each business day must contain two shifts and exactly 500 orders.'
  );
  assert.equal(
    count(`SELECT COUNT(*) AS count FROM (
    SELECT s.id FROM Shift s LEFT JOIN "Order" o ON o.shift_id = s.id GROUP BY s.id
    HAVING COUNT(o.id) <> 250 OR MIN(o.order_number) <> 1 OR MAX(o.order_number) <> 250
  )`),
    0,
    'Each shift must contain 250 sequentially numbered orders.'
  );
  assert.equal(
    count(
      `SELECT COUNT(*) AS count FROM "Order" o JOIN Shift s ON s.id = o.shift_id
    JOIN BusinessDay bd ON bd.id = s.business_day_id
    LEFT JOIN StaffShift ss ON ss.shift_id = s.id AND ss.staff_id = o.staff_id
    WHERE o.created_at < s.started_at OR o.created_at >= COALESCE(s.ended_at, ? + 1)
      OR o.created_at > ? OR s.date <> bd.business_date OR ss.id IS NULL`,
      asOf,
      asOf
    ),
    0,
    'Order dates, shift boundaries or staff assignments are invalid.'
  );
  assert.equal(
    count(`WITH totals AS (
    SELECT order_id, SUM(quantity * unit_price) AS amount, SUM(quantity) AS quantity
    FROM OrderItem GROUP BY order_id
  ) SELECT COUNT(*) AS count FROM "Order" o LEFT JOIN totals t ON t.order_id = o.id
    WHERE t.order_id IS NULL OR t.amount <> o.total_amount OR t.quantity <> o.total_items`),
    0,
    'Order totals do not match their items.'
  );
  assert.equal(
    count(`WITH customization_totals AS (
    SELECT order_item_id, SUM(price) AS amount FROM OrderCustomization GROUP BY order_item_id
  ), topping_totals AS (
    SELECT order_item_id, SUM(total_price) AS amount FROM OrderItemTopping GROUP BY order_item_id
  ) SELECT COUNT(*) AS count FROM OrderItem oi JOIN MenuItem mi ON mi.id = oi.menu_item_id
    LEFT JOIN customization_totals c ON c.order_item_id = oi.id
    LEFT JOIN topping_totals t ON t.order_item_id = oi.id
    WHERE oi.unit_price <> mi.price + COALESCE(c.amount, 0) + COALESCE(t.amount, 0)`),
    0,
    'Item prices do not match their menu prices and modifiers.'
  );
  assert.equal(
    count(`SELECT COUNT(*) AS count FROM (
    SELECT o.id FROM "Order" o LEFT JOIN Payment p ON p.order_id = o.id
    GROUP BY o.id HAVING COUNT(p.id) <> 1
  )`),
    0,
    'Each order must have exactly one payment.'
  );
  assert.equal(
    count(`SELECT COUNT(*) AS count FROM "Order" o JOIN Payment p ON p.order_id = o.id
    WHERE p.amount <> o.total_amount OR p.status <> 'completed'
      OR (p.payment_type = 'cash' AND p.received_cash - p.change <> p.amount)`),
    0,
    'Payment totals are inconsistent.'
  );
  assert.equal(
    count(`SELECT COUNT(*) AS count FROM "Order"
    WHERE status NOT IN ('completed', 'voided') OR printed_at IS NULL
      OR telegram_reported_at IS NULL OR cloud_sync_at IS NULL`),
    0,
    'Historical orders must be finalized and delivered.'
  );
  assert.equal(
    count("SELECT COUNT(*) AS count FROM OutboxEvent WHERE status <> 'succeeded'"),
    0,
    'Historical outbox events must not be replayed.'
  );
  assert.equal(
    count("SELECT COUNT(*) AS count FROM Shift WHERE status = 'open'"),
    1,
    'Expected one open shift.'
  );
  assert.equal(
    count("SELECT COUNT(*) AS count FROM BusinessDay WHERE status = 'OPEN'"),
    1,
    'Expected one open day.'
  );
  const lastDate = formatInTimeZone(asOf, TIMEZONE, 'yyyy-MM-dd');
  const days = db.prepare('SELECT * FROM BusinessDay ORDER BY business_date').all();
  days.forEach((day, index) => {
    assert.equal(
      day.business_date,
      dateBefore(lastDate, DAYS - 1 - index),
      'Business dates must be consecutive.'
    );
    assert.equal(
      day.status,
      index === DAYS - 1 ? 'OPEN' : 'CLOSED',
      'Unexpected business-day state.'
    );
    assert.ok(
      day.opened_at >= localTime(day.business_date, '00:00:00'),
      'Day starts before its store-local date.'
    );
    if (day.closed_at !== null)
      assert.ok(day.closed_at < localTime(dateBefore(day.business_date, -1), '00:00:00'));
  });
  assert.equal(
    count(`SELECT COUNT(*) AS count FROM BusinessDay bd
    LEFT JOIN DayClose dc ON dc.date = bd.business_date
    WHERE (bd.status = 'CLOSED' AND (dc.date IS NULL OR dc.closed_at <> bd.closed_at))
      OR (bd.status = 'OPEN' AND (dc.date IS NOT NULL OR bd.closed_at IS NOT NULL))`),
    0,
    'BusinessDay and legacy DayClose states disagree.'
  );
  const currentShift = db.prepare("SELECT * FROM Shift WHERE status = 'open'").get();
  assert.equal(currentShift.date, lastDate);
  assert.equal(currentShift.ended_at, null);
  assert.equal(currentShift.business_day_id, days.at(-1).id);
  assert.equal(count('SELECT COUNT(*) AS count FROM DayClose WHERE date = ?', lastDate), 0);
  assert.equal(
    db.prepare("SELECT value FROM Settings WHERE key = 'maintenance.retention_days'").get()?.value,
    '120'
  );
  return {
    counts,
    firstBusinessDate: days[0].business_date,
    lastBusinessDate: lastDate,
    currentShiftId: currentShift.id,
  };
}

export function createStressFixture(
  db,
  { asOf = Date.now(), seed = DEFAULT_SEED, password = randomBytes(18).toString('base64url') } = {}
) {
  assert.ok(
    Number.isSafeInteger(asOf) && Number.isFinite(new Date(asOf).getTime()),
    'Invalid as-of timestamp.'
  );
  assert.ok(
    Number.isInteger(seed) && seed >= 0 && seed <= 0xffffffff,
    'Seed must be an unsigned 32-bit integer.'
  );
  assert.ok(
    typeof password === 'string' && password.length > 0,
    'A nonempty synthetic password is required.'
  );
  const lastDate = formatInTimeZone(asOf, TIMEZONE, 'yyyy-MM-dd');
  assert.ok(
    asOf - localTime(lastDate, '00:00:00') >= 1000,
    'As-of must be at least one second into the store-local day.'
  );
  db.pragma('foreign_keys = ON');
  runMigrations(db);
  assert.equal(
    db.prepare('SELECT COUNT(*) AS count FROM Staff').get().count,
    0,
    'Use an empty database for the fixture.'
  );
  const random = randomSource(seed);
  const id = () => {
    const hex = Array.from({ length: 4 }, () =>
      Math.floor(random() * 4294967296)
        .toString(16)
        .padStart(8, '0')
    ).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20)}`;
  };
  const pick = (items) => items[Math.floor(random() * items.length)];
  const createdAt = localTime(dateBefore(lastDate, DAYS - 1), '00:00:00');
  const passwordHash = hashPassword(password);

  return db
    .transaction(() => {
      insertStatement(db, 'stores', [
        'id',
        'name',
        'language',
        'currency',
        'timezone',
        'created_at',
      ]).run('default', 'Synthetic Benchmark Store', 'en', 'USD', TIMEZONE, createdAt);
      const staffInsert = insertStatement(db, 'Staff', [
        'id',
        'name',
        'password',
        'role',
        'status',
        'created_at',
      ]);
      const staff = Array.from({ length: 6 }, (_, index) => {
        const member = {
          id: id(),
          name: index === 0 ? 'Benchmark Admin' : `Benchmark Cashier ${index}`,
        };
        staffInsert.run(
          member.id,
          member.name,
          passwordHash,
          index === 0 ? 'admin' : 'staff',
          'active',
          createdAt
        );
        return member;
      });
      const settingsInsert = insertStatement(db, 'Settings', [
        'id',
        'key',
        'value',
        'value_type',
        'category',
        'created_at',
      ]);
      for (const [key, value, type] of [
        ['system.initialized', true, 'boolean'],
        ['maintenance.retention_days', 120, 'number'],
        ['maintenance.last_run_at', asOf, 'number'],
        [
          'printer.config',
          { version: 1, enabled: false, transport: 'windows_printer', endpoint: '' },
          'json',
        ],
        [
          'telegram.intents',
          {
            version: 1,
            intents: [
              { intent: 'ORDER_TRACKER', enabled: false, chat_id: '' },
              { intent: 'SHIFT_TRACKER', enabled: false, chat_id: '' },
            ],
          },
          'json',
        ],
        [
          'cloud.sync',
          { version: 1, enabled: false, api_key: '', base_url: 'https://speypos-cloud-api.ryong.net' },
          'json',
        ],
      ]) {
        validateSetting(key, value, type);
        settingsInsert.run(
          id(),
          key,
          typeof value === 'object' ? JSON.stringify(value) : String(value),
          type,
          'System',
          createdAt
        );
      }
      const { menu, groups, toppings } = createCatalog(db, id, createdAt);
      const dayInsert = insertStatement(db, 'BusinessDay', [
        'id',
        'store_id',
        'business_date',
        'status',
        'opened_at',
        'closed_at',
        'opened_by_staff_id',
        'closed_by_staff_id',
        'created_at',
      ]);
      const dayCloseInsert = insertStatement(db, 'DayClose', ['date', 'closed_at']);
      const shiftInsert = insertStatement(db, 'Shift', [
        'id',
        'status',
        'started_at',
        'ended_at',
        'date',
        'telegram_reported_at',
        'business_day_id',
      ]);
      const staffShiftInsert = insertStatement(db, 'StaffShift', ['id', 'shift_id', 'staff_id']);
      const orderInsert = insertStatement(db, 'Order', [
        'id',
        'shift_id',
        'staff_id',
        'status',
        'customer_type',
        'total_amount',
        'total_items',
        'order_number',
        'created_at',
        'printed_at',
        'telegram_reported_at',
        'cloud_sync_at',
        'void_reason',
        'void_note',
        'voided_at',
        'voided_by',
        'authorized_by',
      ]);
      const itemInsert = insertStatement(db, 'OrderItem', [
        'id',
        'order_id',
        'menu_item_id',
        'quantity',
        'unit_price',
      ]);
      const customizationInsert = insertStatement(db, 'OrderCustomization', [
        'id',
        'order_item_id',
        'name',
        'option_type',
        'value',
        'price',
      ]);
      const toppingInsert = insertStatement(db, 'OrderItemTopping', [
        'id',
        'order_item_id',
        'topping_option_id',
        'name',
        'unit_label',
        'unit_price',
        'quantity',
        'total_price',
      ]);
      const paymentInsert = insertStatement(db, 'Payment', [
        'id',
        'order_id',
        'status',
        'payment_type',
        'amount',
        'received_cash',
        'change',
        'created_at',
      ]);
      const eventInsert = insertStatement(db, 'OutboxEvent', [
        'id',
        'aggregate_type',
        'aggregate_id',
        'event_type',
        'dedupe_key',
        'payload_json',
        'status',
        'attempts',
        'created_at',
        'updated_at',
        'succeeded_at',
      ]);
      let sampleOrderId;
      let currentStaffId;
      let previousShiftId;
      for (let dayIndex = 0; dayIndex < DAYS; dayIndex++) {
        const date = dateBefore(lastDate, DAYS - 1 - dayIndex);
        const isToday = dayIndex === DAYS - 1;
        const end = isToday ? asOf : localTime(date, '21:00:00');
        const opening = localTime(date, '07:00:00');
        const start = isToday && end - opening < 1000 ? localTime(date, '00:00:00') : opening;
        const midpoint = Math.floor((start + end) / 2);
        const dayId = id();
        dayInsert.run(
          dayId,
          'default',
          date,
          isToday ? 'OPEN' : 'CLOSED',
          start,
          isToday ? null : end,
          staff[1].id,
          isToday ? null : staff[0].id,
          start
        );
        if (!isToday) dayCloseInsert.run(date, end);
        for (let shiftIndex = 0; shiftIndex < 2; shiftIndex++) {
          const shiftId = id();
          const cashier = staff[1 + ((dayIndex * 2 + shiftIndex) % 5)];
          const shiftStart = shiftIndex === 0 ? start : midpoint;
          const shiftEnd = shiftIndex === 0 ? midpoint : end;
          const isOpen = isToday && shiftIndex === 1;
          shiftInsert.run(
            shiftId,
            isOpen ? 'open' : 'closed',
            shiftStart,
            isOpen ? null : shiftEnd,
            date,
            isOpen ? null : Math.floor(shiftEnd / 1000),
            dayId
          );
          staffShiftInsert.run(id(), shiftId, cashier.id);
          if (isToday && shiftIndex === 0) previousShiftId = shiftId;
          if (isOpen) currentStaffId = cashier.id;
          for (let orderIndex = 0; orderIndex < ORDERS_PER_SHIFT; orderIndex++) {
            const orderId = id();
            const orderAt =
              shiftStart +
              Math.floor(((orderIndex + 1) * (shiftEnd - shiftStart)) / (ORDERS_PER_SHIFT + 1));
            const sequence = dayIndex * ORDERS_PER_DAY + shiftIndex * ORDERS_PER_SHIFT + orderIndex;
            const voided = sequence % 50 === 0;
            const lines = Array.from({ length: 1 + Math.floor(random() * 3) }, () => {
              const item = pick(menu);
              const options = groups.map((group) => pick(group.options));
              const selectedToppings =
                random() < 0.35 ? [{ ...pick(toppings), quantity: random() < 0.2 ? 2 : 1 }] : [];
              return {
                item,
                options,
                toppings: selectedToppings,
                quantity: random() < 0.85 ? 1 : 2,
                price:
                  item.price +
                  options.reduce((sum, option) => sum + option.price, 0) +
                  selectedToppings.reduce(
                    (sum, topping) => sum + topping.price * topping.quantity,
                    0
                  ),
              };
            });
            const amount = lines.reduce((sum, line) => sum + line.quantity * line.price, 0);
            const quantity = lines.reduce((sum, line) => sum + line.quantity, 0);
            orderInsert.run(
              orderId,
              shiftId,
              cashier.id,
              voided ? 'voided' : 'completed',
              random() < 0.7 ? 'take-away' : 'dine-in',
              amount,
              quantity,
              orderIndex + 1,
              orderAt,
              Math.floor(orderAt / 1000),
              Math.floor(orderAt / 1000),
              orderAt,
              voided ? ['mistake', 'staff_consumption', 'other'][(sequence / 50) % 3] : null,
              voided ? 'Synthetic benchmark void' : null,
              voided ? orderAt : null,
              voided ? cashier.id : null,
              voided ? staff[0].id : null
            );
            for (const line of lines) {
              const itemId = id();
              itemInsert.run(itemId, orderId, line.item.id, line.quantity, line.price);
              const cup = line.options[0].cup;
              customizationInsert.run(id(), itemId, `${cup.size} (oz)`, 'cup_size', cup.id, 0);
              for (const option of line.options) {
                customizationInsert.run(
                  id(),
                  itemId,
                  option.label,
                  'customization_option',
                  option.id,
                  option.price
                );
              }
              for (const topping of line.toppings) {
                toppingInsert.run(
                  id(),
                  itemId,
                  topping.id,
                  topping.label,
                  'portion',
                  topping.price,
                  topping.quantity,
                  topping.price * topping.quantity
                );
              }
            }
            const cash = random() < 0.6;
            const received = cash ? Math.ceil(amount / 500) * 500 : null;
            paymentInsert.run(
              id(),
              orderId,
              'completed',
              cash ? 'cash' : 'qr',
              amount,
              received,
              cash ? received - amount : null,
              orderAt
            );
            if (dayIndex >= DAYS - 30) {
              for (const eventType of ['receipt.print', 'telegram.order', 'cloud.mini_batch']) {
                const cloud = eventType === 'cloud.mini_batch';
                eventInsert.run(
                  id(),
                  cloud ? 'shift' : 'order',
                  cloud ? shiftId : orderId,
                  eventType,
                  cloud ? `${shiftId}:${eventType}:${orderId}` : `${orderId}:${eventType}`,
                  JSON.stringify(
                    cloud ? { shift_id: shiftId, order_id: orderId } : { order_id: orderId }
                  ),
                  'succeeded',
                  1,
                  orderAt,
                  orderAt,
                  orderAt
                );
              }
            }
            if (isOpen && orderIndex === 0) sampleOrderId = orderId;
          }
        }
      }
      return {
        ...verifyStressFixture(db, { asOf }),
        asOf: new Date(asOf).toISOString(),
        seed,
        timezone: TIMEZONE,
        retentionDays: DAYS,
        ordersPerDay: ORDERS_PER_DAY,
        ordersPerShift: ORDERS_PER_SHIFT,
        currentStaffId,
        previousShiftId,
        sampleOrderId,
        menuItemId: menu[0].id,
        adminUsername: staff[0].name,
      };
    })
    .immediate();
}

async function assertBackendStopped() {
  try {
    await fetch(`http://127.0.0.1:${process.env.PORT}/api/health`, {
      signal: AbortSignal.timeout(1500),
    });
  } catch (error) {
    if (error.cause?.code === 'ECONNREFUSED') return;
    throw new Error('Cannot establish that the backend is stopped. Stop it and retry.', {
      cause: error,
    });
  }
  throw new Error('Stop the backend before replacing its database.');
}

async function main() {
  const { values } = parseArgs({
    options: {
      db: { type: 'string' },
      replace: { type: 'boolean', default: false },
      seed: { type: 'string' },
      'as-of': { type: 'string' },
      verify: { type: 'boolean', default: false },
      help: { type: 'boolean', default: false },
    },
  });
  if (values.help) {
    console.log(
      'Usage: npm run db:stress -- [--replace] [--db=path] [--seed=uint32] [--as-of=ISO8601]'
    );
    console.log('Verify an unchanged fixture: npm run db:stress:verify -- [--db=path]');
    return;
  }
  const dbPath = values.db ? path.resolve(values.db) : paths.db.path;
  const metadataPath = `${dbPath}.stress.json`;
  if (values.verify) {
    const metadata = JSON.parse(fs.readFileSync(metadataPath, 'utf8'));
    const db = new Database(dbPath, { readonly: true, fileMustExist: true });
    try {
      console.log(
        JSON.stringify(verifyStressFixture(db, { asOf: Date.parse(metadata.asOf) }), null, 2)
      );
    } finally {
      db.close();
    }
    return;
  }
  if (values.seed !== undefined && !/^\d+$/.test(values.seed))
    throw new Error('Seed must be an unsigned 32-bit integer.');
  if (fs.existsSync(dbPath) && !values.replace)
    throw new Error(`Database already exists: ${dbPath}. Use --replace to replace it.`);
  if (dbPath === paths.db.path) await assertBackendStopped();
  const stagingPath = `${dbPath}.stress-${process.pid}.tmp`;
  const password = randomBytes(18).toString('base64url');
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  fs.closeSync(fs.openSync(stagingPath, 'wx'));
  let db;
  try {
    db = new Database(stagingPath);
    db.pragma('journal_mode = WAL');
    const summary = createStressFixture(db, {
      asOf: values['as-of'] === undefined ? Date.now() : Date.parse(values['as-of']),
      seed: values.seed === undefined ? DEFAULT_SEED : Number(values.seed),
      password,
    });
    db.pragma('wal_checkpoint(TRUNCATE)');
    db.close();
    if (dbPath === paths.db.path) await assertBackendStopped();
    if (fs.existsSync(dbPath) && !values.replace)
      throw new Error(`Database appeared during generation: ${dbPath}. Refusing to replace it.`);
    for (const suffix of ['-wal', '-shm']) fs.rmSync(`${dbPath}${suffix}`, { force: true });
    fs.renameSync(stagingPath, dbPath);
    fs.writeFileSync(metadataPath, `${JSON.stringify({ dbPath, ...summary }, null, 2)}\n`);
    console.log(JSON.stringify({ dbPath, ...summary }, null, 2));
    console.log(`Synthetic login: ${summary.adminUsername}\nGenerated password: ${password}`);
  } finally {
    if (db?.open) db.close();
    for (const suffix of ['', '-wal', '-shm'])
      fs.rmSync(`${stagingPath}${suffix}`, { force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`Stress fixture failed: ${error.message}`);
    process.exitCode = 1;
  });
}
