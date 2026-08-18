#!/usr/bin/env node
/**
 * Production Receipt Renderer Preview
 *
 * Renders a sample receipt through canvasReceiptRenderer.js and saves a unique
 * PNG preview. This verifies the same drawing path used for printed receipts.
 *
 * Usage:
 *   node scripts/test-canvas-receipt.js
 *   node scripts/test-canvas-receipt.js --variant=VOID
 *   node scripts/test-canvas-receipt.js --lang=km
 *   node scripts/test-canvas-receipt.js --output=data/receipts/my-preview.png
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { renderReceiptToPng } from '../src/printer/canvasReceiptRenderer.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');
const args = process.argv.slice(2);

function readOption(name) {
  return args.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
}

const variantArg = readOption('variant') || 'INTERNAL';
const language = readOption('lang') || 'en';
const outputArg = readOption('output');
const variant = ['INTERNAL', 'VOID'].includes(variantArg.toUpperCase())
  ? variantArg.toUpperCase()
  : 'INTERNAL';
const renderOptions = {
  language,
  currency: language === 'km' ? 'KHR' : 'USD',
  timeZone: 'Asia/Phnom_Penh',
};
const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
const defaultFileName = `receipt-preview-${variant.toLowerCase()}-${language}-${timestamp}.png`;
const outputPath = path.resolve(projectRoot, outputArg || path.join('data', 'receipts', defaultFileName));

const localizedItems = language === 'km'
  ? {
      latte: 'កាហ្វេទឹកដោះគោ',
      tea: 'តែទឹកក',
      lessSugar: 'ស្ករតិច',
      iced: 'ទឹកកក',
      lessSweet: 'ផ្អែមតិច',
      vanilla: 'ស៊ីរ៉ូ​វ៉ានីឡា',
      boba: 'បូបា',
      whippedCream: 'ក្រែមវាយ',
    }
  : {
      latte: 'Latte',
      tea: 'Iced Tea',
      lessSugar: 'Less Sugar',
      iced: 'Iced',
      lessSweet: 'Less Sweet',
      vanilla: 'Vanilla Syrup',
      boba: 'Boba',
      whippedCream: 'Whipped Cream',
    };

const order = {
  id: 'preview-order-0001',
  order_number: 42,
  status: variant === 'VOID' ? 'voided' : 'completed',
  created_at: new Date('2026-06-17T10:30:00+07:00').toISOString(),
  total_amount: 1250,
  void_reason: 'mistake',
  void_note: 'Customer changed their mind.',
  voided_at: new Date('2026-06-17T10:35:00+07:00').toISOString(),
  staff: { id: 'preview-staff', name: 'Sopheap' },
  voided_by_staff: { id: 'preview-staff', name: 'Sopheap' },
  payments: [{ payment_type: 'cash', amount: 1250 }],
  items: [
    {
      id: 'preview-item-1',
      menu_item_name: localizedItems.latte,
      quantity: 2,
      customizations: [
        { name: '20 (oz)', option_type: 'cup_size', value: 'cup-size-id' },
        { name: localizedItems.lessSugar, option_type: 'customization_option', value: 'option-id' },
      ],
      toppings: [],
    },
    {
      id: 'preview-item-2',
      menu_item_name: localizedItems.latte,
      quantity: 1,
      customizations: [{ name: localizedItems.iced, option_type: 'customization_option', value: 'option-id' }],
      toppings: [{ name: localizedItems.vanilla, quantity: 2, unit_label: 'qty' }],
    },
    {
      id: 'preview-item-3',
      menu_item_name: localizedItems.tea,
      quantity: 1,
      customizations: [{ name: localizedItems.lessSweet, option_type: 'customization_option', value: 'option-id' }],
      toppings: [
        { name: localizedItems.boba, quantity: 1, unit_label: 'qty' },
        { name: localizedItems.whippedCream, quantity: null, unit_label: null },
      ],
    },
  ],
};

console.log('\nRendering production receipt preview...');
console.log(`  Variant : ${variant}`);
console.log(`  Language: ${language}`);
console.log(`  Items   : ${order.items.length} line items`);

const preview = renderReceiptToPng(order, variant, renderOptions);
fs.mkdirSync(path.dirname(outputPath), { recursive: true });
fs.writeFileSync(outputPath, preview.buffer);

console.log(`\nPreview saved: ${outputPath}`);
console.log(`  Canvas size: ${preview.width} x ${preview.height}px`);
console.log(`  File size  : ${(preview.buffer.byteLength / 1024).toFixed(1)} KB`);
console.log('\nUse --output=<path> to write to a specific filename.');
