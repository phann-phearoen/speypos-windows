import { createRequire } from 'node:module';
import { logger } from '../utils/logger.js';
import { parseSnapshot } from './subscription.policy.js';

const require = createRequire(import.meta.url);
const { version: APP_VERSION } = require('../../package.json');
const DEFAULT_BASE_URL = 'https://speypos-cloud-api.ryong.net';
const REQUEST_TIMEOUT_MS = 15_000;

function normalizeBaseUrl(baseUrl) {
  if (!baseUrl || typeof baseUrl !== 'string') return DEFAULT_BASE_URL;
  return baseUrl.replace(/\/+$/, '');
}

function selectCanonicalStoreIdentity(data) {
  const candidates = [
    ['data.store.id', data?.store?.id],
    ['data.store_id', data?.store_id],
    ['data.store_client.id', data?.store_client?.id],
  ];

  const [source, canonicalStoreId] =
    candidates.find(([, value]) =>
      (typeof value === 'string' && value.trim().length > 0) ||
      (typeof value === 'number' && Number.isFinite(value))
    ) || [];
  const normalizedStoreId =
    typeof canonicalStoreId === 'string' ? canonicalStoreId.trim() : canonicalStoreId;
  return {
    canonicalStoreId: normalizedStoreId === undefined ? null : normalizedStoreId,
    source: source || null,
  };
}

/**
 * Performs the shared cloud handshake and validates the subscription snapshot.
 * Store metadata is persisted in cloud.sync; subscription state is persisted separately.
 */
export async function performHandshake({
  apiKey,
  baseUrl,
  installId,
  appVersion = APP_VERSION,
  appVersionCode,
  deviceTime = new Date(),
}) {
  const normalizedBaseUrl = normalizeBaseUrl(baseUrl);
  const url = `${normalizedBaseUrl}/pos/handshake`;

  if (!apiKey || typeof apiKey !== 'string' || apiKey.trim().length === 0) {
    const error = new Error('Cloud handshake requires a non-empty api_key');
    error.operation = 'cloud_handshake';
    throw error;
  }

  let json = {};
  let response;
  try {
    const client = {
      app_version: appVersion,
      install_id: installId,
      device_time: new Date(deviceTime).toISOString(),
    };
    if (Number.isInteger(appVersionCode)) client.app_version_code = appVersionCode;

    response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Api-Key': apiKey,
      },
      body: JSON.stringify({ client }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    error.operation = 'cloud_handshake';
    error.url = url;
    throw error;
  }

  try {
    json = await response.json();
  } catch (error) {
    if (response.ok) {
      const invalidResponse = new Error('Cloud handshake returned invalid JSON', { cause: error });
      invalidResponse.operation = 'cloud_handshake';
      invalidResponse.url = url;
      throw invalidResponse;
    }
  }

  const requestId = json?.meta?.request_id;
  if (!response.ok) {
    const message = json?.errors?.[0]?.message || response.statusText;
    const code = json?.errors?.[0]?.code;
    const error = new Error(message);
    error.code = code;
    error.status = response.status;
    error.requestId = requestId;
    error.operation = 'cloud_handshake';
    error.url = url;
    error.errorDetails = json?.errors?.[0]?.details;
    throw error;
  }

  const data = json?.data || {};
  let subscription;
  let storeIdString;
  try {
    const { canonicalStoreId, source: storeIdSource } = selectCanonicalStoreIdentity(data);
    if (canonicalStoreId === null) throw new Error('Cloud handshake: missing store id in response');
    storeIdString = String(canonicalStoreId);
    subscription = parseSnapshot(data.subscription);
    logger.info('Cloud handshake succeeded.', {
      operation: 'cloud_handshake',
      url,
      selectedStoreId: storeIdString,
      selectedStoreIdSource: storeIdSource,
      requestId,
    });
  } catch (error) {
    error.requestId = requestId;
    error.operation = 'cloud_handshake';
    error.url = url;
    throw error;
  }

  const storeClient = data.store_client || {};
  const metadata = {
    store_id: storeIdString,
    store_linked_at: storeClient?.linked_at || null,
    store_client_name: storeClient?.name || null,
    store_last_seen_at: storeClient?.last_seen_at || null,
    subscription,
    requestId,
  };

  return metadata;
}
