'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { MicConnection, testHandshake } = require('../src/connection');
const { FakeWS } = require('./fakes');

function make(extra = {}) {
  FakeWS.reset();
  const events = [];
  const conn = new MicConnection({
    host: '192.168.0.12',
    port: '8765',
    pin: '123456',
    name: 'T',
    WebSocketImpl: FakeWS,
    retryMs: 10,
    onStatus: (s, i) => events.push([s, i]),
    ...extra,
  });
  return { conn, events };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('ok -> live; envia hello com proto e áudio só quando live', () => {
  const { conn, events } = make();
  conn.start();
  const ws = FakeWS.last();
  assert.strictEqual(ws.url, 'ws://192.168.0.12:8765');
  assert.strictEqual(conn.sendAudio(new ArrayBuffer(4)), false);
  ws.open();
  assert.strictEqual(JSON.parse(ws.sent[0]).proto, 2);
  assert.strictEqual(JSON.parse(ws.sent[0]).mode, 'mic');
  assert.strictEqual(conn.sendAudio(new ArrayBuffer(4)), false); // ainda sem "ok"
  ws.reply({ type: 'ok', proto: 1, server: 'mic.o 1.3.0' });
  assert.ok(conn.live);
  assert.strictEqual(conn.sendAudio(new ArrayBuffer(4)), true);
  assert.deepStrictEqual(events.at(-1), ['live', { server: 'mic.o 1.3.0' }]);
  conn.stop();
});

test('erro de PIN é fatal: não tenta de novo', async () => {
  const { conn, events } = make();
  conn.start();
  const ws = FakeWS.last();
  ws.open();
  ws.reply({ type: 'error', reason: 'pin' });
  ws.close();
  await sleep(40);
  assert.strictEqual(FakeWS.instances.length, 1);
  const [st, info] = events.at(-1);
  assert.strictEqual(st, 'idle');
  assert.strictEqual(info.reason, 'pin');
  assert.match(info.error, /PIN/);
});

test('queda de rede: reconecta sozinho', async () => {
  const { conn } = make();
  conn.start();
  FakeWS.last().fail();
  await sleep(40);
  assert.ok(FakeWS.instances.length >= 2);
  conn.stop();
});

test('queda depois de live: reconecta e volta a ficar live', async () => {
  const { conn } = make();
  conn.start();
  let ws = FakeWS.last();
  ws.open();
  ws.reply({ type: 'ok' });
  ws.close();
  assert.strictEqual(conn.live, false);
  await sleep(40);
  ws = FakeWS.last();
  assert.strictEqual(FakeWS.instances.length, 2);
  ws.open();
  ws.reply({ type: 'ok' });
  assert.ok(conn.live);
  conn.stop();
});

test('autoRetry=false: uma falha termina em idle com erro', async () => {
  const { conn, events } = make({ autoRetry: false });
  conn.start();
  FakeWS.last().fail();
  await sleep(30);
  assert.strictEqual(FakeWS.instances.length, 1);
  assert.strictEqual(events.at(-1)[0], 'idle');
  assert.ok(events.at(-1)[1].error);
});

test('stop() cancela retry e não emite erro velho', async () => {
  const { conn, events } = make();
  conn.start();
  FakeWS.last().fail();
  conn.stop();
  const n = events.length;
  await sleep(40);
  assert.strictEqual(FakeWS.instances.length, 1);
  assert.strictEqual(events.length, n);
  assert.deepStrictEqual(events.at(-1), ['idle', {}]);
});

test('testHandshake: ok / rejeitado / rede / timeout', async () => {
  FakeWS.reset();
  let p = testHandshake({ host: 'h', port: '1', pin: '123456', WebSocketImpl: FakeWS });
  FakeWS.last().open();
  FakeWS.last().reply({ type: 'ok', server: 'mic.o 9' });
  assert.deepStrictEqual(await p, { ok: true, server: 'mic.o 9' });
  assert.ok(FakeWS.last().closed);

  p = testHandshake({ host: 'h', port: '1', pin: '1', WebSocketImpl: FakeWS });
  FakeWS.last().open();
  FakeWS.last().reply({ type: 'error', reason: 'locked' });
  assert.deepStrictEqual(await p, { ok: false, kind: 'rejected', reason: 'locked' });

  p = testHandshake({ host: 'h', port: '1', pin: '1', WebSocketImpl: FakeWS });
  FakeWS.last().fail();
  assert.strictEqual((await p).kind, 'network');

  p = testHandshake({ host: 'h', port: '1', pin: '1', WebSocketImpl: FakeWS, timeoutMs: 30 });
  assert.strictEqual((await p).kind, 'timeout');
});

test('modo playback é enviado no hello', () => {
  const { conn } = make({ mode: 'playback' });
  conn.start();
  const ws = FakeWS.last();
  ws.open();
  const h = JSON.parse(ws.sent[0]);
  assert.deepStrictEqual([h.mode, h.rate, h.channels], ['playback', 48000, 2]);
  conn.stop();
});
