/**
 * ESC/POS Transport Layer — Windows USB
 *
 * Sends a raw ESC/POS binary buffer to a Windows-installed thermal printer.
 *
 * Spec: receipt-printing-spec.yml (transport_layer)
 *   - protocols: USB (Bulk Transfer / Virtual Serial)
 *   - management: Direct port connection, connection timeout 5000ms
 *
 * Delivery rules (each job must reach the printer at most once):
 *   - Jobs are serialized through a single in-process queue.
 *   - Direct paths (e.g. \\localhost\XP80) are written with one open/write/close.
 *     Only opening the path is retried, because no bytes have been sent yet.
 *     A failed write is never resent here: a partial job followed by a full
 *     resend desynchronizes the printer and prints raster data as garbage text.
 *   - Named printers go through the driver's printDirect RAW job (single job).
 */

import fs from 'fs/promises';
import pkg from 'node-thermal-printer';
const { printer: ThermalPrinter, types: PrinterTypes } = pkg;
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';

const CONNECTION_TIMEOUT_MS = 5000;
export const DIRECT_OPEN_ATTEMPTS = 5;
const DIRECT_OPEN_RETRY_DELAY_MS = 200;
const SLOW_SEND_WARN_MS = 1000;

let sendQueue = Promise.resolve();

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function isDirectPrinterPath(printerName) {
  return printerName.startsWith('\\\\') || printerName.startsWith('/');
}

async function openDirectPath(printerPath) {
  let lastError;
  for (let attempt = 1; attempt <= DIRECT_OPEN_ATTEMPTS; attempt++) {
    try {
      return await fs.open(printerPath, 'w');
    } catch (err) {
      lastError = err;
      logger.warn('ESC/POS transport: failed to open printer path', {
        printerName: printerPath,
        attempt,
        maxAttempts: DIRECT_OPEN_ATTEMPTS,
        code: err.code,
        error: err.message,
      });
      if (attempt < DIRECT_OPEN_ATTEMPTS) {
        await sleep(DIRECT_OPEN_RETRY_DELAY_MS);
      }
    }
  }
  throw new Error(
    `ESC/POS transport: could not open printer path "${printerPath}" after ${DIRECT_OPEN_ATTEMPTS} attempts: ${lastError?.message}`
  );
}

async function writeDirectPath(printerPath, escPosBuffer) {
  const handle = await openDirectPath(printerPath);
  let writeError;
  try {
    await handle.writeFile(escPosBuffer);
  } catch (err) {
    writeError = err;
  }

  try {
    await handle.close();
  } catch (err) {
    writeError = writeError || err;
  }

  if (writeError) {
    throw new Error(
      `ESC/POS transport: write to "${printerPath}" failed after the job was opened; not resending to avoid a partial duplicate job: ${writeError.message}`
    );
  }
}

async function sendToNamedPrinter(printerName, escPosBuffer) {
  const options = {
    type: PrinterTypes.EPSON,
    interface: `printer:${printerName}`,
    options: {
      timeout: CONNECTION_TIMEOUT_MS,
    },
  };

  if (env.printerDriver) {
    try {
      // node-thermal-printer expects the driver object in the 'driver' property
      const driver = await import(env.printerDriver);
      options.driver = driver.default || driver;
      logger.info(`ESC/POS transport: using driver "${env.printerDriver}"`);
    } catch (err) {
      logger.error(`ESC/POS transport: failed to load driver "${env.printerDriver}"`, {
        error: err.message,
      });
      throw new Error(`Failed to load printer driver: ${env.printerDriver}`);
    }
  }

  const printer = new ThermalPrinter(options);

  const isConnected = await printer.isPrinterConnected();
  if (!isConnected) {
    throw new Error(
      `ESC/POS transport: printer "${printerName}" is not connected or not found in Windows.`
    );
  }

  await printer.raw(escPosBuffer);
}

async function sendNow(printerName, escPosBuffer) {
  const isDirectPath = isDirectPrinterPath(printerName);

  logger.info('ESC/POS transport: preparing to send buffer to printer', {
    printerName,
    bufferBytes: escPosBuffer.length,
    isDirectPath,
  });

  const startedAt = Date.now();
  if (isDirectPath) {
    await writeDirectPath(printerName, escPosBuffer);
  } else {
    await sendToNamedPrinter(printerName, escPosBuffer);
  }
  const durationMs = Date.now() - startedAt;

  const meta = { printerName, bufferBytes: escPosBuffer.length, durationMs };
  if (durationMs >= SLOW_SEND_WARN_MS) {
    logger.warn('ESC/POS transport: buffer sent but transfer was slow', meta);
  } else {
    logger.info('ESC/POS transport: buffer sent successfully', meta);
  }
}

/**
 * Sends a raw ESC/POS buffer to a Windows thermal printer.
 *
 * `printerName` is either a direct path (e.g. "\\\\localhost\\XP80" for a shared
 * printer, or "/dev/usb/lp0") or a Windows printer name used with PRINTER_DRIVER.
 * Calls are serialized: a job starts only after the previous one settles.
 *
 * @param {string} printerName - Printer path or name (from env.PRINTER_NAME).
 * @param {Buffer} escPosBuffer - Complete ESC/POS buffer (preamble + raster + cut).
 * @returns {Promise<void>} Resolves on success, rejects with a descriptive error.
 */
export function sendEscPosBuffer(printerName, escPosBuffer) {
  if (!printerName || typeof printerName !== 'string') {
    return Promise.reject(new Error('sendEscPosBuffer: printerName must be a non-empty string.'));
  }

  if (!Buffer.isBuffer(escPosBuffer) || escPosBuffer.length === 0) {
    return Promise.reject(new Error('sendEscPosBuffer: escPosBuffer must be a non-empty Buffer.'));
  }

  const job = sendQueue.then(() => sendNow(printerName, escPosBuffer));
  sendQueue = job.catch(() => {});
  return job;
}
