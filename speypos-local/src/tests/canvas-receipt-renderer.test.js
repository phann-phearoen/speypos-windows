import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildVariantLine,
  renderReceiptToEscPosBuffer,
  renderReceiptToPng,
} from '../printer/canvasReceiptRenderer.js';

const sampleOrder = {
  id: 'preview-order',
  order_number: 1,
  status: 'completed',
  created_at: '2026-06-17T10:30:00.000Z',
  total_amount: 500,
  payments: [{ payment_type: 'cash' }],
  items: [
    {
      menu_item_name: 'Latte',
      quantity: 1,
      customizations: [{ name: 'Iced', option_type: 'customization_option', value: 'option-id' }],
      toppings: [],
    },
  ],
};

test('receipt customization details mirror order completion behavior', () => {
  const line = buildVariantLine({
    quantity: 1,
    customizations: [
      {
        name: '20 (oz)',
        option_type: 'cup_size',
        value: 'cup-size-id',
      },
      {
        name: 'Upsize Large',
        option_type: 'customization_option',
        value: 'customization-option-id',
      },
      {
        name: '',
        option_type: null,
        value: 'Legacy readable value',
      },
    ],
    toppings: [],
  });

  assert.equal(line, '  - (Upsize Large, Legacy readable value) x1');
  assert.doesNotMatch(line, /cup-size-id|customization-option-id|20 \(oz\)/);
});

test('production receipt renderer exports a PNG preview', () => {
  const preview = renderReceiptToPng(sampleOrder, 'INTERNAL', 'en');

  assert.equal(preview.buffer.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.equal(preview.width, 576);
  assert.ok(preview.height > 0);
});

test('production receipt renderer exports an ESC/POS buffer', () => {
  const buffer = renderReceiptToEscPosBuffer(sampleOrder, 'INTERNAL');

  assert.ok(buffer.length > 12);
  assert.equal(buffer.subarray(0, 4).toString('hex'), '1d763000');
  assert.equal(buffer.subarray(-4).toString('hex'), '1d564100');
});
