import { getSubscriptionStatus } from '../services/subscription.service.js';
import { refreshSubscriptionIfDue } from '../services/subscription.worker.js';
import { logger } from '../utils/logger.js';

export async function getStatus(req, res) {
  try {
    const status = await getSubscriptionStatus();
    res.set('Cache-Control', 'no-store');
    return res.status(200).json(status);
  } catch (error) {
    logger.error('Failed to read subscription status.', {
      error: error.message,
      stack: error.stack,
    });
    return res.status(500).json({ error: 'Internal Server Error' });
  }
}

export function queueCheck(req, res) {
  try {
    refreshSubscriptionIfDue({ force: true }).catch((error) => {
      logger.error('Queued subscription check failed.', {
        error: error.message,
        stack: error.stack,
      });
    });
    return res.status(202).json({ queued: true });
  } catch (error) {
    logger.error('Failed to queue subscription check.', {
      error: error.message,
      stack: error.stack,
    });
    return res.status(500).json({ error: 'Internal Server Error' });
  }
}
