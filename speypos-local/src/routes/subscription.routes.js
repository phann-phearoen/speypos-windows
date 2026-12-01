import { Router } from 'express';
import { getStatus, queueCheck } from '../controllers/subscription.controller.js';
import { createRateLimiter } from '../middleware/rate-limit.middleware.js';

const router = Router();

const checkRateLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 3,
  keyFn: (req) => req.ip || req.socket?.remoteAddress,
});

router.get('/subscription/status', getStatus);
router.post('/subscription/check', checkRateLimiter, queueCheck);

export default router;
