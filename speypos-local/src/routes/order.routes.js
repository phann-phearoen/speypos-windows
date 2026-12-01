import { Router } from 'express';
import {
  createOrder,
  getOrders,
  getOrderCount,
  getOrder,
  createPayment,
  printOrderReceipt,
  voidOrder,
} from '../controllers/order.controller.js';
import { requireSubscriptionAllowsNewBusiness } from '../middleware/subscription.middleware.js';

const router = Router();

// GET /api/orders - Get all orders
router.get('/orders', getOrders);

// GET /api/orders/count - Get the order count for a shift
router.get('/orders/count', getOrderCount);

// GET /api/orders/:id - Get a single order by ID
router.get('/orders/:id', getOrder);

// POST /api/orders - Create a new order
router.post('/orders', requireSubscriptionAllowsNewBusiness, createOrder);

// POST /api/orders/:id/pay - Create a payment for an order
router.post('/orders/:id/pay', createPayment);

// POST /api/orders/:id/print - Print a receipt for an order
router.post('/orders/:id/print', printOrderReceipt);

// PATCH /api/orders/:id/void - Void an order.
// Admins may void directly; staff must present a one-time admin authorization grant
// (see totp.routes.js) scoped to this exact order id - enforced in the controller.
router.patch('/orders/:id/void', voidOrder);

export default router;
