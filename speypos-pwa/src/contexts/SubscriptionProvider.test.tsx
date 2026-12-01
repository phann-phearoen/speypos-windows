import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { SubscriptionProvider } from './SubscriptionProvider';
import { useSubscription } from './useSubscription';

const apiMocks = vi.hoisted(() => ({
  getStatus: vi.fn(),
  checkNow: vi.fn(),
}));

vi.mock('@/lib/api', () => ({
  subscriptionApi: {
    getStatus: apiMocks.getStatus,
    checkNow: apiMocks.checkNow,
  },
}));

function apiResult<T>(data: T) {
  return { data, error: null, errorCode: null, errorDetails: null, status: 200 };
}

function SubscriptionProbe() {
  const { status, checkNow } = useSubscription();
  const [checkResult, setCheckResult] = useState('');
  return (
    <div>
      <span>{status?.access_state ?? 'loading'}</span>
      <button onClick={() => void checkNow().then((result) => {
        setCheckResult(result.data?.completed ? 'completed' : 'queued');
      })}>
        Check
      </button>
      <span>{checkResult}</span>
    </div>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

test('loads status and polls until the queued check records a new attempt', async () => {
  let checkCompleted = false;
  const status = {
    access_state: 'active',
    subscription: null,
    store_id: 'store-1',
    first_launch_at: '2026-01-01T00:00:00.000Z',
    trial_ends_at: null,
    effective_now: '2026-01-02T00:00:00.000Z',
    clock_rollback_detected: false,
    clock_ahead_detected: false,
    last_checked_at: '2026-01-01T00:00:00.000Z',
    last_check_error: null,
  };
  apiMocks.getStatus.mockImplementation(async () =>
    apiResult({ ...status, last_checked_at: checkCompleted ? '2026-01-02T00:00:00.000Z' : status.last_checked_at }),
  );
  apiMocks.checkNow.mockImplementation(async () => {
    checkCompleted = true;
    return apiResult({ queued: true });
  });

  render(
    <SubscriptionProvider>
      <SubscriptionProbe />
    </SubscriptionProvider>,
  );

  expect(await screen.findByText('active')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Check' }));

  await waitFor(() => {
    expect(screen.getByText('completed')).toBeInTheDocument();
  });
  expect(apiMocks.checkNow).toHaveBeenCalledTimes(1);
});
