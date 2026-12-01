import test from 'node:test';
import assert from 'node:assert/strict';

const subscription = {
  schema_version: 1,
  status: 'active',
  reason: null,
  message: null,
  plan_code: 'standard',
  plan_name: 'Standard',
  billing_cycle_id: 'bc_1',
  paid_until: '2026-12-10T00:00:00Z',
  grace_until: '2026-12-17T00:00:00Z',
  cancel_effective_at: null,
  next_check_at: '2026-12-10T00:00:00Z',
  server_time: '2026-12-01T00:00:00Z',
};

function successResponse(data = {}) {
  return {
    ok: true,
    status: 200,
    json: async () => ({
      data: {
        store: { id: 4 },
        store_client: { id: 7, name: 'Client 2' },
        subscription,
        ...data,
      },
      meta: { request_id: 'handshake-test-request' },
    }),
  };
}

test('performHandshake parses the store id and subscription from the contract envelope', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => successResponse();

  try {
    const { performHandshake } = await import('../services/cloudHandshake.service.js');
    const metadata = await performHandshake({
      apiKey: 'test-api-key',
      baseUrl: 'https://cloud.example.test',
      installId: 'install-1',
      deviceTime: new Date('2026-12-01T10:11:12Z'),
    });

    assert.equal(metadata.store_id, '4');
    assert.equal(metadata.store_client_name, 'Client 2');
    assert.equal(metadata.subscription.paid_until, Date.parse('2026-12-10T00:00:00Z'));
    assert.equal(metadata.requestId, 'handshake-test-request');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('store identity follows contract priority and accepts store_client.id as the final fallback', async (t) => {
  const originalFetch = globalThis.fetch;
  const { performHandshake } = await import('../services/cloudHandshake.service.js');
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  for (const [data, expected] of [
    [{ store: { id: 4 }, store_id: 5, store_client: { id: 6 } }, '4'],
    [{ store: null, store_id: 5, store_client: { id: 6 } }, '5'],
    [{ store: null, store_id: null, store_client: { id: 6 } }, '6'],
  ]) {
    globalThis.fetch = async () => successResponse(data);
    const metadata = await performHandshake({ apiKey: 'test-api-key' });
    assert.equal(metadata.store_id, expected);
  }
});

test('performHandshake sends only contract client diagnostics and uses the request timeout', async () => {
  const originalFetch = globalThis.fetch;
  let capturedUrl;
  let capturedOptions;
  globalThis.fetch = async (url, options) => {
    capturedUrl = url;
    capturedOptions = options;
    return successResponse();
  };

  try {
    const { performHandshake } = await import('../services/cloudHandshake.service.js');
    await performHandshake({
      apiKey: 'test-api-key',
      baseUrl: 'https://cloud.example.test/',
      installId: 'install-1',
      appVersion: '1.2.3',
      appVersionCode: 23,
      deviceTime: new Date('2026-12-01T10:11:12Z'),
    });

    assert.equal(capturedUrl, 'https://cloud.example.test/pos/handshake');
    assert.equal(capturedOptions.method, 'POST');
    assert.equal(capturedOptions.headers['X-Api-Key'], 'test-api-key');
    assert.ok(capturedOptions.signal instanceof AbortSignal);
    assert.deepEqual(JSON.parse(capturedOptions.body), {
      client: {
        app_version: '1.2.3',
        app_version_code: 23,
        install_id: 'install-1',
        device_time: '2026-12-01T10:11:12.000Z',
      },
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('a successful handshake rejects missing, partial, or invalid subscription data', async (t) => {
  const originalFetch = globalThis.fetch;
  const { performHandshake } = await import('../services/cloudHandshake.service.js');
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  for (const data of [
    { store: { id: 4 }, subscription: undefined },
    { store: { id: 4 }, subscription: { ...subscription, status: 'paused' } },
  ]) {
    globalThis.fetch = async () => successResponse(data);
    await assert.rejects(
      performHandshake({ apiKey: 'test-api-key' }),
      (error) => error.operation === 'cloud_handshake',
    );
  }
});

test('HTTP 409 preserves SUBSCRIPTION_NOT_CONFIGURED for the linking caller', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: false,
    status: 409,
    statusText: 'Conflict',
    json: async () => ({
      errors: [{ code: 'SUBSCRIPTION_NOT_CONFIGURED', message: 'No subscription configured' }],
      meta: { request_id: 'request-409' },
    }),
  });

  try {
    const { performHandshake } = await import('../services/cloudHandshake.service.js');
    await assert.rejects(
      performHandshake({ apiKey: 'test-api-key' }),
      (error) =>
        error.status === 409 &&
        error.code === 'SUBSCRIPTION_NOT_CONFIGURED' &&
        error.requestId === 'request-409',
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});
