import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SubscriptionBanner } from './SubscriptionBanner';

const mocks = vi.hoisted(() => ({
  useSubscription: vi.fn(),
  checkNow: vi.fn(),
}));

vi.mock('@/contexts/useSubscription', () => ({
  useSubscription: () => mocks.useSubscription(),
}));

vi.mock('@/lib/i18n', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.checkNow.mockResolvedValue({
    data: { queued: true },
    error: null,
  });
  mocks.useSubscription.mockReturnValue({
    status: {
      access_state: 'restricted',
      subscription: null,
      store_id: 'store-1',
      first_launch_at: '2026-01-01T00:00:00.000Z',
      trial_ends_at: null,
      effective_now: '2026-01-02T00:00:00.000Z',
      clock_rollback_detected: false,
      clock_ahead_detected: false,
      last_checked_at: null,
      last_check_error: null,
    },
    isChecking: false,
    checkNow: mocks.checkNow,
  });
});

test('shows restricted access and queues a manual status check', async () => {
  render(<SubscriptionBanner />);

  expect(screen.getByText('subscription.restrictedTitle')).toBeInTheDocument();
  expect(screen.getByText('subscription.restrictedNotice')).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'subscription.checkNow' }));

  await waitFor(() => {
    expect(mocks.checkNow).toHaveBeenCalledTimes(1);
    expect(screen.getByText('subscription.checkQueued')).toBeInTheDocument();
  });
});
