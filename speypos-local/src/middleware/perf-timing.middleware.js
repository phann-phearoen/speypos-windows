import fs from 'fs';
import path from 'path';
import { paths } from '../config/paths.js';
import { logger } from '../utils/logger.js';

// Opt-in benchmark instrumentation. Enabled only when PERF_TIMING=1.
// Adds a Server-Timing header (readable cross-origin via Timing-Allow-Origin) and
// appends one JSON line per request to PERF_TIMING_LOG (default: logs/perf-timing.jsonl).
export function isPerfTimingEnabled() {
  return process.env.PERF_TIMING === '1';
}

export function createPerfTimingMiddleware() {
  const logPath = path.resolve(paths.projectRoot, process.env.PERF_TIMING_LOG || 'logs/perf-timing.jsonl');
  fs.mkdirSync(path.dirname(logPath), { recursive: true });
  logger.info(`Performance timing enabled; writing ${logPath}`);

  return function perfTiming(req, res, next) {
    const start = process.hrtime.bigint();
    const elapsedMs = () => Number(process.hrtime.bigint() - start) / 1e6;

    const originalWriteHead = res.writeHead;
    res.writeHead = function writeHeadWithTiming(...args) {
      if (!res.headersSent) {
        res.setHeader('Server-Timing', `app;dur=${elapsedMs().toFixed(2)}`);
        res.setHeader('Timing-Allow-Origin', '*');
      }
      return originalWriteHead.apply(this, args);
    };

    res.on('finish', () => {
      const entry = {
        ts: new Date().toISOString(),
        method: req.method,
        url: req.originalUrl,
        status: res.statusCode,
        durMs: Number(elapsedMs().toFixed(2)),
        bytes: Number(res.getHeader('content-length')) || null,
      };
      fs.appendFile(logPath, `${JSON.stringify(entry)}\n`, () => {});
    });

    next();
  };
}
