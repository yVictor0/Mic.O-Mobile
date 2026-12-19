'use strict';
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const net = require('node:net');
const { probeHttp, subnetPrefixes, scanSubnets, diagnose } = require('../src/net');

function serve(handler) {
  return new Promise((resolve) => {
    const srv = http.createServer(handler);
    srv.listen(0, '127.0.0.1', () => resolve({ srv, port: srv.address().port }));
  });
}
async function freePort() {
  const s = net.createServer();
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const p = s.address().port;
  await new Promise((r) => s.close(r));
  return p;
}
const micHandler = (req, res) => res.end('mic.o: receptor ativo. Use o app mic.o.');

test('subnetPrefixes: usa o /24 digitado ou os comuns', () => {
  assert.deepStrictEqual(subnetPrefixes('192.168.15.'), ['192.168.15.']);
  assert.deepStrictEqual(subnetPrefixes('10.0.3.44'), ['10.0.3.']);
  assert.deepStrictEqual(subnetPrefixes('192.168.'), ['192.168.0.', '192.168.1.', '192.168.15.']);
  assert.deepStrictEqual(subnetPrefixes(''), ['192.168.0.', '192.168.1.', '192.168.15.']);
});

test('probeHttp: ok, não-mic, recusado, timeout', async () => {
  const a = await serve(micHandler);
  assert.strictEqual((await probeHttp('127.0.0.1', a.port)).kind, 'ok');
  a.srv.close();

  const b = await serve((q, r) => r.end('nginx'));
  assert.strictEqual((await probeHttp('127.0.0.1', b.port)).kind, 'not-mico');
  b.srv.close();

  assert.strictEqual((await probeHttp('127.0.0.1', await freePort())).kind, 'refused');

  const hang = await serve(() => {}); // aceita e nunca responde
  assert.strictEqual((await probeHttp('127.0.0.1', hang.port, { timeoutMs: 150 })).kind, 'timeout');
  hang.srv.closeAllConnections();
  hang.srv.close();
});

test('scanSubnets acha 127.0.0.1 na sub-rede 127.0.0.', async () => {
  const a = await serve(micHandler);
  const seen = [];
  const found = await scanSubnets(['127.0.0.'], a.port, {
    timeoutMs: 500,
    onProgress: (d, t) => seen.push([d, t]),
  });
  assert.deepStrictEqual(found, ['127.0.0.1']);
  assert.strictEqual(seen.at(-1)[1], 254);
  a.srv.close();
});

test('scanSubnets respeita shouldStop', async () => {
  const found = await scanSubnets(['127.0.0.'], await freePort(), { shouldStop: () => true });
  assert.deepStrictEqual(found, []);
});

test('diagnose: dados inválidos pulam o resto', async () => {
  const st = await diagnose({ host: '192.168.', port: '8765', pin: '123456' });
  assert.deepStrictEqual(st.map((s) => s.status), ['fail', 'skip', 'skip']);
});

test('diagnose: porta fechada -> dica de receptor desligado', async () => {
  const st = await diagnose({ host: '127.0.0.1', port: String(await freePort()), pin: '123456' });
  assert.strictEqual(st[1].status, 'fail');
  assert.match(st[1].detail, /receptor/i);
  assert.strictEqual(st[2].status, 'skip');
});

test('diagnose: servidor mudo -> dica de firewall/IP', async () => {
  const hang = await serve(() => {});
  const st = await diagnose({ host: '127.0.0.1', port: String(hang.port), pin: '123456', timeoutMs: 150 });
  assert.match(st[1].detail, /firewall/i);
  hang.srv.closeAllConnections();
  hang.srv.close();
});
