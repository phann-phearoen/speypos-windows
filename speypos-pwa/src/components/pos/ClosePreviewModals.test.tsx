import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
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
  useTranslation: () => ({
    t: (key: string) => key === 'shift.dayClose.shiftNum' ? 'Shift {{num}}' : key,
  }),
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

afterEach(() => vi.restoreAllMocks());

function preview(kind: 'shift' | 'day', open = true) {
  return kind === 'shift' ? (
    <ShiftClosePreviewModal open={open} onClose={vi.fn()} onConfirm={vi.fn()} shiftId="shift-1" staffName="Alice" />
  ) : (
    <DayClosePreviewModal open={open} onClose={vi.fn()} onComplete={vi.fn()} />
  );
}

test.each(['shift', 'day'] as const)('%s preview paginates orders and resets when reopened', async (kind) => {
  const { rerender } = render(preview(kind));
  const next = await screen.findByRole('button', { name: 'common.next' });
  const previous = screen.getByRole('button', { name: 'common.prev' });
  expect(previous).toBeDisabled();
  expect(screen.queryByText('#011')).not.toBeInTheDocument();

  const orderList = screen.getByRole('region', { name: 'admin.orderHistory.orders' });
  orderList.scrollTop = 100;
  fireEvent.click(next);
  expect(next).toBeDisabled();
  expect(screen.getByText('#011')).toBeInTheDocument();
  if (kind === 'shift') {
    expect(orderList.scrollTop).toBe(0);
    expect(screen.queryByText('#001')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /#011/ }));
    expect(screen.getByText('1× Coffee 11')).toBeInTheDocument();
  } else {
    expect(screen.getByText('#001')).toBeInTheDocument();
    const shiftPicker = screen.getByRole('combobox', { name: 'shift.dayClose.shifts' });
    const bob = screen.getByRole('button', { name: /Bob/ });
    fireEvent.click(bob);
    expect(bob).toHaveAttribute('aria-expanded', 'false');
    fireEvent.change(shiftPicker, { target: { value: 'shift-2' } });
    expect(bob).toHaveAttribute('aria-expanded', 'true');
    expect(previous).toBeDisabled();
    fireEvent.click(next);
    expect(screen.getAllByText('#011')).toHaveLength(2);
    fireEvent.change(shiftPicker, { target: { value: 'shift-1' } });
    expect(screen.getByText('2 / 2')).toBeInTheDocument();
  }

  fireEvent.click(previous);
  if (kind === 'shift') {
    expect(screen.queryByText('#011')).not.toBeInTheDocument();
  } else {
    expect(screen.getAllByText('#011')).toHaveLength(1);
  }
  expect(previous).toBeDisabled();
  fireEvent.click(next);

  rerender(preview(kind, false));
  rerender(preview(kind));
  await screen.findByRole('button', { name: 'common.next' });
  expect(screen.queryByText('#011')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'common.prev' })).toBeDisabled();
  if (kind === 'day') {
    expect(screen.getByRole('combobox', { name: 'shift.dayClose.shifts' })).toHaveValue('shift-1');
  }
});

test.each(['shift', 'day'] as const)('%s preview keeps summaries and pagination outside the order list', async (kind) => {
  const cupSizeSummary = [{ id: 'medium', name: 'Medium', quantity: 11 }];
  mocks.getSalesReport.mockResolvedValue({ data: { cupSizeSummary } });
  mocks.getCloseDayPreview.mockResolvedValue({
    data: { cupSizeSummary, shifts: [{ id: 'shift-1', staff: { name: 'Alice' }, orders }] },
  });

  render(preview(kind));
  const orderList = await screen.findByRole('region', { name: 'admin.orderHistory.orders' });
  expect(within(orderList).getByText('#001')).toBeInTheDocument();
  expect(orderList).not.toContainElement(screen.getByText('shift.cupSizeSummary'));
  expect(orderList).not.toContainElement(screen.getByText('admin.orderHistory.revenue'));
  expect(orderList).not.toContainElement(screen.getByRole('button', { name: 'common.next' }));
});

test('Close Day picker lists every shift and defaults to the first pageable shift', async () => {
  mocks.getCloseDayPreview.mockResolvedValue({
    data: {
      cupSizeSummary: [],
      shifts: [
        { id: 'shift-1', staff: { name: 'Alice' }, orders: orders.slice(0, 10) },
        { id: 'shift-2', staff: { name: 'Bob' }, orders },
        { id: 'shift-3', staff: { name: 'Cara' }, orders },
      ],
    },
  });
  render(preview('day'));
  const picker = await screen.findByRole('combobox', { name: 'shift.dayClose.shifts' });
  expect(picker).toHaveValue('shift-2');
  expect(within(picker).getByRole('option', { name: 'Shift 1 - Alice' })).toBeInTheDocument();
  expect(within(picker).getByRole('option', { name: 'Shift 2 - Bob' })).toBeInTheDocument();
  expect(within(picker).getByRole('option', { name: 'Shift 3 - Cara' })).toBeInTheDocument();
  fireEvent.change(picker, { target: { value: 'shift-1' } });
  expect(screen.getByText('1 / 1')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'common.prev' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'common.next' })).toBeDisabled();
  fireEvent.change(picker, { target: { value: 'shift-2' } });
  expect(screen.getByRole('button', { name: 'common.next' })).toBeEnabled();
});

test('Close Day picker brings the selected shift into the order viewport', async () => {
  render(preview('day'));
  const picker = await screen.findByRole('combobox', { name: 'shift.dayClose.shifts' });
  const orderList = screen.getByRole('region', { name: 'admin.orderHistory.orders' });
  const bob = screen.getByRole('button', { name: /Shift 2 Bob/ });
  vi.spyOn(orderList, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 100, 400, 200));
  vi.spyOn(bob, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 350, 400, 50));
  const frames: FrameRequestCallback[] = [];
  vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((callback) => {
    frames.push(callback);
    return 1;
  });
  orderList.scrollTop = 15;

  fireEvent.change(picker, { target: { value: 'shift-2' } });
  expect(frames).toHaveLength(1);
  frames[0](0);
  expect(orderList.scrollTop).toBe(265);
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
