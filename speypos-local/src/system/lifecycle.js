import { startServer, stopServer } from '../server/httpServer.js';
import { initializeDatabase, closeDatabase } from '../storage/database.js';
import { initializeSettings, getBoolean } from '../services/settings.service.js';
import { initializeStore, getStore } from '../services/store.service.js';
import { initializeStoreTimezone } from '../services/time.service.js';
import { logger } from '../utils/logger.js';
import { runRecoveryChecks } from './watchdog.js';
import { processSyncQueue } from '../sync/syncManager.js';
import { startOutboxWorker, stopOutboxWorker } from '../services/outbox.worker.js';
import { startSubscriptionWorker, stopSubscriptionWorker } from '../services/subscription.worker.js';
import { runMaintenance } from '../services/maintenance.service.js';

/**
 * Initializes all system components in the correct order.
 */
export async function initialize() {
  logger.info('System lifecycle: Initializing...');

  // 1. Initialize Database
  initializeDatabase();

  // 2. Initialize Store Service (loads store identity)
  initializeStore();

  // 3. Initialize Timezone Service (loads store timezone for date calculations)
  initializeStoreTimezone();

  // 4. Initialize Settings Service (loads defaults and DB values)
  initializeSettings();

  // 5. Determine server mode
  const isInitialized = getBoolean('system.initialized');
  const mode = isInitialized ? 'NORMAL' : 'SETUP';

  if (mode === 'NORMAL') {
    // 6. Critical check: Ensure store exists in normal mode
    if (!getStore()) {
      throw new Error(
        'CRITICAL: Store is not configured. The system cannot start in NORMAL mode without a store. Please run setup.'
      );
    }

    // 7. Run Watchdog/Recovery Checks only in normal mode
    await runRecoveryChecks();
  }

  // 8. Start HTTP Server in the determined mode
  await startServer({ mode });

  // 8b. Kick off cloud sync queue processing in the background
  process.nextTick(processSyncQueue);

  // 8c. Kick off durable outbox processing in the background
  startOutboxWorker();

  // 8d. Renew subscription state in the background.
  startSubscriptionWorker();

  // 8e. Run automatic maintenance (monthly data deletion)
  process.nextTick(runMaintenance);

  logger.info('System lifecycle: Initialization complete.');
}

/**
 * Shuts down all system components gracefully.
 */
export async function shutdown() {
  logger.info('System lifecycle: Shutting down...');

  // 1. Stop HTTP Server (stops accepting new requests)
  await stopServer();

  // 2. Stop workers before closing their shared database connection.
  await stopSubscriptionWorker();
  stopOutboxWorker();

  // 3. Close Database Connection
  closeDatabase();

  logger.info('System lifecycle: Shutdown complete.');
}
