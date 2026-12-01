import { fireEvent, render, screen } from '@testing-library/react';
import { GroupedOrderPanel } from './GroupedOrderPanel';
import type { OrderItem } from '@/types/pos';

vi.mock('@/lib/currency', () => ({
  useCurrency: () => ({ formatPrice: (amount: number) => String(amount) }),
}));

vi.mock('@/lib/i18n', () => ({
  useTranslation: () => ({
    t: (key: string) => ({
      'order.current': 'Current Order',
      'order.noItems': 'No items',
      'order.tapToAdd': 'Add items',
      'order.total': 'Total',
      'order.items': 'items',
      'order.proceed': 'Proceed to Payment',
      'subscription.restrictedNotice': 'Subscription access is restricted.',
    }[key] ?? key),
  }),
}));

vi.mock('@/lib/orderGrouping', () => ({
  groupOrderItems: () => [],
}));

vi.mock('@/components/pos/AnimatedAmount', () => ({
  AnimatedAmount: () => null,
}));

test('restricted subscription disables checkout for an order with items', () => {
  const onCheckout = vi.fn();
  const item: OrderItem = {
    id: 'item-1',
    menu_item_id: 'menu-1',
    menu_item_name: 'Coffee',
    quantity: 1,
    unit_price: 2500,
    subtotal: 2500,
    customizations: [],
    toppings: [],
  };

  render(
    <GroupedOrderPanel
      items={[item]}
      total={2500}
      itemCount={1}
      customerType="take-away"
      onChangeCustomerType={vi.fn()}
      onRemoveVariation={vi.fn()}
      onUpdateVariationQuantity={vi.fn()}
      onRemoveBaseItem={vi.fn()}
      onClearOrder={vi.fn()}
      onCheckout={onCheckout}
      onEditVariation={vi.fn()}
      checkoutDisabled
    />,
  );

  const checkoutButton = screen.getByRole('button', { name: /proceed to payment/i });
  expect(checkoutButton).toBeDisabled();
  expect(screen.getByText('Subscription access is restricted.')).toBeInTheDocument();
  fireEvent.click(checkoutButton);
  expect(onCheckout).not.toHaveBeenCalled();
});
