import { subscriptionApi } from './api';

const mockFetch = vi.fn();

beforeEach(() => {
  vi.stubGlobal('fetch', mockFetch);
  mockFetch.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

test('subscription status uses the local status endpoint', async () => {
  const status = {
    access_state: 'active',
    subscription: null,
    store_id: 'store-1',
    first_launch_at: '2026-01-01T00:00:00.000Z',
    trial_ends_at: null,
    effective_now: '2026-01-02T00:00:00.000Z',
    clock_rollback_detected: false,
    clock_ahead_detected: false,
    last_checked_at: null,
    last_check_error: null,
  };
  mockFetch.mockResolvedValue({
    ok: true,
    status: 200,
    headers: { get: () => 'application/json' },
    json: async () => status,
  });

  const result = await subscriptionApi.getStatus();

  expect(mockFetch).toHaveBeenCalledWith(
    'http://localhost:8080/api/subscription/status',
    expect.objectContaining({ headers: { 'Content-Type': 'application/json' } }),
  );
  expect(result.data).toEqual(status);
  expect(result.error).toBeNull();
});

test('subscription check queues a POST and preserves backend error codes', async () => {
  mockFetch.mockResolvedValue({
    ok: false,
    status: 403,
    headers: { get: () => 'application/json' },
    json: async () => ({
      error: 'SUBSCRIPTION_RESTRICTED',
      message: 'Subscription access is unavailable.',
    }),
  });

  const result = await subscriptionApi.checkNow();

  expect(mockFetch).toHaveBeenCalledWith(
    'http://localhost:8080/api/subscription/check',
    expect.objectContaining({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    }),
  );
  expect(result.errorCode).toBe('SUBSCRIPTION_RESTRICTED');
  expect(result.error).toBe('Subscription access is unavailable.');
});
