import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import AdminLayout from './AdminLayout';
import { ReloadProvider, useReload } from '@/contexts/ReloadContext';

const mocks = vi.hoisted(() => ({
  reboot: vi.fn(),
  healthCheck: vi.fn(),
  setIsRebooting: vi.fn(),
}));

vi.mock('@/lib/api', () => ({
  systemApi: { reboot: mocks.reboot },
  healthApi: { check: mocks.healthCheck },
}));
vi.mock('@/contexts/SetupContext', () => ({ useSetup: () => ({ setIsRebooting: mocks.setIsRebooting }) }));
vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ isAuthenticated: true, isAdmin: true, staff: { name: 'Admin' }, logout: vi.fn() }),
}));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('@/lib/i18n', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/components/Logo', () => ({ Logo: () => null }));

function SaveButtons() {
  const { requestReload } = useReload();
  return (
    <>
      <button onClick={() => requestReload('cloudSync')}>save cloud</button>
      <button onClick={() => requestReload('localization')}>save locale</button>
    </>
  );
}

function renderAdmin() {
  render(
    <ReloadProvider>
      <MemoryRouter initialEntries={['/admin/settings']}>
        <Routes>
          <Route path="/admin" element={<AdminLayout />}>
            <Route path="settings" element={<SaveButtons />} />
          </Route>
        </Routes>
      </MemoryRouter>
    </ReloadProvider>,
  );
}

beforeEach(() => {
  mocks.reboot.mockResolvedValue({ data: {}, error: null });
  mocks.healthCheck.mockResolvedValue({ data: null, error: 'down' });
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

test('shows one sidebar Reload covering every saved restart-required change', async () => {
  vi.useFakeTimers();
  renderAdmin();
  expect(screen.queryByRole('button', { name: 'admin.settings.reload' })).not.toBeInTheDocument();

  fireEvent.click(screen.getByText('save cloud'));
  fireEvent.click(screen.getByText('save locale'));
  fireEvent.click(screen.getByText('save cloud'));

  const status = screen.getByRole('status');
  expect(status).toHaveTextContent('admin.settings.cloudSync');
  expect(status).toHaveTextContent('admin.store.localization');
  expect(screen.getAllByRole('listitem')).toHaveLength(2);

  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'admin.settings.reload' }));
  });
  expect(mocks.reboot).toHaveBeenCalledTimes(1);
  expect(mocks.setIsRebooting).toHaveBeenCalledWith(true);
  expect(screen.getByRole('button', { name: 'admin.store.waitingReconnect' })).toBeDisabled();
});

test('waits for health to go down and recover before completing reload', async () => {
  vi.useFakeTimers();
  mocks.healthCheck
    .mockResolvedValueOnce({ data: { status: 'ok' }, error: null })
    .mockResolvedValueOnce({ data: null, error: 'down' })
    .mockResolvedValueOnce({ data: { status: 'ok' }, error: null });

  renderAdmin();
  fireEvent.click(screen.getByText('save cloud'));
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'admin.settings.reload' }));
  });

  await act(async () => {
    await vi.advanceTimersByTimeAsync(500);
  });
  expect(mocks.healthCheck).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: 'admin.store.waitingReconnect' })).toBeDisabled();

  await act(async () => {
    await vi.advanceTimersByTimeAsync(200);
  });
  expect(mocks.healthCheck).toHaveBeenCalledTimes(2);
  expect(screen.getByRole('button', { name: 'admin.store.waitingReconnect' })).toBeDisabled();

  await act(async () => {
    await vi.advanceTimersByTimeAsync(200);
  });
  expect(mocks.healthCheck).toHaveBeenCalledTimes(3);
  expect(screen.queryByRole('status')).not.toBeInTheDocument();
});
