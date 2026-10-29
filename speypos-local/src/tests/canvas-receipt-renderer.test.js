import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildVariantLine,
  PREAMBLE_PAD_BYTES,
  RASTER_BAND_HEIGHT,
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

function assertEscPosFrame(buffer, expectedHeight) {
  // Preamble: NUL pad (drains a printer stuck mid-raster) then ESC @.
  assert.ok(buffer.subarray(0, PREAMBLE_PAD_BYTES).every((b) => b === 0x00));
  assert.equal(buffer.subarray(PREAMBLE_PAD_BYTES, PREAMBLE_PAD_BYTES + 2).toString('hex'), '1b40');

  let offset = PREAMBLE_PAD_BYTES + 2;
  let totalRows = 0;
  let bands = 0;
  while (buffer.subarray(offset, offset + 4).toString('hex') === '1d763000') {
    const widthBytes = buffer.readUInt16LE(offset + 4);
    const bandHeight = buffer.readUInt16LE(offset + 6);
    assert.equal(widthBytes, 72);
    assert.ok(bandHeight > 0 && bandHeight <= RASTER_BAND_HEIGHT);
    offset += 8 + widthBytes * bandHeight;
    totalRows += bandHeight;
    bands++;
  }

  assert.ok(bands > 0);
  assert.equal(totalRows, expectedHeight);
  // LF before the cut: GS V is only honoured at the beginning of a line.
  assert.equal(buffer.subarray(offset).toString('hex'), '0a1d564100');
}

test('production receipt renderer exports a complete ESC/POS frame', () => {
  const buffer = renderReceiptToEscPosBuffer(sampleOrder, 'INTERNAL', renderOptions);
  const { height } = renderReceiptToPng(sampleOrder, 'INTERNAL', renderOptions);

  assertEscPosFrame(buffer, height);
});

test('void receipt uses the same complete ESC/POS frame contract', () => {
  const voidOrder = {
    ...sampleOrder,
    status: 'voided',
    void_reason: 'mistake',
    void_note: 'Customer changed their mind.',
    voided_at: '2026-06-17T10:35:00.000Z',
    voided_by_staff: { name: 'Sopheap' },
  };
  const voidOptions = { ...renderOptions, language: 'km', currency: 'KHR', timeZone: 'Asia/Phnom_Penh' };
  const buffer = renderReceiptToEscPosBuffer(voidOrder, 'VOID', voidOptions);
  const { height } = renderReceiptToPng(voidOrder, 'VOID', voidOptions);

  assertEscPosFrame(buffer, height);
});

test('tall receipts are split into multiple raster bands', () => {
  const items = Array.from({ length: 12 }, (_, i) => ({
    ...sampleOrder.items[0],
    menu_item_name: `Item ${i}`,
  }));
  const tallOrder = { ...sampleOrder, items };
  const buffer = renderReceiptToEscPosBuffer(tallOrder, 'INTERNAL', renderOptions);
  const { height } = renderReceiptToPng(tallOrder, 'INTERNAL', renderOptions);

  assert.ok(height > RASTER_BAND_HEIGHT * 2);
  assertEscPosFrame(buffer, height);
});

test('receipt renderer contract version is explicit', () => {
  assert.equal(RECEIPT_RENDERER_CONTRACT_VERSION, 2);
});
