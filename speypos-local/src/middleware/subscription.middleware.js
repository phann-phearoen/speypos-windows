import {
  getSubscriptionStatus,
  getRestrictedSubscriptionMessage,
} from '../services/subscription.service.js';
import { AccessState } from '../services/subscription.policy.js';
import { logger } from '../utils/logger.js';

export async function requireSubscriptionAllowsNewBusiness(req, res, next) {
  let status;
  try {
    status = await getSubscriptionStatus();
  } catch (error) {
    logger.error('Failed to evaluate subscription access for a business operation.', {
      error: error.message,
      stack: error.stack,
      path: req.originalUrl,
    });
    return res.status(500).json({ error: 'Internal Server Error' });
  }

  if (status.access_state === AccessState.RESTRICTED) {
    logger.warn('Rejected new business operation while subscription is restricted.', {
      path: req.originalUrl,
      ip: req.ip,
    });
    return res.status(403).json({
      error: 'SUBSCRIPTION_RESTRICTED',
      message: getRestrictedSubscriptionMessage(status.subscription),
    });
  }

  return next();
}
