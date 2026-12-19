'use strict';
const test = require('node:test');
const assert = require('node:assert');
const P = require('../src/protocol');

test('IP padrão começa com 192.168.', () => {
  assert.strictEqual(P.DEFAULT_HOST, '192.168.');
  assert.strictEqual(P.DEFAULT_PORT, '8765');
});

test('buildHello inclui proto, pin limpo e formato', () => {
  const m = JSON.parse(P.buildHello({ pin: ' 123456 ', name: 'Pixel' }));
  assert.deepStrictEqual(m, { type: 'hello', proto: 2, pin: '123456', rate: 16000, channels: 1, name: 'Pixel', mode: 'mic' });
});

test('parseServerMessage', () => {
  assert.deepStrictEqual(P.parseServerMessage('{"type":"ok","proto":1}'), { type: 'ok', proto: 1 });
  assert.strictEqual(P.parseServerMessage('lixo'), null);
  assert.strictEqual(P.parseServerMessage('[1]'), null);
  assert.strictEqual(P.parseServerMessage(new ArrayBuffer(2)), null);
});

test('friendlyError cobre todos os motivos do protocolo', () => {
  for (const r of ['pin', 'locked', 'bad_hello', 'sink', 'proto']) {
    assert.ok(!P.friendlyError(r).startsWith('Erro do PC'), r);
  }
  assert.match(P.friendlyError('xyz'), /xyz/);
});

test('validateTarget', () => {
  assert.match(P.validateTarget('192.168.', '8765', '123456'), /Complete/);
  assert.match(P.validateTarget('', '8765', '123456'), /Complete/);
  assert.match(P.validateTarget('192.168.0', '8765', '123456'), /incompleto/);
  assert.match(P.validateTarget('192.168.0.1', '0', '123456'), /Porta/);
  assert.match(P.validateTarget('192.168.0.1', '8765', '12'), /PIN/);
  assert.match(P.validateTarget('a b', '8765', '123456'), /inválido/);
  assert.strictEqual(P.validateTarget('192.168.0.12', '8765', '123456'), null);
  assert.strictEqual(P.validateTarget('meu-pc.local', '8765', '123456'), null);
});

test('splitHostPort', () => {
  assert.deepStrictEqual(P.splitHostPort('192.168.0.12:9000'), { host: '192.168.0.12', port: '9000' });
  assert.strictEqual(P.splitHostPort('192.168.0.12'), null);
});

test('buildHello no modo playback usa 48 kHz estéreo', () => {
  const m = JSON.parse(P.buildHello({ pin: '123456', name: 'x', mode: 'playback' }));
  assert.strictEqual(m.mode, 'playback');
  assert.strictEqual(m.rate, 48000);
  assert.strictEqual(m.channels, 2);
  assert.strictEqual(JSON.parse(P.buildHello({ pin: '1', name: 'x', mode: 'lixo' })).mode, 'mic');
});
