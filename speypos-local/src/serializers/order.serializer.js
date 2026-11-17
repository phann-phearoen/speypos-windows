import { getDb } from '../storage/database.js';

const ORDER_ID_BATCH_SIZE = 500;

function selectByIds(db, ids, buildQuery) {
  const rows = [];

  for (let offset = 0; offset < ids.length; offset += ORDER_ID_BATCH_SIZE) {
    const batch = ids.slice(offset, offset + ORDER_ID_BATCH_SIZE);
    const placeholders = batch.map(() => '?').join(', ');
    const batchRows = db.prepare(buildQuery(placeholders)).all(...batch);
    for (const row of batchRows) {
      rows.push(row);
    }
  }

  return rows;
}

/**
 * Serializes orders with their related entities into the expected nested shape.
 * @param {object[]} orders - Raw order rows.
 * @returns {object[]} Serialized orders.
 */
export function serializeOrders(orders) {
  const presentOrders = orders.filter(Boolean);
  if (presentOrders.length === 0) {
    return orders.map(() => undefined);
  }

  const db = getDb();
  const orderIds = [...new Set(presentOrders.map((order) => order.id))];
  const staffIds = [
    ...new Set(
      presentOrders.flatMap((order) =>
        [order.staff_id, order.voided_by, order.authorized_by].filter(Boolean)
      )
    ),
  ];

  const staff = selectByIds(
    db,
    staffIds,
    (placeholders) => `SELECT id, name FROM Staff WHERE id IN (${placeholders})`
  );
  const items = selectByIds(
    db,
    orderIds,
    (placeholders) => `
      SELECT oi.*, mi.name as menu_item_name
      FROM OrderItem oi
      JOIN MenuItem mi ON oi.menu_item_id = mi.id
      WHERE oi.order_id IN (${placeholders})
    `
  );
  const customizations = selectByIds(
    db,
    orderIds,
    (placeholders) => `
      SELECT oc.*
      FROM OrderCustomization oc
      JOIN OrderItem oi ON oc.order_item_id = oi.id
      WHERE oi.order_id IN (${placeholders})
    `
  );
  const toppings = selectByIds(
    db,
    orderIds,
    (placeholders) => `
      SELECT oit.*
      FROM OrderItemTopping oit
      JOIN OrderItem oi ON oit.order_item_id = oi.id
      WHERE oi.order_id IN (${placeholders})
    `
  );
  const payments = selectByIds(
    db,
    orderIds,
    (placeholders) => `SELECT * FROM Payment WHERE order_id IN (${placeholders})`
  );

  const staffById = new Map(staff.map((person) => [person.id, person]));
  const itemsByOrder = new Map();
  for (const item of items) {
    const list = itemsByOrder.get(item.order_id) || [];
    list.push(item);
    itemsByOrder.set(item.order_id, list);
  }

  const customizationsByItem = new Map();
  for (const customization of customizations) {
    const list = customizationsByItem.get(customization.order_item_id) || [];
    list.push(customization);
    customizationsByItem.set(customization.order_item_id, list);
  }

  const toppingsByItem = new Map();
  for (const topping of toppings) {
    const list = toppingsByItem.get(topping.order_item_id) || [];
    list.push(topping);
    toppingsByItem.set(topping.order_item_id, list);
  }

  const paymentsByOrder = new Map();
  for (const payment of payments) {
    const list = paymentsByOrder.get(payment.order_id) || [];
    list.push(payment);
    paymentsByOrder.set(payment.order_id, list);
  }

  const getStaff = (id) => {
    if (!id) {
      return null;
    }

    return staffById.get(id) || { id, name: null };
  };

  return orders.map((order) => {
    if (!order) {
      return undefined;
    }

    const serializedItems = (itemsByOrder.get(order.id) || []).map((item) => ({
      ...item,
      customizations: customizationsByItem.get(item.id) || [],
      toppings: toppingsByItem.get(item.id) || [],
    }));

    return {
      ...order,
      staff: getStaff(order.staff_id),
      voided_by_staff: getStaff(order.voided_by),
      authorized_by_staff: getStaff(order.authorized_by),
      items: serializedItems,
      payments: paymentsByOrder.get(order.id) || [],
    };
  });
}

/**
 * Serializes one order with the same nested shape as serializeOrders.
 * @param {object} order - Raw order row.
 * @returns {object | undefined} Serialized order or undefined if order is falsy.
 */
export function serializeOrder(order) {
  if (!order) {
    return undefined;
  }

  return serializeOrders([order])[0];
}
