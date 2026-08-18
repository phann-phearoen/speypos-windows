import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildVariantLine,
  RECEIPT_RENDERER_CONTRACT_VERSION,
  renderReceiptToEscPosBuffer,
  renderReceiptToPng,
} from '../printer/canvasReceiptRenderer.js';

const renderOptions = {
  language: 'en',
  currency: 'USD',
  timeZone: 'UTC',
};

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
  const preview = renderReceiptToPng(sampleOrder, 'INTERNAL', renderOptions);

  assert.equal(preview.buffer.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.equal(preview.width, 576);
  assert.ok(preview.height > 0);
});

function assertEscPosFrame(buffer) {
  const widthBytes = buffer.readUInt16LE(4);
  const heightDots = buffer.readUInt16LE(6);

  assert.equal(buffer.subarray(0, 4).toString('hex'), '1d763000');
  assert.equal(widthBytes, 72);
  assert.ok(heightDots > 0);
  assert.equal(buffer.length, 8 + widthBytes * heightDots + 4);
  assert.equal(buffer.subarray(-4).toString('hex'), '1d564100');
}

test('production receipt renderer exports a complete ESC/POS frame', () => {
  const buffer = renderReceiptToEscPosBuffer(sampleOrder, 'INTERNAL', renderOptions);

  assertEscPosFrame(buffer);
});

test('void receipt uses the same complete ESC/POS frame contract', () => {
  const buffer = renderReceiptToEscPosBuffer(
    {
      ...sampleOrder,
      status: 'voided',
      void_reason: 'mistake',
      void_note: 'Customer changed their mind.',
      voided_at: '2026-06-17T10:35:00.000Z',
      voided_by_staff: { name: 'Sopheap' },
    },
    'VOID',
    { ...renderOptions, language: 'km', currency: 'KHR', timeZone: 'Asia/Phnom_Penh' }
  );

  assertEscPosFrame(buffer);
});

test('receipt renderer contract version is explicit', () => {
  assert.equal(RECEIPT_RENDERER_CONTRACT_VERSION, 1);
});
