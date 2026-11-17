import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import Database from 'better-sqlite3';
import { verifyPassword } from '../utils/hash.js';

process.env.PORT = process.env.PORT || '8080';
process.env.DB_PATH = process.env.DB_PATH || 'data/unused-stress-test.db';
process.env.PRINTER_NAME = process.env.PRINTER_NAME || 'CONSOLE';
process.env.TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || 'TEST_TOKEN';

const { createStressFixture, verifyStressFixture } = await import('../../scripts/seed-stress.js');
const asOf = Date.parse('2026-11-17T00:00:02+07:00');
const password = randomBytes(18).toString('base64url');
let db;
let summary;

before(() => {
  db = new Database(':memory:');
  summary = createStressFixture(db, { asOf, password });
});

after(() => db.close());

test('creates exactly 60,000 relational orders in 120 days and 240 shifts', () => {
  assert.equal(summary.counts.Order, 60000);
  assert.equal(summary.firstBusinessDate, '2026-07-21');
  assert.equal(summary.lastBusinessDate, '2026-11-17');
  assert.equal(summary.counts.OrderCustomization, summary.counts.OrderItem * 5);
  assert.ok(summary.counts.OrderItem > 60000);
  assert.ok(summary.counts.OrderItemTopping > 0);
  assert.equal(
    db.prepare(`SELECT COUNT(*) AS count FROM "Order" WHERE status = 'voided'`).get().count,
    1200
  );
  assert.equal(
    db.prepare('SELECT COUNT(DISTINCT payment_type) AS count FROM Payment').get().count,
    2
  );
  assert.ok(db.prepare('SELECT * FROM "Order" WHERE id = ?').get(summary.sampleOrderId));
  assert.equal(db.pragma('foreign_keys', { simple: true }), 1);
});

test('leaves only the current final shift open and disables external delivery', () => {
  const shift = db.prepare('SELECT * FROM Shift WHERE id = ?').get(summary.currentShiftId);
  assert.equal(shift.status, 'open');
  assert.equal(shift.date, '2026-11-17');
  assert.equal(shift.ended_at, null);
  assert.ok(shift.started_at < asOf);
  for (const key of ['printer.config', 'cloud.sync']) {
    assert.equal(
      JSON.parse(db.prepare('SELECT value FROM Settings WHERE key = ?').get(key).value).enabled,
      false
    );
  }
  const telegram = JSON.parse(
    db.prepare("SELECT value FROM Settings WHERE key = 'telegram.intents'").get().value
  );
  assert.ok(telegram.intents.every((intent) => !intent.enabled));
});

test('synthetic staff credentials use the application password format', () => {
  const admin = db.prepare("SELECT password FROM Staff WHERE role = 'admin'").get();
  assert.notEqual(admin.password, password);
  assert.equal(verifyPassword(password, admin.password), true);
  assert.equal(verifyPassword(`${password}-incorrect`, admin.password), false);
});

test('verification rejects drift and broken financial totals', () => {
  db.prepare('UPDATE "Order" SET total_amount = total_amount + 1 WHERE id = ?').run(
    summary.sampleOrderId
  );
  assert.throws(() => verifyStressFixture(db, { asOf }), /Order totals/);
  db.prepare('UPDATE "Order" SET total_amount = total_amount - 1 WHERE id = ?').run(
    summary.sampleOrderId
  );
});

test('same seed and anchor reproduce the generated identities and menu', () => {
  const second = new Database(':memory:');
  try {
    const repeated = createStressFixture(second, { asOf });
    assert.deepEqual(repeated, summary);
    assert.deepEqual(
      second.prepare('SELECT * FROM MenuItem ORDER BY id').all(),
      db.prepare('SELECT * FROM MenuItem ORDER BY id').all()
    );
  } finally {
    second.close();
  }
});

test('rejects invalid anchors and seeds before writing schema or fixture data', () => {
  const empty = new Database(':memory:');
  try {
    assert.throws(() => createStressFixture(empty, { asOf: NaN }), /Invalid as-of/);
    assert.throws(() => createStressFixture(empty, { seed: -1 }), /Seed must/);
    assert.throws(
      () => createStressFixture(empty, { asOf: Date.parse('2026-11-17T00:00:00+07:00') }),
      /one second/
    );
    assert.throws(() => createStressFixture(empty, { password: '' }), /password/);
    assert.equal(
      empty.prepare("SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'table'").get().count,
      0
    );
  } finally {
    empty.close();
  }
});

test('CLI preserves an existing target on refusal or failed staging', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'speypos-stress-'));
  const target = path.join(directory, 'fixture.db');
  const script = fileURLToPath(new URL('../../scripts/seed-stress.js', import.meta.url));
  fs.writeFileSync(target, 'existing development database');
  try {
    const refused = spawnSync(process.execPath, [script, `--db=${target}`], { encoding: 'utf8' });
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /already exists/);
    const failed = spawnSync(
      process.execPath,
      [script, `--db=${target}`, '--replace', '--as-of=invalid'],
      { encoding: 'utf8' }
    );
    assert.equal(failed.status, 1);
    assert.match(failed.stderr, /Invalid as-of/);
    assert.equal(fs.readFileSync(target, 'utf8'), 'existing development database');
    assert.deepEqual(fs.readdirSync(directory), ['fixture.db']);
  } finally {
    fs.rmSync(target);
    fs.rmdirSync(directory);
  }
});
