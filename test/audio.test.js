'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { b64ToBytes, levelOf } = require('../src/audio');

test('b64ToBytes decodifica com e sem padding', () => {
  assert.deepStrictEqual([...b64ToBytes('AQID')], [1, 2, 3]);
  assert.deepStrictEqual([...b64ToBytes('AQI=')], [1, 2]);
  assert.deepStrictEqual([...b64ToBytes('AQ==')], [1]);
  assert.strictEqual(b64ToBytes('').length, 0);
});

test('b64ToBytes bate com Buffer em dados aleatórios', () => {
  const raw = Buffer.from(Array.from({ length: 1000 }, (_, i) => (i * 37) % 256));
  assert.deepStrictEqual(Buffer.from(b64ToBytes(raw.toString('base64'))), raw);
});

test('levelOf: silêncio = 0, sinal alto > silêncio', () => {
  assert.strictEqual(levelOf(new Uint8Array(100)), 0);
  const loud = new Uint8Array(400);
  for (let i = 0; i < 200; i++) {
    const v = i % 2 ? 20000 : -20000;
    loud[2 * i] = v & 0xff;
    loud[2 * i + 1] = (v >> 8) & 0xff;
  }
  const l = levelOf(loud);
  assert.ok(l > 0.5 && l <= 1, String(l));
  assert.strictEqual(levelOf(new Uint8Array(0)), 0);
});
