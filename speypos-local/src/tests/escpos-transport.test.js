import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';

process.env.PORT ??= '0';
process.env.DB_PATH ??= ':memory:';
process.env.PRINTER_NAME ??= 'CONSOLE';
process.env.TELEGRAM_BOT_TOKEN ??= 'test-token';

const { sendEscPosBuffer, DIRECT_OPEN_ATTEMPTS } = await import('../printer/escposTransport.js');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'escpos-transport-'));
test.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

test('direct path receives the buffer exactly once', async () => {
  const target = path.join(tmpDir, 'printer-once.bin');
  const buffer = Buffer.from([0x00, 0x1b, 0x40, 0x0a, 0x1d, 0x56, 0x41, 0x00]);

  await sendEscPosBuffer(target, buffer);

  assert.deepEqual(fs.readFileSync(target), buffer);
});

test('unopenable direct path fails after bounded open attempts without writing', async () => {
  const target = path.join(tmpDir, 'missing-dir', 'printer.bin');
  const startedAt = Date.now();

  await assert.rejects(
    sendEscPosBuffer(target, Buffer.from([0x0a])),
    new RegExp(`after ${DIRECT_OPEN_ATTEMPTS} attempts`)
  );
  assert.ok(Date.now() - startedAt < 5000);
  assert.equal(fs.existsSync(target), false);
});

test('concurrent jobs are written one after another, never interleaved', async () => {
  const target = path.join(tmpDir, 'printer-serial.log');
  const fd = fs.openSync(target, 'w');
  fs.closeSync(fd);

  // Append-mode device path lets us observe the order of completed jobs.
  const a = Buffer.alloc(256 * 1024, 0x61);
  const b = Buffer.alloc(16, 0x62);
  const appendPath = target;
  const originalOpen = fs.promises.open;
  fs.promises.open = (p, flags) => originalOpen(p, p === appendPath ? 'a' : flags);
  try {
    await Promise.all([sendEscPosBuffer(appendPath, a), sendEscPosBuffer(appendPath, b)]);
  } finally {
    fs.promises.open = originalOpen;
  }

  const written = fs.readFileSync(target);
  assert.equal(written.length, a.length + b.length);
  assert.ok(written.subarray(0, a.length).every((x) => x === 0x61));
  assert.ok(written.subarray(a.length).every((x) => x === 0x62));
});

test('a failed job does not block later jobs', async () => {
  const bad = sendEscPosBuffer(path.join(tmpDir, 'nope', 'p.bin'), Buffer.from([0x0a]));
  const goodTarget = path.join(tmpDir, 'after-failure.bin');
  const good = sendEscPosBuffer(goodTarget, Buffer.from([0x0a]));

  await assert.rejects(bad);
  await good;
  assert.equal(fs.readFileSync(goodTarget).length, 1);
});
