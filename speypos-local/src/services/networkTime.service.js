import dgram from 'node:dgram';
import { logger } from '../utils/logger.js';

const NTP_HOST = 'time.windows.com';
const NTP_PORT = 123;
const NTP_EPOCH_OFFSET_SECONDS = 2_208_988_800;
const NTP_PACKET_SIZE = 48;
const REQUEST_TIMEOUT_MS = 2_000;
const SUCCESS_CACHE_MS = 60_000;
const FAILURE_CACHE_MS = 30_000;

let cachedTimeMs = null;
let cachedAt = 0;
let hasCachedResult = false;
let inFlightRequest = null;

function monotonicNowMs() {
  return Number(process.hrtime.bigint() / 1_000_000n);
}

function writeNtpTimestamp(buffer, offset, timeMs) {
  const seconds = Math.floor(timeMs / 1000) + NTP_EPOCH_OFFSET_SECONDS;
  const milliseconds = timeMs % 1000;
  buffer.writeUInt32BE(seconds >>> 0, offset);
  buffer.writeUInt32BE(Math.floor((milliseconds * 0x1_0000_0000) / 1000), offset + 4);
}

function readNtpTimestamp(buffer, offset) {
  const seconds = buffer.readUInt32BE(offset);
  const fraction = buffer.readUInt32BE(offset + 4);
  if (seconds === 0 && fraction === 0) return null;
  return (
    (seconds - NTP_EPOCH_OFFSET_SECONDS) * 1000 + Math.floor((fraction * 1000) / 0x1_0000_0000)
  );
}

export function createNtpRequest(timeMs = Date.now()) {
  const packet = Buffer.alloc(NTP_PACKET_SIZE);
  packet[0] = 0x23;
  writeNtpTimestamp(packet, 40, timeMs);
  return packet;
}

export function parseNtpResponse(response, request, roundTripMs) {
  if (!Buffer.isBuffer(response) || response.length < NTP_PACKET_SIZE) {
    throw new Error('Invalid SNTP response length');
  }
  const leapIndicator = response[0] >> 6;
  const mode = response[0] & 0x07;
  const stratum = response[1];
  if (leapIndicator === 3 || mode !== 4 || stratum < 1 || stratum > 15) {
    throw new Error('Invalid SNTP server response');
  }
  if (!response.subarray(24, 32).equals(request.subarray(40, 48))) {
    throw new Error('SNTP response does not match request');
  }

  const serverTransmitTime = readNtpTimestamp(response, 40);
  if (!Number.isFinite(serverTransmitTime) || !Number.isFinite(roundTripMs) || roundTripMs < 0) {
    throw new Error('SNTP response has an invalid timestamp');
  }
  return Math.round(serverTransmitTime + roundTripMs / 2);
}

function queryNtpServer() {
  return new Promise((resolve, reject) => {
    const socket = dgram.createSocket('udp4');
    const request = createNtpRequest();
    let sentAt;
    let settled = false;

    const finish = (error, timeMs = null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      socket.close();
      if (error) reject(error);
      else resolve(timeMs);
    };

    const timeout = setTimeout(
      () => finish(new Error('SNTP request timed out')),
      REQUEST_TIMEOUT_MS
    );

    socket.on('error', (error) => finish(error));
    socket.on('message', (response) => {
      try {
        const roundTripMs = Number(process.hrtime.bigint() - sentAt) / 1_000_000;
        finish(null, parseNtpResponse(response, request, roundTripMs));
      } catch (error) {
        finish(error);
      }
    });

    socket.connect(NTP_PORT, NTP_HOST, () => {
      sentAt = process.hrtime.bigint();
      socket.send(request, (error) => {
        if (error) finish(error);
      });
    });
  });
}

export function getNetworkTimeMs() {
  const currentTime = monotonicNowMs();
  const cacheTtlMs = cachedTimeMs === null ? FAILURE_CACHE_MS : SUCCESS_CACHE_MS;
  if (hasCachedResult && currentTime - cachedAt < cacheTtlMs) {
    return Promise.resolve(cachedTimeMs === null ? null : cachedTimeMs + (currentTime - cachedAt));
  }
  if (inFlightRequest) return inFlightRequest;

  inFlightRequest = queryNtpServer()
    .then((timeMs) => {
      cachedTimeMs = timeMs;
      cachedAt = monotonicNowMs();
      hasCachedResult = true;
      return timeMs;
    })
    .catch((error) => {
      cachedTimeMs = null;
      cachedAt = monotonicNowMs();
      hasCachedResult = true;
      logger.warn('Independent network time is unavailable.', {
        host: NTP_HOST,
        error: error.code || error.message,
      });
      return null;
    })
    .finally(() => {
      inFlightRequest = null;
    });
  return inFlightRequest;
}
