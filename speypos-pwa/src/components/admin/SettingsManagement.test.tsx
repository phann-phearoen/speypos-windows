import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';
import { SettingsManagement } from './SettingsManagement';

const mocks = vi.hoisted(() => ({
  getAll: vi.fn(),
  upsert: vi.fn(),
  toast: vi.fn(),
  refetchSettings: vi.fn(),
  isAdmin: true,
}));

vi.mock('@/lib/api', () => ({
  settingsApi: { getAll: mocks.getAll, upsert: mocks.upsert },
  systemApi: {},
  healthApi: {},
}));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: mocks.toast }) }));
vi.mock('@/contexts/SettingsContext', () => ({
  useSettings: () => ({ refetchSettings: mocks.refetchSettings }),
}));
vi.mock('@/contexts/SetupContext', () => ({ useSetup: () => ({ setIsRebooting: vi.fn() }) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ isAdmin: mocks.isAdmin }) }));
vi.mock('@/lib/i18n', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('@/components/admin/SubscriptionSettingsCard', () => ({
  SubscriptionSettingsCard: () => null,
}));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.isAdmin = true;
  mocks.getAll.mockResolvedValue({ data: [], error: null });
  mocks.upsert.mockResolvedValue({ data: {}, error: null });
  mocks.refetchSettings.mockResolvedValue(undefined);
});

async function retentionControl() {
  return within(await screen.findByRole('region', { name: 'admin.settings.dataRetention' }));
}

test('defaults to 30 days and saves each preset as a numeric System setting', async () => {
  render(<SettingsManagement />);
  const control = await retentionControl();
  expect(control.getByRole('radio', { name: '30 admin.settings.retentionDays' })).toBeChecked();

  for (const days of [30, 60, 120]) {
    fireEvent.click(control.getByRole('radio', { name: `${days} admin.settings.retentionDays` }));
    fireEvent.click(control.getByRole('button', { name: 'admin.settings.save' }));
    await waitFor(() => expect(mocks.upsert).toHaveBeenLastCalledWith('maintenance.retention_days', {
      value: days,
      value_type: 'number',
      category: 'System',
      description: expect.any(String),
    }));
    await waitFor(() => expect(control.getByRole('button')).toBeEnabled());
  }
});

test.each([60, 120, 45])('loads a saved %i-day policy and saves it without changing its duration', async (days) => {
  mocks.getAll.mockResolvedValue({
    data: [{ key: 'maintenance.retention_days', value: days }],
    error: null,
  });
  render(<SettingsManagement />);
  const control = await retentionControl();
  if (days === 45) {
    expect(control.getByRole('radio', { name: 'admin.settings.retentionCustom' })).toBeChecked();
    expect(control.getByLabelText('admin.settings.retentionCustomDays')).toHaveValue(45);
  } else {
    expect(control.getByRole('radio', { name: `${days} admin.settings.retentionDays` })).toBeChecked();
  }
  fireEvent.click(control.getByRole('button'));
  await waitFor(() => expect(mocks.upsert).toHaveBeenCalledWith(
    'maintenance.retention_days', expect.objectContaining({ value: days }),
  ));
});

test('rejects invalid custom days and saves a corrected value', async () => {
  render(<SettingsManagement />);
  const control = await retentionControl();
  fireEvent.click(control.getByRole('radio', { name: 'admin.settings.retentionCustom' }));
  const input = control.getByLabelText('admin.settings.retentionCustomDays');
  for (const value of ['', '0', '-1', '1.5', '9007199254740992']) {
    fireEvent.change(input, { target: { value } });
    fireEvent.click(control.getByRole('button'));
    expect(control.getByRole('alert')).toHaveTextContent('admin.settings.retentionInvalid');
    expect(mocks.upsert).not.toHaveBeenCalled();
  }

  fireEvent.change(input, { target: { value: '45' } });
  fireEvent.click(control.getByRole('button'));
  await waitFor(() => expect(mocks.upsert).toHaveBeenCalledWith(
    'maintenance.retention_days', expect.objectContaining({ value: 45 }),
  ));
  await waitFor(() => expect(mocks.refetchSettings).toHaveBeenCalledOnce());
});

test.each(['response', 'exception'])('surfaces a save %s failure without a success notification', async (failure) => {
  if (failure === 'response') mocks.upsert.mockResolvedValue({ error: 'Save failed' });
  else mocks.upsert.mockRejectedValue(new Error('Network failed'));
  render(<SettingsManagement />);
  const control = await retentionControl();
  fireEvent.click(control.getByRole('button'));
  await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({
    variant: 'destructive',
  })));
  expect(mocks.refetchSettings).not.toHaveBeenCalled();
  await waitFor(() => expect(control.getByRole('button')).toBeEnabled());
});

test('retention controls remain read-only for non-admins', async () => {
  mocks.isAdmin = false;
  render(<SettingsManagement />);
  const control = await retentionControl();
  expect(control.getByRole('button')).toBeDisabled();
  control.getAllByRole('radio').forEach(radio => expect(radio).toBeDisabled());
});

test('a failed settings load cannot overwrite the saved policy with the default', async () => {
  mocks.getAll.mockResolvedValue({ error: 'Could not load settings' });
  const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    render(<SettingsManagement />);
    const control = await retentionControl();
    expect(control.getByRole('alert')).toHaveTextContent('admin.settings.retentionLoadFailed');
    expect(control.getByRole('button')).toBeDisabled();
    expect(mocks.upsert).not.toHaveBeenCalled();
  } finally {
    consoleError.mockRestore();
  }
});
