import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';
import type { Order } from '@/types/pos';
import { DayClosePreviewModal } from './DayClosePreviewModal';
import { ShiftClosePreviewModal } from './ShiftClosePreviewModal';

const mocks = vi.hoisted(() => ({
  getOrdersByShift: vi.fn(),
  getSalesReport: vi.fn(),
  getCloseDayPreview: vi.fn(),
}));

vi.mock('@/lib/api', () => ({
  orderApi: { getOrdersByShift: mocks.getOrdersByShift },
  shiftApi: {
    getSalesReport: mocks.getSalesReport,
    getCloseDayPreview: mocks.getCloseDayPreview,
  },
}));
vi.mock('@/lib/i18n', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('@/lib/currency', () => ({
  useCurrency: () => ({ format: (value: number) => `KHR ${value}` }),
}));
vi.mock('@/lib/datetime', () => ({
  useDateTime: () => ({ formatTime: () => '09:00' }),
  formatDateString: (value: string) => value,
}));

const orders: Order[] = Array.from({ length: 11 }, (_, index) => ({
  id: `order-${index}`,
  order_number: index + 1,
  shift_id: 'shift-1',
  staff_id: 'staff-1',
  created_at: 11 - index,
  status: 'completed',
  total: 100,
  items: [{
    id: `item-${index}`,
    menu_item_id: 'coffee',
    menu_item_name: `Coffee ${index + 1}`,
    quantity: 1,
    unit_price: 100,
    customizations: [],
    toppings: [],
    subtotal: 100,
  }],
}));

beforeEach(() => {
  mocks.getOrdersByShift.mockResolvedValue({ data: orders });
  mocks.getSalesReport.mockResolvedValue({ data: { cupSizeSummary: [] } });
  mocks.getCloseDayPreview.mockResolvedValue({
    data: {
      businessDate: '2026-07-27',
      cupSizeSummary: [],
      shifts: [
        { id: 'shift-1', staff: { name: 'Alice' }, orders },
        { id: 'shift-2', staff: { name: 'Bob' }, orders },
      ],
    },
  });
});

function preview(kind: 'shift' | 'day', open = true) {
  return kind === 'shift' ? (
    <ShiftClosePreviewModal open={open} onClose={vi.fn()} onConfirm={vi.fn()} shiftId="shift-1" staffName="Alice" />
  ) : (
    <DayClosePreviewModal open={open} onClose={vi.fn()} onComplete={vi.fn()} />
  );
}

test.each(['shift', 'day'] as const)('%s preview paginates orders and resets when reopened', async (kind) => {
  const { rerender } = render(preview(kind));
  const next = (await screen.findAllByRole('button', { name: 'common.next' }))[0];
  const previous = screen.getAllByRole('button', { name: 'common.prev' })[0];
  expect(previous).toBeDisabled();
  expect(screen.queryByText('#011')).not.toBeInTheDocument();

  fireEvent.click(next);
  expect(next).toBeDisabled();
  expect(screen.getByText('#011')).toBeInTheDocument();
  if (kind === 'shift') {
    expect(screen.queryByText('#001')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /#011/ }));
    expect(screen.getByText('1× Coffee 11')).toBeInTheDocument();
  } else {
    // Paging Alice's shift must not change Bob's page.
    expect(screen.getAllByText('1 / 2')).toHaveLength(1);
    expect(screen.getByText('#001')).toBeInTheDocument();
  }

  fireEvent.click(previous);
  expect(screen.queryByText('#011')).not.toBeInTheDocument();
  expect(previous).toBeDisabled();
  fireEvent.click(next);

  rerender(preview(kind, false));
  rerender(preview(kind));
  await screen.findAllByRole('button', { name: 'common.next' });
  expect(screen.queryByText('#011')).not.toBeInTheDocument();
  expect(screen.getAllByRole('button', { name: 'common.prev' })[0]).toBeDisabled();
});

test.each(['shift', 'day'] as const)('%s preview omits pagination for a single page', async (kind) => {
  mocks.getOrdersByShift.mockResolvedValue({ data: orders.slice(0, 10) });
  mocks.getCloseDayPreview.mockResolvedValue({
    data: { cupSizeSummary: [], shifts: [{ id: 'shift-1', orders: orders.slice(0, 10) }] },
  });
  render(preview(kind));
  const dialog = screen.getByRole('dialog');
  await within(dialog).findByText('#010');
  expect(within(dialog).queryByRole('button', { name: 'common.next' })).not.toBeInTheDocument();
});
