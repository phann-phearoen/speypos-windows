CREATE INDEX IF NOT EXISTS idx_order_item_order ON OrderItem(order_id);
CREATE INDEX IF NOT EXISTS idx_order_customization_item ON OrderCustomization(order_item_id);
CREATE INDEX IF NOT EXISTS idx_order_item_topping_item ON OrderItemTopping(order_item_id);
CREATE INDEX IF NOT EXISTS idx_payment_order ON Payment(order_id);
